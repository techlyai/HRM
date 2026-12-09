import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Employee } from '@prisma/client';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { AuditService } from '../common/audit.service';
import type { AdminSession, RequestContext } from '../common/auth';
import { decrypt, encrypt, randomToken } from '../common/crypto';
import { parse } from '../common/validation';
import { PrismaService } from '../prisma/prisma.service';
import { resolveSettings } from '../settings/settings.schema';
import { Challenge, checkLiveness, DESCRIPTOR_LENGTH, Frame, matchTemplate, meanDescriptor, shuffledSteps, STEPS } from './liveness';

const PROVIDER = 'browser-active-liveness-v1';
const CHALLENGE_TTL_MS = 90_000;
const TICKET_TTL_MS = 120_000;

const frameSchema = z.object({
	step: z.enum(STEPS as [string, ...string[]]),
	descriptor: z.array(z.number()).length(DESCRIPTOR_LENGTH),
	yaw: z.number().min(-2).max(2),
	ear: z.number().min(0).max(2),
	capturedAt: z.number(),
});
const submitSchema = z.object({ challengeId: z.string().uuid(), frames: z.array(frameSchema).min(1).max(6) });

/**
 * Face enrolment & verification. Raw images never leave the device; only face descriptors are sent,
 * and the enrolled template is stored AES-256-GCM encrypted with a retention date.
 */
@Injectable()
export class FaceService {
	private readonly logger = new Logger('Face');
	private readonly challenges = new Map<string, Challenge>();
	private readonly tickets = new Map<string, { employeeId: string; expiresAt: number }>();

	constructor(
		private readonly prisma: PrismaService,
		private readonly audit: AuditService,
	) {}

	private async settings(tenantId: string) {
		const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
		return resolveSettings(t.settings).face;
	}

	private gc() {
		const now = Date.now();
		for (const [k, c] of this.challenges) if (c.expiresAt < now) this.challenges.delete(k);
		for (const [k, t] of this.tickets) if (t.expiresAt < now) this.tickets.delete(k);
	}

	async challenge(emp: Employee) {
		if (!(await this.settings(emp.tenantId)).enabled) throw new ForbiddenException('Face verification is not enabled');
		this.gc();
		const c: Challenge = { id: randomUUID(), employeeId: emp.id, steps: shuffledSteps(), issuedAt: Date.now(), expiresAt: Date.now() + CHALLENGE_TTL_MS, used: false };
		this.challenges.set(c.id, c);
		return { challengeId: c.id, steps: c.steps, expiresAt: c.expiresAt };
	}

	private takeChallenge(id: string) {
		const c = this.challenges.get(id);
		if (c) this.challenges.delete(id);
		return c;
	}

	private async record(emp: Employee, purpose: string, success: boolean, liveness: boolean, reason: string | null, distance: number | null = null) {
		await this.prisma.faceVerificationLog.create({
			data: { tenantId: emp.tenantId, employeeId: emp.id, purpose, success, livenessPassed: liveness, reason, distance, provider: PROVIDER },
		});
	}

	async enroll(emp: Employee, body: unknown) {
		const input = parse(submitSchema.extend({ consent: z.literal(true, { message: 'Consent is required to enrol your face' }) }), body);
		const cfg = await this.settings(emp.tenantId);
		if (!cfg.enabled) throw new ForbiddenException('Face verification is not enabled');
		const challenge = this.takeChallenge(input.challengeId);
		const frames = input.frames as Frame[];
		const live = checkLiveness(challenge, emp.id, frames);
		if (!live.passed) {
			await this.record(emp, 'ENROL', false, false, live.reason);
			throw new BadRequestException(live.reason);
		}
		const template = meanDescriptor(frames.map((f) => f.descriptor));
		const retentionUntil = new Date(Date.now() + cfg.retentionDays * 86_400_000);
		await this.prisma.$transaction([
			this.prisma.faceProfile.upsert({
				where: { employeeId: emp.id },
				create: { tenantId: emp.tenantId, employeeId: emp.id, templateEncrypted: encrypt(JSON.stringify(template)), provider: PROVIDER, retentionUntil },
				update: { templateEncrypted: encrypt(JSON.stringify(template)), provider: PROVIDER, enrolledAt: new Date(), retentionUntil },
			}),
			this.prisma.employee.update({ where: { id: emp.id }, data: { faceConsentAt: new Date() } }),
		]);
		await this.record(emp, 'ENROL', true, true, null);
		await this.audit.system(emp.tenantId, `employee ${emp.employeeCode}`, { action: 'face.enrol', entity: 'Employee', entityId: emp.id, after: { retentionUntil } });
		return { enrolled: true, retentionUntil };
	}

	/** Verify and hand out a single-use ticket that the next punch must present. */
	async verify(emp: Employee, body: unknown) {
		const input = parse(submitSchema, body);
		const cfg = await this.settings(emp.tenantId);
		if (!cfg.enabled) throw new ForbiddenException('Face verification is not enabled');
		const profile = await this.prisma.faceProfile.findUnique({ where: { employeeId: emp.id } });
		if (!profile) throw new NotFoundException('You have not enrolled for face verification');
		const challenge = this.takeChallenge(input.challengeId);
		const frames = input.frames as Frame[];
		const live = checkLiveness(challenge, emp.id, frames);
		if (!live.passed) {
			await this.record(emp, 'PUNCH', false, false, live.reason);
			return { success: false, reason: live.reason };
		}
		const template = JSON.parse(decrypt(profile.templateEncrypted)) as number[];
		const m = matchTemplate(template, frames, cfg.matchThreshold);
		await this.record(emp, 'PUNCH', m.matched, true, m.matched ? null : 'Face did not match', m.distance);
		if (!m.matched) return { success: false, reason: 'Face did not match your enrolment. You can still use a missed punch request.' };
		this.gc();
		const ticket = randomToken(24);
		this.tickets.set(ticket, { employeeId: emp.id, expiresAt: Date.now() + TICKET_TTL_MS });
		return { success: true, ticket };
	}

	/** Consumes a ticket. Returns true only once per successful verification. */
	consumeTicket(employeeId: string, ticket: string | undefined | null): boolean {
		if (!ticket) return false;
		const t = this.tickets.get(ticket);
		this.tickets.delete(ticket);
		return !!t && t.employeeId === employeeId && t.expiresAt > Date.now();
	}

	async withdraw(emp: Employee) {
		await this.prisma.$transaction([
			this.prisma.faceProfile.deleteMany({ where: { employeeId: emp.id } }),
			this.prisma.employee.update({ where: { id: emp.id }, data: { faceConsentAt: null } }),
		]);
		await this.audit.system(emp.tenantId, `employee ${emp.employeeCode}`, { action: 'face.consent.withdraw', entity: 'Employee', entityId: emp.id });
		return { deleted: true };
	}

	async adminDelete(admin: AdminSession, ctx: RequestContext, employeeId: string) {
		const emp = await this.prisma.employee.findFirst({ where: { id: employeeId, tenantId: admin.tenantId } });
		if (!emp) throw new NotFoundException('Employee not found');
		await this.prisma.$transaction([
			this.prisma.faceProfile.deleteMany({ where: { employeeId } }),
			this.prisma.employee.update({ where: { id: employeeId }, data: { faceConsentAt: null } }),
		]);
		await this.audit.admin(admin, ctx, { action: 'face.delete', entity: 'Employee', entityId: employeeId });
		return { deleted: true };
	}

	logs(tenantId: string, employeeId?: string) {
		return this.prisma.faceVerificationLog.findMany({
			where: { tenantId, ...(employeeId ? { employeeId } : {}) },
			include: { employee: { select: { employeeCode: true, firstName: true, lastName: true } } },
			orderBy: { createdAt: 'desc' },
			take: 200,
		});
	}

	/** Retention: templates past their retention date are deleted automatically. */
	@Cron('0 15 2 * * *', { name: 'face-retention' })
	async purgeExpired(now = new Date()) {
		const expired = await this.prisma.faceProfile.findMany({ where: { retentionUntil: { lt: now } } });
		for (const p of expired) {
			await this.prisma.$transaction([
				this.prisma.faceProfile.delete({ where: { id: p.id } }),
				this.prisma.employee.update({ where: { id: p.employeeId }, data: { faceConsentAt: null } }),
			]);
			await this.audit.system(p.tenantId, 'system', { action: 'face.retention.purge', entity: 'Employee', entityId: p.employeeId });
		}
		if (expired.length) this.logger.log(`Purged ${expired.length} expired face template(s)`);
		return expired.length;
	}
}
