import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_SETTINGS } from '../settings/settings.schema';

export const RESERVED_SLUGS = new Set([
	'api', 'admin', 'login', 'register', 'portal', 'attend', 'app', 'www', 'static', 'public', '_next', 'assets',
	'help', 'support', 'docs', 'settings', 'signup', 'signin', 'logout', 'favicon.ico', 'robots.txt', 'models',
]);

export interface RegisterInput {
	businessName: string;
	slug: string;
	timezone: string;
	employeeCodePrefix: string;
	adminName: string;
	email: string;
	password: string;
}

@Injectable()
export class TenantService {
	constructor(private readonly prisma: PrismaService) {}

	/** Creates an isolated workspace for a business, its MD (Super Admin) login and sensible starting data. */
	async register(input: RegisterInput) {
		const slug = input.slug.toLowerCase();
		if (RESERVED_SLUGS.has(slug)) throw new ConflictException('This workspace address is reserved');
		const passwordHash = await bcrypt.hash(input.password, 12);
		try {
			return await this.prisma.$transaction(async (tx) => {
				const tenant = await tx.tenant.create({
					data: {
						name: input.businessName,
						slug,
						timezone: input.timezone,
						employeeCodePrefix: input.employeeCodePrefix.toUpperCase(),
						settings: DEFAULT_SETTINGS as unknown as Prisma.InputJsonValue,
					},
				});
				const user = await tx.user.create({
					data: {
						tenantId: tenant.id,
						email: input.email.toLowerCase(),
						name: input.adminName,
						passwordHash,
						role: 'SUPER_ADMIN',
					},
				});
				await tx.shift.create({
					data: { tenantId: tenant.id, name: 'General', startTime: '09:30', endTime: '18:30', graceMinutes: 10, workDays: [1, 2, 3, 4, 5, 6] },
				});
				await tx.leaveType.createMany({
					data: [
						{ tenantId: tenant.id, name: 'Casual Leave', code: 'CL', annualQuota: 12 },
						{ tenantId: tenant.id, name: 'Sick Leave', code: 'SL', annualQuota: 8 },
						{ tenantId: tenant.id, name: 'Earned Leave', code: 'EL', annualQuota: 15 },
						{ tenantId: tenant.id, name: 'Loss of Pay', code: 'LOP', annualQuota: 365, paid: false },
					],
				});
				await tx.auditLog.create({
					data: {
						tenantId: tenant.id,
						actorUserId: user.id,
						actorLabel: `${user.name} <${user.email}>`,
						action: 'tenant.register',
						entity: 'Tenant',
						entityId: tenant.id,
						after: { name: tenant.name, slug: tenant.slug },
					},
				});
				return { tenant, user };
			});
		} catch (e) {
			if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
				throw new ConflictException('This workspace address is already taken');
			}
			throw e;
		}
	}
}
