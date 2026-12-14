import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Employee, Prisma, PunchSource, PunchType, Shift } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import type { AdminSession, RequestContext } from '../common/auth';
import { dateOnly, isoOf, localDate, localDateTime, minutesBetween } from '../common/time';
import { PrismaService } from '../prisma/prisma.service';
import { resolveSettings, TenantSettings } from '../settings/settings.schema';
import { LocationInput, verifyLocation, Verification } from './verification';

type Tx = Prisma.TransactionClient;

export interface PunchInput extends LocationInput {
	type: PunchType;
	nonce: string;
	photoKey?: string | null;
}

export interface PunchResult extends Verification {
	eventId: string;
	type: PunchType;
	serverTime: string;
	workDate: string;
	workedMinutes: number | null;
}

/** An OUT can close an IN from up to this many hours ago (covers overnight shifts). */
const OPEN_SESSION_HOURS = 20;

@Injectable()
export class AttendanceService {
	constructor(
		private readonly prisma: PrismaService,
		private readonly audit: AuditService,
	) {}

	private async lockEmployee(tx: Tx, employeeId: string) {
		// Serialises all punches of one employee: concurrent submissions cannot both pass the duplicate checks.
		await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${employeeId}))::text`;
	}

	private async openSession(tx: Tx | PrismaService, employeeId: string, now: Date) {
		return tx.attendanceDay.findFirst({
			where: {
				employeeId,
				firstIn: { not: null, gte: new Date(now.getTime() - OPEN_SESSION_HOURS * 3_600_000) },
				lastOut: null,
			},
			orderBy: { workDate: 'desc' },
		});
	}

	/** Recompute the per-day summary from the accepted (and not voided) event ledger. */
	async recomputeDay(tx: Tx, tenantId: string, employeeId: string, workDateIso: string, settings?: TenantSettings) {
		const [tenant, employee] = await Promise.all([
			tx.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
			tx.employee.findUniqueOrThrow({ where: { id: employeeId }, include: { shift: true } }),
		]);
		const cfg = settings ?? resolveSettings(tenant.settings);
		const events = await tx.attendanceEvent.findMany({
			where: { employeeId, workDate: dateOnly(workDateIso), accepted: true },
			orderBy: { effectiveTime: 'asc' },
		});
		const voided = new Set(events.filter((e) => e.voidsEventId).map((e) => e.voidsEventId!));
		const live = events.filter((e) => !e.voidsEventId && !voided.has(e.id));
		const ins = live.filter((e) => e.type === 'IN').map((e) => e.effectiveTime);
		const firstIn = ins.length ? ins[0] : null;
		const outs = live
			.filter((e) => e.type === 'OUT' && (!firstIn || e.effectiveTime > firstIn))
			.map((e) => e.effectiveTime);
		const lastOut = outs.length ? outs[outs.length - 1] : null;
		const worked = firstIn && lastOut ? minutesBetween(firstIn, lastOut) : 0;
		let isLate = false;
		let lateMinutes = 0;
		if (firstIn && employee.shift) {
			const start = localDateTime(workDateIso, employee.shift.startTime, tenant.timezone);
			const diff = minutesBetween(start, firstIn);
			if (firstIn > start && diff > employee.shift.graceMinutes) {
				isLate = true;
				lateMinutes = diff;
			}
		}
		const status = !firstIn
			? 'ABSENT'
			: lastOut && worked >= cfg.attendance.minWorkMinutesForPresent
				? 'PRESENT'
				: 'INCOMPLETE';
		return tx.attendanceDay.upsert({
			where: { employeeId_workDate: { employeeId, workDate: dateOnly(workDateIso) } },
			create: {
				tenantId,
				employeeId,
				workDate: dateOnly(workDateIso),
				firstIn,
				lastOut,
				workedMinutes: worked,
				isLate,
				lateMinutes,
				status,
			},
			update: { firstIn, lastOut, workedMinutes: worked, isLate, lateMinutes, status },
		});
	}

	/** Live punch from the employee portal. Every attempt, accepted or rejected, is written to the ledger. */
	async punch(
		employee: Employee,
		input: PunchInput,
		ctx: RequestContext,
		opts: { faceVerified: boolean } = { faceVerified: false },
	): Promise<PunchResult> {
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: employee.tenantId } });
		const settings = resolveSettings(tenant.settings);
		let fence = employee.officeLocationId
			? await this.prisma.officeLocation.findFirst({
					where: { id: employee.officeLocationId, tenantId: tenant.id, isActive: true },
				})
			: null;
		// No office assigned but the company has exactly one active office: that office is unambiguous.
		if (!fence && !employee.officeLocationId) {
			const offices = await this.prisma.officeLocation.findMany({ where: { tenantId: tenant.id, isActive: true }, take: 2 });
			if (offices.length === 1) fence = offices[0];
		}
		const hasFaceProfile =
			settings.face.enabled && (await this.prisma.faceProfile.count({ where: { employeeId: employee.id } })) > 0;

		return this.prisma.$transaction(
			async (tx) => {
				await this.lockEmployee(tx, employee.id);
				if (await tx.attendanceEvent.findUnique({ where: { requestNonce: input.nonce } })) {
					throw new ConflictException('This attendance submission was already received.');
				}
				const now = new Date();
				const prior = await tx.attendanceEvent.findFirst({
					where: { employeeId: employee.id, accepted: true, source: 'PORTAL' },
					orderBy: { serverTime: 'desc' },
				});
				const v = verifyLocation(
					{
						...input,
						ip: ctx.ip,
						faceVerified: opts.faceVerified,
						faceRequired: settings.face.enabled && settings.face.requiredForPunch && hasFaceProfile,
					},
					fence,
					settings.geofence,
					prior,
					now,
				);
				if (settings.face.enabled && settings.face.requiredForPunch && !hasFaceProfile) {
					v.flags.push('FACE_ALTERNATIVE_NO_ENROLMENT');
				}

				// Sequence rules: one IN and one OUT per work session.
				let workDate = localDate(now, tenant.timezone);
				let sequenceError: string | null = null;
				if (input.type === 'IN') {
					const today = await tx.attendanceDay.findUnique({
						where: { employeeId_workDate: { employeeId: employee.id, workDate: dateOnly(workDate) } },
					});
					const open = await this.openSession(tx, employee.id, now);
					if (today?.firstIn) sequenceError = 'You have already punched IN today.';
					else if (open) sequenceError = 'You have an open shift. Please punch OUT first.';
				} else {
					const open = await this.openSession(tx, employee.id, now);
					if (open) workDate = isoOf(open.workDate);
					else {
						const today = await tx.attendanceDay.findUnique({
							where: { employeeId_workDate: { employeeId: employee.id, workDate: dateOnly(workDate) } },
						});
						sequenceError = today?.lastOut
							? 'You have already punched OUT today.'
							: 'No IN punch found. Please punch IN first, or raise a missed punch request.';
					}
				}
				if (sequenceError && v.accepted) {
					v.accepted = false;
					v.reason = sequenceError;
					v.flags.push(input.type === 'IN' ? 'DUPLICATE_IN' : 'INVALID_OUT');
				}

				const event = await tx.attendanceEvent.create({
					data: {
						tenantId: tenant.id,
						employeeId: employee.id,
						type: input.type,
						source: 'PORTAL',
						serverTime: now,
						effectiveTime: now,
						workDate: dateOnly(workDate),
						accepted: v.accepted,
						rejectReason: v.reason,
						latitude: input.latitude,
						longitude: input.longitude,
						accuracyMeters: input.accuracy,
						distanceMeters: v.distanceMeters,
						officeLocationId: fence?.id ?? null,
						confidence: v.confidence,
						riskFlags: v.flags,
						faceVerified: opts.faceVerified,
						photoKey: input.photoKey ?? null,
						ip: ctx.ip,
						userAgent: ctx.userAgent?.slice(0, 300) ?? null,
						deviceId: input.deviceId ?? null,
						requestNonce: input.nonce,
					},
				});
				let workedMinutes: number | null = null;
				if (v.accepted) {
					const day = await this.recomputeDay(tx, tenant.id, employee.id, workDate, settings);
					workedMinutes = input.type === 'OUT' ? day.workedMinutes : null;
					await tx.notification.create({
						data: {
							tenantId: tenant.id,
							employeeId: employee.id,
							title: `Punched ${input.type}`,
							body: `Recorded at ${now.toISOString()}${workedMinutes != null ? `, worked ${Math.floor(workedMinutes / 60)}h ${workedMinutes % 60}m` : ''}.`,
						},
					});
				}
				return {
					...v,
					eventId: event.id,
					type: input.type,
					serverTime: now.toISOString(),
					workDate,
					workedMinutes,
				};
			},
			{ timeout: 15000 },
		);
	}

	async todayState(employee: Employee & { shift?: Shift | null }) {
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: employee.tenantId } });
		const now = new Date();
		const today = localDate(now, tenant.timezone);
		const [day, open] = await Promise.all([
			this.prisma.attendanceDay.findUnique({
				where: { employeeId_workDate: { employeeId: employee.id, workDate: dateOnly(today) } },
			}),
			this.openSession(this.prisma, employee.id, now),
		]);
		const current = open ?? day;
		return {
			today,
			timezone: tenant.timezone,
			firstIn: current?.firstIn ?? null,
			lastOut: current?.lastOut ?? null,
			workedMinutes: current?.workedMinutes ?? 0,
			isLate: current?.isLate ?? false,
			canPunchIn: !open && !day?.firstIn,
			canPunchOut: !!open,
		};
	}

	/** Admin-added punch (audited). Used for corrections; never edits existing rows. */
	async addCorrection(
		admin: AdminSession,
		ctx: RequestContext,
		input: { employeeId: string; date: string; time: string; type: PunchType; reason: string },
	) {
		const employee = await this.prisma.employee.findFirst({ where: { id: input.employeeId, tenantId: admin.tenantId } });
		if (!employee) throw new NotFoundException('Employee not found');
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: admin.tenantId } });
		const effective = localDateTime(input.date, input.time, tenant.timezone);
		if (effective > new Date()) throw new BadRequestException('A correction cannot be in the future');
		return this.prisma.$transaction(async (tx) => {
			await this.lockEmployee(tx, employee.id);
			const event = await this.insertApproved(tx, employee, input.type, input.date, effective, 'ADMIN_CORRECTION', {
				actorUserId: admin.user.id,
				note: input.reason,
			});
			const day = await this.recomputeDay(tx, tenant.id, employee.id, input.date);
			await this.audit.admin(
				admin,
				ctx,
				{ action: 'attendance.correction.add', entity: 'AttendanceEvent', entityId: event.id, after: { ...input } },
				tx,
			);
			return { event, day };
		});
	}

	async voidEvent(admin: AdminSession, ctx: RequestContext, eventId: string, reason: string) {
		const target = await this.prisma.attendanceEvent.findFirst({
			where: { id: eventId, tenantId: admin.tenantId, accepted: true, voidsEventId: null },
		});
		if (!target) throw new NotFoundException('Accepted punch not found');
		const employee = await this.prisma.employee.findUniqueOrThrow({ where: { id: target.employeeId } });
		return this.prisma.$transaction(async (tx) => {
			await this.lockEmployee(tx, employee.id);
			const already = await tx.attendanceEvent.findFirst({ where: { voidsEventId: target.id } });
			if (already) throw new ConflictException('This punch is already voided');
			const event = await this.insertApproved(
				tx,
				employee,
				target.type,
				isoOf(target.workDate),
				target.effectiveTime,
				'ADMIN_CORRECTION',
				{ actorUserId: admin.user.id, note: reason, voidsEventId: target.id },
			);
			const day = await this.recomputeDay(tx, admin.tenantId, employee.id, isoOf(target.workDate));
			await this.audit.admin(
				admin,
				ctx,
				{
					action: 'attendance.punch.void',
					entity: 'AttendanceEvent',
					entityId: target.id,
					before: { type: target.type, effectiveTime: target.effectiveTime },
					after: { voidedBy: event.id, reason },
				},
				tx,
			);
			return { event, day };
		});
	}

	async insertApproved(
		tx: Tx,
		employee: Employee,
		type: PunchType,
		workDateIso: string,
		effective: Date,
		source: PunchSource,
		extra: { actorUserId?: string | null; note?: string | null; requestId?: string; voidsEventId?: string },
	) {
		return tx.attendanceEvent.create({
			data: {
				tenantId: employee.tenantId,
				employeeId: employee.id,
				type,
				source,
				effectiveTime: effective,
				workDate: dateOnly(workDateIso),
				accepted: true,
				confidence: 100,
				riskFlags: [source === 'MISSED_PUNCH' ? 'APPROVED_REQUEST' : 'ADMIN_ENTRY'],
				officeLocationId: employee.officeLocationId,
				actorUserId: extra.actorUserId ?? null,
				note: extra.note ?? null,
				requestId: extra.requestId,
				voidsEventId: extra.voidsEventId,
			},
		});
	}
}
