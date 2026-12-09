import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_SETTINGS } from '../settings/settings.schema';

export const RESERVED_SLUGS = new Set([
	'api', 'admin', 'login', 'register', 'setup', 'portal', 'attend', 'app', 'www', 'static', 'public', '_next', 'assets',
	'help', 'support', 'docs', 'settings', 'signup', 'signin', 'logout', 'favicon.ico', 'robots.txt', 'models',
]);

export interface SetupInput {
	companyName: string;
	timezone: string;
	employeeCodePrefix: string;
	adminName: string;
	email: string;
	password: string;
}

interface CreateInput extends SetupInput {
	slug: string;
}

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

@Injectable()
export class TenantService {
	constructor(private readonly prisma: PrismaService) {}

	/** The company this installation serves. */
	company() {
		return this.prisma.tenant.findFirst({ orderBy: { createdAt: 'asc' } });
	}

	/**
	 * First-run setup of the company and its MD (Super Admin). Serialised with an advisory lock so two
	 * simultaneous submissions cannot both succeed, and refused once the company exists.
	 */
	async setupCompany(input: SetupInput) {
		let slug = slugify(input.companyName);
		if (slug.length < 3 || RESERVED_SLUGS.has(slug)) slug = slugify(`company-${slug}`);
		return this.prisma.$transaction(async (tx) => {
			await tx.$executeRaw`SELECT pg_advisory_xact_lock(424242)`;
			if ((await tx.tenant.count()) > 0) throw new ConflictException('The company is already set up. Sign in instead.');
			return this.create(tx, { ...input, slug }, 'company.setup');
		});
	}

	/**
	 * Creates an additional data-isolated company. Not exposed over HTTP (the product serves one company);
	 * kept so tenant isolation stays enforced and testable.
	 */
	async createIsolated(input: CreateInput) {
		const slug = input.slug.toLowerCase();
		if (RESERVED_SLUGS.has(slug)) throw new ConflictException('This address is reserved');
		try {
			return await this.prisma.$transaction((tx) => this.create(tx, { ...input, slug }, 'company.create'));
		} catch (e) {
			if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('This address is already taken');
			throw e;
		}
	}

	private async create(tx: Prisma.TransactionClient, input: CreateInput, action: string) {
		const passwordHash = await bcrypt.hash(input.password, 12);
		const tenant = await tx.tenant.create({
			data: {
				name: input.companyName,
				slug: input.slug,
				timezone: input.timezone,
				employeeCodePrefix: input.employeeCodePrefix.toUpperCase(),
				settings: DEFAULT_SETTINGS as unknown as Prisma.InputJsonValue,
			},
		});
		const user = await tx.user.create({
			data: { tenantId: tenant.id, email: input.email.toLowerCase(), name: input.adminName, passwordHash, role: 'SUPER_ADMIN' },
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
				action,
				entity: 'Tenant',
				entityId: tenant.id,
				after: { name: tenant.name, slug: tenant.slug },
			},
		});
		return { tenant, user };
	}
}
