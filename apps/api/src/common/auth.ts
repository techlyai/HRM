import {
	CanActivate,
	createParamDecorator,
	ExecutionContext,
	ForbiddenException,
	Injectable,
	SetMetadata,
	UnauthorizedException,
	applyDecorators,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Employee, User, UserRole } from '@prisma/client';
import type { Request, Response } from 'express';
import { config } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { ALL_PERMISSIONS, Permission } from './permissions';

export const ADMIN_COOKIE = 'hrm_admin';
export const EMPLOYEE_COOKIE = 'hrm_emp';

export type AccessKind = 'public' | 'admin' | 'super' | 'employee';
const ACCESS_KEY = 'hrm:access';
const PERMS_KEY = 'hrm:perms';

/** Open endpoint (login, registration, webhooks, signed file downloads). */
export const Public = () => SetMetadata(ACCESS_KEY, 'public');
/** Admin endpoint. With permissions, the admin must hold ALL listed permissions (Super Admin always passes). */
export const AdminAccess = (...perms: Permission[]) =>
	applyDecorators(SetMetadata(ACCESS_KEY, 'admin'), SetMetadata(PERMS_KEY, perms));
/** Super Admin only (policies, admin users, audit log, locations, templates). */
export const SuperAdminOnly = () => SetMetadata(ACCESS_KEY, 'super');
/** Employee self-service endpoint. */
export const EmployeeAccess = () => SetMetadata(ACCESS_KEY, 'employee');

export interface AdminSession {
	kind: 'admin';
	user: User;
	tenantId: string;
	permissions: Set<Permission>;
	isSuper: boolean;
}
export interface EmployeeSession {
	kind: 'employee';
	employee: Employee;
	tenantId: string;
	via: 'link' | 'password';
}

export interface RequestContext {
	ip: string | null;
	userAgent: string | null;
}

export type AuthedRequest = Request & { admin?: AdminSession; emp?: EmployeeSession };

interface AdminClaims {
	k: 'a';
	sub: string;
	tid: string;
	tv: number;
}
interface EmployeeClaims {
	k: 'e';
	sub: string;
	tid: string;
	tv: number;
	via: 'link' | 'password';
}

@Injectable()
export class SessionService {
	constructor(
		private readonly jwt: JwtService,
		private readonly prisma: PrismaService,
	) {}

	private cookieOpts(maxAgeMs: number) {
		return {
			httpOnly: true,
			sameSite: 'lax' as const,
			secure: config().NODE_ENV === 'production',
			path: '/',
			maxAge: maxAgeMs,
		};
	}

	issueAdmin(res: Response, user: User) {
		const claims: AdminClaims = { k: 'a', sub: user.id, tid: user.tenantId, tv: user.tokenVersion };
		const token = this.jwt.sign(claims, { expiresIn: '10h' });
		res.cookie(ADMIN_COOKIE, token, this.cookieOpts(10 * 3600 * 1000));
		return token;
	}

	issueEmployee(res: Response, emp: Employee, via: 'link' | 'password') {
		// Password sessions last a working week so a morning sign-in still works for the evening check-out.
		const ttl = via === 'link' ? 45 * 60 : 7 * 24 * 3600;
		const claims: EmployeeClaims = { k: 'e', sub: emp.id, tid: emp.tenantId, tv: emp.portalTokenVersion, via };
		const token = this.jwt.sign(claims, { expiresIn: ttl });
		res.cookie(EMPLOYEE_COOKIE, token, this.cookieOpts(ttl * 1000));
		return token;
	}

	clear(res: Response, which: 'admin' | 'employee') {
		res.clearCookie(which === 'admin' ? ADMIN_COOKIE : EMPLOYEE_COOKIE, { path: '/' });
	}

	private read<T>(req: Request, cookie: string): T | null {
		const raw = req.cookies?.[cookie];
		if (!raw) return null;
		try {
			return this.jwt.verify<T & object>(raw) as T;
		} catch {
			return null;
		}
	}

	/** Loads the admin fresh from the database on every request so revocations apply immediately. */
	async loadAdmin(req: Request): Promise<AdminSession | null> {
		const c = this.read<AdminClaims>(req, ADMIN_COOKIE);
		if (!c || c.k !== 'a') return null;
		const user = await this.prisma.user.findFirst({
			where: { id: c.sub, tenantId: c.tid },
			include: { permissions: true },
		});
		if (!user || !user.isActive || user.tokenVersion !== c.tv || user.role === UserRole.EMPLOYEE) return null;
		const isSuper = user.role === UserRole.SUPER_ADMIN;
		const permissions = new Set<Permission>(
			isSuper ? ALL_PERMISSIONS : (user.permissions.map((p) => p.permission) as Permission[]),
		);
		const { permissions: _p, ...plain } = user;
		return { kind: 'admin', user: plain as User, tenantId: user.tenantId, permissions, isSuper };
	}

	async loadEmployee(req: Request): Promise<EmployeeSession | null> {
		const c = this.read<EmployeeClaims>(req, EMPLOYEE_COOKIE);
		if (!c || c.k !== 'e') return null;
		const employee = await this.prisma.employee.findFirst({ where: { id: c.sub, tenantId: c.tid } });
		if (!employee || employee.status === 'INACTIVE' || employee.portalTokenVersion !== c.tv) return null;
		return { kind: 'employee', employee, tenantId: employee.tenantId, via: c.via };
	}
}

/**
 * Global guard, default-deny: every route must declare its access level with a decorator.
 * Routes without one are rejected, so a forgotten decorator can never expose an admin API.
 */
@Injectable()
export class AccessGuard implements CanActivate {
	constructor(
		private readonly reflector: Reflector,
		private readonly sessions: SessionService,
	) {}

	async canActivate(ctx: ExecutionContext): Promise<boolean> {
		const access = this.reflector.getAllAndOverride<AccessKind | undefined>(ACCESS_KEY, [
			ctx.getHandler(),
			ctx.getClass(),
		]);
		const req = ctx.switchToHttp().getRequest<AuthedRequest>();
		if (!access) throw new ForbiddenException('Route has no access policy');
		if (access === 'public') return true;

		if (access === 'employee') {
			const emp = await this.sessions.loadEmployee(req);
			if (!emp) throw new UnauthorizedException('Please verify your employee code again');
			req.emp = emp;
			return true;
		}

		const admin = await this.sessions.loadAdmin(req);
		if (!admin) throw new UnauthorizedException('Please sign in');
		req.admin = admin;
		if (access === 'super') {
			if (!admin.isSuper) throw new ForbiddenException('Only the Super Admin can do this');
			return true;
		}
		const required =
			this.reflector.getAllAndOverride<Permission[] | undefined>(PERMS_KEY, [ctx.getHandler(), ctx.getClass()]) ??
			[];
		const missing = required.filter((p) => !admin.permissions.has(p));
		if (missing.length) throw new ForbiddenException(`Missing permission: ${missing.join(', ')}`);
		return true;
	}
}

export const Admin = createParamDecorator((_: unknown, ctx: ExecutionContext): AdminSession => {
	const req = ctx.switchToHttp().getRequest<AuthedRequest>();
	if (!req.admin) throw new UnauthorizedException();
	return req.admin;
});

export const Emp = createParamDecorator((_: unknown, ctx: ExecutionContext): EmployeeSession => {
	const req = ctx.switchToHttp().getRequest<AuthedRequest>();
	if (!req.emp) throw new UnauthorizedException();
	return req.emp;
});

export const ReqCtx = createParamDecorator((_: unknown, ctx: ExecutionContext): RequestContext => {
	const req = ctx.switchToHttp().getRequest<Request>();
	const fwd = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim();
	return { ip: fwd || req.ip || null, userAgent: (req.headers['user-agent'] as string) ?? null };
});
