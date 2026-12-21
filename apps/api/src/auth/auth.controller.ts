import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Res, UnauthorizedException, Patch } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import bcrypt from 'bcryptjs';
import type { Response } from 'express';
import { z } from 'zod';
import { AttendanceLinkService } from '../attendance/link.service';
import { AuditService } from '../common/audit.service';
import {
	Admin,
	AdminAccess,
	AdminSession,
	Emp,
	EmployeeAccess,
	EmployeeSession,
	Public,
	ReqCtx,
	RequestContext,
	SessionService,
} from '../common/auth';
import { parse } from '../common/validation';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { resolveSettings } from '../settings/settings.schema';
import { TenantService } from './tenant.service';

const password = z
	.string()
	.min(10, 'Password must be at least 10 characters')
	.max(128)
	.regex(/[A-Za-z]/, 'Password must contain a letter')
	.regex(/\d/, 'Password must contain a number');

const timezone = z.string().refine((tz) => {
	try {
		new Intl.DateTimeFormat('en', { timeZone: tz });
		return true;
	} catch {
		return false;
	}
}, 'Unknown timezone');

/** One-time company setup: creates the company and its MD (Super Admin). Refused once the company exists. */
const setupSchema = z.object({
	companyName: z.string().trim().min(2).max(120),
	timezone,
	employeeCodePrefix: z
		.string()
		.trim()
		.regex(/^[A-Za-z]{2,6}$/, 'Use 2-6 letters')
		.default('EMP'),
	adminName: z.string().trim().min(2).max(80),
	email: z.string().trim().email(),
	password,
});

const loginSchema = z.object({ slug: z.string().trim().toLowerCase().optional(), email: z.string().trim().email(), password: z.string().min(1).max(200) });

// Constant work factor for unknown users so response time does not reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password-0', 12);

@Controller()
export class AuthController {
	constructor(
		private readonly prisma: PrismaService,
		private readonly tenants: TenantService,
		private readonly sessions: SessionService,
		private readonly links: AttendanceLinkService,
		private readonly notifications: NotificationsService,
		private readonly audit: AuditService,
	) {}

	@Public()
	@Get('public/tenant/:slug')
	async tenantInfo(@Param('slug') slug: string) {
		const t = await this.prisma.tenant.findUnique({ where: { slug: slug.toLowerCase() }, select: { name: true, slug: true } });
		if (!t) throw new NotFoundException('Workspace not found');
		return t;
	}

	/** Tells the web app whether the company has been set up, and its public name and address. */
	@Public()
	@Get('public/setup')
	async setupStatus() {
		const t = await this.tenants.company();
		return t ? { configured: true, company: { name: t.name, slug: t.slug } } : { configured: false, company: null };
	}

	@Public()
	@Throttle({ default: { limit: 5, ttl: 60_000 } })
	@Post('public/setup')
	async setup(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
		const input = parse(setupSchema, body);
		const { tenant, user } = await this.tenants.setupCompany(input);
		this.sessions.issueAdmin(res, user);
		return { tenant: { name: tenant.name, slug: tenant.slug } };
	}

	@Public()
	@Throttle({ default: { limit: 10, ttl: 60_000 } })
	@HttpCode(200)
	@Post('public/login')
	async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response, @ReqCtx() ctx: RequestContext) {
		const input = parse(loginSchema, body);
		const tenant = input.slug ? await this.prisma.tenant.findUnique({ where: { slug: input.slug } }) : await this.tenants.company();
		const user = tenant
			? await this.prisma.user.findUnique({ where: { tenantId_email: { tenantId: tenant.id, email: input.email.toLowerCase() } } })
			: null;
		const ok = await bcrypt.compare(input.password, user?.passwordHash ?? DUMMY_HASH);
		if (!tenant || !user || !ok || !user.isActive || user.role === 'EMPLOYEE') {
			if (tenant && user) {
				await this.audit.system(tenant.id, `${user.email}`, { action: 'auth.login.failed', entity: 'User', entityId: user.id }, ctx.ip);
			}
			throw new UnauthorizedException('Invalid email or password');
		}
		await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
		await this.audit.system(tenant.id, `${user.name} <${user.email}>`, { action: 'auth.login', entity: 'User', entityId: user.id }, ctx.ip);
		this.sessions.issueAdmin(res, user);
		return { tenant: { name: tenant.name, slug: tenant.slug } };
	}

	@AdminAccess()
	@HttpCode(200)
	@Post('admin/logout')
	logout(@Res({ passthrough: true }) res: Response) {
		this.sessions.clear(res, 'admin');
		return { ok: true };
	}

	@AdminAccess()
	@Get('admin/me')
	async me(@Admin() admin: AdminSession) {
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: admin.tenantId } });
		const unread = await this.prisma.notification.count({ where: { tenantId: admin.tenantId, userId: admin.user.id, readAt: null } });
		return {
			user: { id: admin.user.id, name: admin.user.name, email: admin.user.email, role: admin.user.role },
			tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug, timezone: tenant.timezone, employeeCodePrefix: tenant.employeeCodePrefix },
			permissions: [...admin.permissions],
			isSuper: admin.isSuper,
			unreadNotifications: unread,
		};
	}

	/** Any admin (including the MD) can correct their own display name. */
	@AdminAccess()
	@Patch('admin/me')
	async updateMe(@Admin() admin: AdminSession, @Body() body: unknown, @ReqCtx() ctx: RequestContext) {
		const input = parse(z.object({ name: z.string().trim().min(2).max(80) }), body);
		const user = await this.prisma.$transaction(async (tx) => {
			const u = await tx.user.update({ where: { id: admin.user.id }, data: { name: input.name } });
			await this.audit.admin(admin, ctx, { action: 'admin.profile.update', entity: 'User', entityId: u.id, before: { name: admin.user.name }, after: { name: u.name } }, tx);
			return u;
		});
		return { id: user.id, name: user.name };
	}

	@AdminAccess()
	@HttpCode(200)
	@Post('admin/me/password')
	async changePassword(@Admin() admin: AdminSession, @Body() body: unknown, @Res({ passthrough: true }) res: Response, @ReqCtx() ctx: RequestContext) {
		const input = parse(z.object({ currentPassword: z.string(), newPassword: password }), body);
		if (!(await bcrypt.compare(input.currentPassword, admin.user.passwordHash))) throw new UnauthorizedException('Current password is incorrect');
		const user = await this.prisma.user.update({
			where: { id: admin.user.id },
			data: { passwordHash: await bcrypt.hash(input.newPassword, 12), tokenVersion: { increment: 1 } },
		});
		await this.audit.admin(admin, ctx, { action: 'auth.password.change', entity: 'User', entityId: user.id });
		this.sessions.issueAdmin(res, user);
		return { ok: true };
	}

	// ---------------- Employee access ----------------

	@Public()
	@Throttle({ default: { limit: 10, ttl: 60_000 } })
	@HttpCode(200)
	@Post('public/attend/verify')
	async verifyLink(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
		const input = parse(z.object({ slug: z.string(), token: z.string().min(20).max(200), employeeCode: z.string().trim().min(2).max(30) }), body);
		const tenant = await this.prisma.tenant.findUnique({ where: { slug: input.slug.toLowerCase() } });
		if (!tenant) throw new NotFoundException('Workspace not found');
		const r = await this.links.consume(tenant.id, input.token, input.employeeCode);
		if (!r.ok) {
			const messages: Record<typeof r.reason, string> = {
				invalid: 'This attendance link is not valid.',
				expired: 'This attendance link has expired. Request a new link below.',
				used: 'This attendance link was already used. Request a new link below.',
				locked: 'Too many wrong attempts. Request a new link below.',
				wrong_code: 'The employee code does not match this link.',
			};
			throw new UnauthorizedException({ message: messages[r.reason], reason: r.reason });
		}
		const employee = await this.prisma.employee.findUniqueOrThrow({ where: { id: r.employeeId } });
		this.sessions.issueEmployee(res, employee, 'link');
		return { ok: true };
	}

	@Public()
	@Throttle({ default: { limit: 5, ttl: 60_000 } })
	@HttpCode(200)
	@Post('public/attend/request-link')
	async requestLink(@Body() body: unknown) {
		const input = parse(z.object({ slug: z.string(), employeeCode: z.string().trim().min(2).max(30) }), body);
		const generic = { ok: true, message: 'If the employee code is valid, a new link has been sent to the registered WhatsApp number.' };
		const tenant = await this.prisma.tenant.findUnique({ where: { slug: input.slug.toLowerCase() } });
		if (!tenant) return generic;
		const emp = await this.prisma.employee.findUnique({
			where: { tenantId_employeeCode: { tenantId: tenant.id, employeeCode: input.employeeCode.toUpperCase() } },
		});
		if (!emp || emp.status === 'INACTIVE') return generic;
		const ttl = 30;
		// At most one on-demand link per employee every 2 minutes.
		const bucket = Math.floor(Date.now() / 120_000);
		const dedupeKey = `link:${emp.id}:${bucket}`;
		if (await this.prisma.outboundMessage.findUnique({ where: { dedupeKey } })) return generic;
		const link = await this.links.create(tenant, emp.id, ttl);
		await this.notifications.enqueue(
			tenant.id,
			'WHATSAPP',
			'ATTENDANCE_LINK',
			emp.phone,
			{ name: emp.firstName, company: tenant.name, valid_minutes: ttl, link: link.url },
			{ employeeId: emp.id, dedupeKey },
		);
		return generic;
	}

	@Public()
	@Throttle({ default: { limit: 10, ttl: 60_000 } })
	@HttpCode(200)
	@Post('public/portal/login')
	async employeeLogin(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
		const input = parse(z.object({ slug: z.string(), employeeCode: z.string().trim().min(2).max(30), password: z.string().min(1).max(200) }), body);
		const tenant = await this.prisma.tenant.findUnique({ where: { slug: input.slug.toLowerCase() } });
		const emp = tenant
			? await this.prisma.employee.findUnique({
					where: { tenantId_employeeCode: { tenantId: tenant.id, employeeCode: input.employeeCode.toUpperCase() } },
				})
			: null;
		const ok = await bcrypt.compare(input.password, emp?.portalPasswordHash ?? DUMMY_HASH);
		if (!emp || !ok || emp.status === 'INACTIVE') throw new UnauthorizedException('Invalid employee code or password');
		this.sessions.issueEmployee(res, emp, 'password');
		return { ok: true };
	}

	@EmployeeAccess()
	@HttpCode(200)
	@Post('portal/logout')
	employeeLogout(@Res({ passthrough: true }) res: Response) {
		this.sessions.clear(res, 'employee');
		return { ok: true };
	}

	@EmployeeAccess()
	@HttpCode(200)
	@Post('portal/password')
	async employeePassword(@Emp() s: EmployeeSession, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
		const input = parse(z.object({ newPassword: password }), body);
		const emp = await this.prisma.employee.update({
			where: { id: s.employee.id },
			data: { portalPasswordHash: await bcrypt.hash(input.newPassword, 12), portalTokenVersion: { increment: 1 } },
		});
		this.sessions.issueEmployee(res, emp, s.via);
		return { ok: true };
	}

	@EmployeeAccess()
	@Get('portal/me')
	async employeeMe(@Emp() s: EmployeeSession) {
		const emp = await this.prisma.employee.findUniqueOrThrow({
			where: { id: s.employee.id },
			include: { tenant: true, department: true, designation: true, shift: true, officeLocation: true, reportingManager: true, faceProfile: { select: { enrolledAt: true } } },
		});
		const settings = resolveSettings(emp.tenant.settings);
		const unread = await this.prisma.notification.count({ where: { employeeId: emp.id, readAt: null } });
		return {
			via: s.via,
			tenant: { name: emp.tenant.name, slug: emp.tenant.slug, timezone: emp.tenant.timezone },
			employee: {
				id: emp.id,
				employeeCode: emp.employeeCode,
				name: [emp.firstName, emp.lastName].filter(Boolean).join(' '),
				aadhaarName: emp.aadhaarName,
				phone: emp.phone,
				email: emp.email,
				department: emp.department?.name ?? null,
				designation: emp.designation?.name ?? null,
				joiningDate: emp.joiningDate,
				employmentType: emp.employmentType,
				reportingManager: emp.reportingManager ? [emp.reportingManager.firstName, emp.reportingManager.lastName].filter(Boolean).join(' ') : null,
				shift: emp.shift ? { name: emp.shift.name, startTime: emp.shift.startTime, endTime: emp.shift.endTime, graceMinutes: emp.shift.graceMinutes, workDays: emp.shift.workDays } : null,
				officeLocation: emp.officeLocation ? { name: emp.officeLocation.name, address: emp.officeLocation.address, radiusMeters: emp.officeLocation.radiusMeters } : null,
				hasPassword: !!emp.portalPasswordHash,
				faceEnrolled: !!emp.faceProfile,
				faceConsentAt: emp.faceConsentAt,
			},
			modules: {
				leave: { enabled: settings.modules.leave.enabled, fields: settings.modules.leave.fields, customFields: settings.modules.leave.customFields, allowHalfDay: settings.modules.leave.allowHalfDay, maxDaysPerRequest: settings.modules.leave.maxDaysPerRequest },
				permission: { enabled: settings.modules.permission.enabled, fields: settings.modules.permission.fields, customFields: settings.modules.permission.customFields, maxMinutesPerRequest: settings.modules.permission.maxMinutesPerRequest },
				missedPunch: { enabled: settings.modules.missedPunch.enabled, fields: settings.modules.missedPunch.fields, customFields: settings.modules.missedPunch.customFields, maxBackdateDays: settings.modules.missedPunch.maxBackdateDays },
				weekOff: { enabled: settings.modules.weekOff.enabled, fields: settings.modules.weekOff.fields, customFields: settings.modules.weekOff.customFields, maxPerWeek: settings.modules.weekOff.maxPerWeek, minNoticeDays: settings.modules.weekOff.minNoticeDays, maxBackdateDays: settings.modules.weekOff.maxBackdateDays },
				attendanceHistory: settings.modules.attendanceHistory,
				monthlyAttendance: settings.modules.monthlyAttendance,
				shiftDetails: settings.modules.shiftDetails,
				holidayCalendar: settings.modules.holidayCalendar,
				profile: settings.modules.profile,
				notifications: settings.modules.notifications,
			},
			face: { enabled: settings.face.enabled, requiredForPunch: settings.face.requiredForPunch },
			selfieRequired: settings.attendance.selfieRequired,
			unreadNotifications: unread,
		};
	}
}
