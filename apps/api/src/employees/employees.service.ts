import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Employee, Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { AuditService } from '../common/audit.service';
import type { AdminSession, RequestContext } from '../common/auth';
import { encrypt, hmac, randomPassword, sha256 } from '../common/crypto';
import { dateOnly } from '../common/time';
import { parse, zDate } from '../common/validation';
import { config } from '../config';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { MAX_DOCUMENT_BYTES, sniffDocumentType, StorageService } from '../storage/storage.service';

// ---------- Aadhaar (Verhoeff checksum) ----------
const D = [
	[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
	[3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
	[6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
	[9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P = [
	[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
	[8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
	[2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
export function isValidAadhaar(num: string): boolean {
	if (!/^[2-9]\d{11}$/.test(num)) return false;
	let c = 0;
	num
		.split('')
		.reverse()
		.forEach((ch, i) => (c = D[c][P[i % 8][Number(ch)]]));
	return c === 0;
}

/** Normalise to E.164. Ten-digit numbers are treated as Indian mobile numbers (+91). */
export function normalizePhone(raw: string): string | null {
	const s = raw.replace(/[\s\-()]/g, '');
	if (/^\d{10}$/.test(s)) return `+91${s}`;
	if (/^\+\d{10,15}$/.test(s)) return s;
	if (/^00\d{10,15}$/.test(s)) return `+${s.slice(2)}`;
	return null;
}

export function formatEmployeeCode(prefix: string, seq: number) {
	return `${prefix}${String(seq).padStart(4, '0')}`;
}

const optionalId = z.string().uuid().nullish();
const text = (max: number) => z.string().trim().max(max);

export const employeeSchema = z.object({
	aadhaarName: text(120).min(2, 'Name as per Aadhaar is required'),
	aadhaarNumber: z
		.string()
		.transform((v) => v.replace(/\s/g, ''))
		.refine((v) => v === '' || isValidAadhaar(v), 'Aadhaar number is not valid')
		.optional(),
	firstName: text(60).min(1, 'First name is required'),
	lastName: text(60).optional().nullable(),
	dateOfBirth: zDate.optional().nullable(),
	gender: z.enum(['MALE', 'FEMALE', 'OTHER', 'UNDISCLOSED']).optional().nullable(),
	phone: z.string().transform((v, ctx) => {
		const n = normalizePhone(v);
		if (!n) ctx.addIssue({ code: 'custom', message: 'Enter a valid mobile number with country code' });
		return n ?? '';
	}),
	email: z.string().trim().email().optional().nullable().or(z.literal('').transform(() => null)),
	addressLine: text(200).optional().nullable(),
	city: text(80).optional().nullable(),
	state: text(80).optional().nullable(),
	postalCode: text(12).optional().nullable(),
	departmentId: optionalId,
	designationId: optionalId,
	joiningDate: zDate,
	reportingManagerId: optionalId,
	shiftId: optionalId,
	officeLocationId: optionalId,
	employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN', 'CONSULTANT']).default('FULL_TIME'),
});

export const employeeUpdateSchema = employeeSchema.partial().extend({
	status: z.enum(['ACTIVE', 'ON_NOTICE', 'INACTIVE']).optional(),
});

export const DOCUMENT_TYPES = ['AADHAAR', 'PAN', 'PHOTO', 'RESUME', 'OFFER_LETTER', 'EDUCATION', 'EXPERIENCE', 'BANK', 'OTHER'] as const;

/** Never expose secrets or encrypted identity fields in API responses. */
export function publicEmployee<T extends Partial<Employee>>(e: T) {
	const { aadhaarEncrypted: _a, aadhaarHash: _h, portalPasswordHash, ...rest } = e as Employee;
	return { ...rest, hasPortalPassword: !!portalPasswordHash };
}

@Injectable()
export class EmployeesService {
	constructor(
		private readonly prisma: PrismaService,
		private readonly audit: AuditService,
		private readonly storage: StorageService,
		private readonly notifications: NotificationsService,
	) {}

	private async assertRefs(
		tenantId: string,
		r: { departmentId?: string | null; designationId?: string | null; shiftId?: string | null; officeLocationId?: string | null; reportingManagerId?: string | null },
		selfId?: string,
	) {
		const checks: [string, Promise<number>][] = [];
		if (r.departmentId) checks.push(['Department', this.prisma.department.count({ where: { id: r.departmentId, tenantId } })]);
		if (r.designationId) checks.push(['Designation', this.prisma.designation.count({ where: { id: r.designationId, tenantId } })]);
		if (r.shiftId) checks.push(['Shift', this.prisma.shift.count({ where: { id: r.shiftId, tenantId } })]);
		if (r.officeLocationId) checks.push(['Office location', this.prisma.officeLocation.count({ where: { id: r.officeLocationId, tenantId } })]);
		if (r.reportingManagerId) {
			if (r.reportingManagerId === selfId) throw new BadRequestException('An employee cannot report to themselves');
			checks.push(['Reporting manager', this.prisma.employee.count({ where: { id: r.reportingManagerId, tenantId } })]);
		}
		for (const [label, p] of checks) if ((await p) !== 1) throw new BadRequestException(`${label} not found`);
	}

	private identityData(aadhaarNumber: string | undefined) {
		if (!aadhaarNumber) return {};
		return { aadhaarEncrypted: encrypt(aadhaarNumber), aadhaarLast4: aadhaarNumber.slice(-4), aadhaarHash: hmac(aadhaarNumber) };
	}

	private async assertUniqueIdentity(tenantId: string, aadhaarNumber: string | undefined, excludeId?: string) {
		if (!aadhaarNumber) return;
		const dup = await this.prisma.employee.findFirst({
			where: { tenantId, aadhaarHash: hmac(aadhaarNumber), ...(excludeId ? { id: { not: excludeId } } : {}) },
			select: { employeeCode: true },
		});
		if (dup) throw new ConflictException(`This Aadhaar number is already registered to ${dup.employeeCode}`);
	}

	/**
	 * CREATE EMPLOYEE. The code comes from a per-tenant counter incremented with UPDATE ... RETURNING inside
	 * the same transaction as the insert: the row lock serialises concurrent onboarding, the unique index on
	 * (tenantId, employeeCode) is the final guard, and the counter never goes backwards so codes are never reused.
	 */
	async create(admin: AdminSession, ctx: RequestContext, body: unknown) {
		const input = parse(employeeSchema, body);
		if (!input.officeLocationId) {
			// Default to the company's only active office so attendance is never blocked by a missing assignment.
			const offices = await this.prisma.officeLocation.findMany({ where: { tenantId: admin.tenantId, isActive: true }, select: { id: true }, take: 2 });
			if (offices.length === 1) input.officeLocationId = offices[0].id;
		}
		await this.assertRefs(admin.tenantId, input);
		const aadhaar = input.aadhaarNumber || undefined;
		await this.assertUniqueIdentity(admin.tenantId, aadhaar);
		const tempPassword = randomPassword(10);
		const portalPasswordHash = await bcrypt.hash(tempPassword, 12);
		const { aadhaarNumber: _n, dateOfBirth, joiningDate, ...rest } = input;

		let employee: Employee;
		try {
			employee = await this.prisma.$transaction(async (tx) => {
				const [seq] = await tx.$queryRaw<{ employeeCodeSeq: number; employeeCodePrefix: string }[]>`
					UPDATE "Tenant" SET "employeeCodeSeq" = "employeeCodeSeq" + 1, "updatedAt" = now()
					WHERE id = ${admin.tenantId}
					RETURNING "employeeCodeSeq", "employeeCodePrefix"`;
				const employeeCode = formatEmployeeCode(seq.employeeCodePrefix, seq.employeeCodeSeq);
				const created = await tx.employee.create({
					data: {
						...rest,
						...this.identityData(aadhaar),
						tenantId: admin.tenantId,
						employeeCode,
						dateOfBirth: dateOfBirth ? dateOnly(dateOfBirth) : null,
						joiningDate: dateOnly(joiningDate),
						portalPasswordHash,
						createdById: admin.user.id,
					},
				});
				await this.audit.admin(
					admin,
					ctx,
					{ action: 'employee.create', entity: 'Employee', entityId: created.id, after: publicEmployee(created) },
					tx,
				);
				return created;
			});
		} catch (e) {
			if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
				const target = String((e.meta as { target?: string[] })?.target ?? '');
				if (target.includes('phone')) throw new ConflictException('An employee with this phone number already exists');
				throw new ConflictException('Employee code collision, please retry');
			}
			throw e;
		}

		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: admin.tenantId } });
		const vars = {
			name: employee.firstName,
			company: tenant.name,
			employee_code: employee.employeeCode,
			portal_link: `${config().APP_PUBLIC_URL}/${tenant.slug}/portal`,
		};
		await this.notifications.enqueue(tenant.id, 'WHATSAPP', 'WELCOME', employee.phone, vars, { employeeId: employee.id, dedupeKey: `welcome:wa:${employee.id}` });
		await this.notifications.enqueue(tenant.id, 'EMAIL', 'WELCOME', employee.email, vars, { employeeId: employee.id, dedupeKey: `welcome:email:${employee.id}` });
		return { employee: publicEmployee(employee), temporaryPassword: tempPassword };
	}

	async list(tenantId: string, q: { search?: string; departmentId?: string; officeLocationId?: string; status?: string; page?: number; pageSize?: number }) {
		const page = Math.max(1, Number(q.page) || 1);
		const pageSize = Math.min(100, Math.max(5, Number(q.pageSize) || 25));
		const where: Prisma.EmployeeWhereInput = {
			tenantId,
			...(q.departmentId ? { departmentId: q.departmentId } : {}),
			...(q.officeLocationId ? { officeLocationId: q.officeLocationId } : {}),
			...(q.status ? { status: q.status as Employee['status'] } : {}),
			...(q.search
				? {
						OR: [
							{ firstName: { contains: q.search, mode: 'insensitive' } },
							{ lastName: { contains: q.search, mode: 'insensitive' } },
							{ aadhaarName: { contains: q.search, mode: 'insensitive' } },
							{ employeeCode: { contains: q.search, mode: 'insensitive' } },
							{ phone: { contains: q.search } },
							{ email: { contains: q.search, mode: 'insensitive' } },
						],
					}
				: {}),
		};
		const [total, rows] = await Promise.all([
			this.prisma.employee.count({ where }),
			this.prisma.employee.findMany({
				where,
				orderBy: { createdAt: 'desc' },
				skip: (page - 1) * pageSize,
				take: pageSize,
				include: { department: true, designation: true, shift: true, officeLocation: true },
			}),
		]);
		return { total, page, pageSize, rows: rows.map(publicEmployee) };
	}

	async get(tenantId: string, id: string) {
		const e = await this.prisma.employee.findFirst({
			where: { id, tenantId },
			include: {
				department: true,
				designation: true,
				shift: true,
				officeLocation: true,
				reportingManager: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
				documents: { orderBy: { createdAt: 'desc' } },
				faceProfile: { select: { enrolledAt: true, retentionUntil: true, provider: true } },
				user: { select: { id: true, email: true, role: true } },
			},
		});
		if (!e) throw new NotFoundException('Employee not found');
		return publicEmployee(e);
	}

	async update(admin: AdminSession, ctx: RequestContext, id: string, body: unknown) {
		const input = parse(employeeUpdateSchema, body);
		const before = await this.prisma.employee.findFirst({ where: { id, tenantId: admin.tenantId } });
		if (!before) throw new NotFoundException('Employee not found');
		await this.assertRefs(admin.tenantId, input, id);
		const aadhaar = input.aadhaarNumber || undefined;
		await this.assertUniqueIdentity(admin.tenantId, aadhaar, id);
		const { aadhaarNumber: _n, dateOfBirth, joiningDate, status, ...rest } = input;
		const deactivating = status === 'INACTIVE' && before.status !== 'INACTIVE';
		try {
			const after = await this.prisma.$transaction(async (tx) => {
				const updated = await tx.employee.update({
					where: { id },
					data: {
						...rest,
						...this.identityData(aadhaar),
						...(status ? { status } : {}),
						...(dateOfBirth !== undefined ? { dateOfBirth: dateOfBirth ? dateOnly(dateOfBirth) : null } : {}),
						...(joiningDate ? { joiningDate: dateOnly(joiningDate) } : {}),
						// Deactivation ends portal sessions immediately.
						...(deactivating ? { portalTokenVersion: { increment: 1 } } : {}),
					},
				});
				if (deactivating) {
					// Biometric templates are not retained after employment ends.
					await tx.faceProfile.deleteMany({ where: { employeeId: id } });
					if (before.id) await tx.user.updateMany({ where: { employeeId: id }, data: { isActive: false, tokenVersion: { increment: 1 } } });
				}
				await this.audit.admin(
					admin,
					ctx,
					{ action: deactivating ? 'employee.deactivate' : 'employee.update', entity: 'Employee', entityId: id, before: publicEmployee(before), after: publicEmployee(updated) },
					tx,
				);
				return updated;
			});
			return publicEmployee(after);
		} catch (e) {
			if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
				throw new ConflictException('An employee with this phone number already exists');
			}
			throw e;
		}
	}

	async resetPortalPassword(admin: AdminSession, ctx: RequestContext, id: string) {
		const emp = await this.prisma.employee.findFirst({ where: { id, tenantId: admin.tenantId } });
		if (!emp) throw new NotFoundException('Employee not found');
		const temporaryPassword = randomPassword(10);
		await this.prisma.employee.update({
			where: { id },
			data: { portalPasswordHash: await bcrypt.hash(temporaryPassword, 12), portalTokenVersion: { increment: 1 } },
		});
		await this.audit.admin(admin, ctx, { action: 'employee.portal_password.reset', entity: 'Employee', entityId: id });
		return { temporaryPassword };
	}

	// ---------- Documents ----------

	async uploadDocument(admin: AdminSession, ctx: RequestContext, employeeId: string, docType: string, file: Express.Multer.File | undefined) {
		if (!file) throw new BadRequestException('Choose a file to upload');
		if (!(DOCUMENT_TYPES as readonly string[]).includes(docType)) throw new BadRequestException('Unknown document type');
		if (file.size > MAX_DOCUMENT_BYTES) throw new BadRequestException('Files must be 10 MB or smaller');
		const mime = sniffDocumentType(file.buffer);
		if (!mime) throw new BadRequestException('Only PDF, JPG and PNG files are accepted');
		const emp = await this.prisma.employee.findFirst({ where: { id: employeeId, tenantId: admin.tenantId } });
		if (!emp) throw new NotFoundException('Employee not found');
		const storageKey = await this.storage.put(admin.tenantId, file.buffer, mime);
		const doc = await this.prisma.employeeDocument.create({
			data: {
				tenantId: admin.tenantId,
				employeeId,
				docType,
				originalName: file.originalname.slice(0, 200),
				mimeType: mime,
				sizeBytes: file.size,
				storageKey,
				sha256: sha256(file.buffer),
				uploadedById: admin.user.id,
			},
		});
		await this.audit.admin(admin, ctx, { action: 'employee.document.upload', entity: 'EmployeeDocument', entityId: doc.id, after: { employeeId, docType, name: doc.originalName } });
		return doc;
	}

	async documentUrl(admin: AdminSession, ctx: RequestContext, employeeId: string, docId: string) {
		const doc = await this.prisma.employeeDocument.findFirst({ where: { id: docId, employeeId, tenantId: admin.tenantId } });
		if (!doc) throw new NotFoundException('Document not found');
		await this.audit.admin(admin, ctx, { action: 'employee.document.access', entity: 'EmployeeDocument', entityId: doc.id });
		return { url: await this.storage.signedUrl(doc.storageKey, doc.originalName), expiresInSeconds: 300 };
	}

	async saveOcr(tenantId: string, docId: string, text: string) {
		return this.prisma.employeeDocument.updateMany({ where: { id: docId, tenantId }, data: { ocrText: text.slice(0, 20000) } });
	}
}
