import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { AuditService } from '../common/audit.service';
import { Admin, AdminSession, ReqCtx, RequestContext, SuperAdminOnly } from '../common/auth';
import { randomPassword } from '../common/crypto';
import { ALL_PERMISSIONS, PERMISSIONS, Permission } from '../common/permissions';
import { parse } from '../common/validation';
import { config } from '../config';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

const permList = z.array(z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]])).max(ALL_PERMISSIONS.length);

/** Super Admin exclusively manages Manager/Admin users and their individual permissions. */
@Controller('admin/admins')
export class AdminsController {
	constructor(
		private readonly prisma: PrismaService,
		private readonly audit: AuditService,
		private readonly notifications: NotificationsService,
	) {}

	@SuperAdminOnly()
	@Get('catalog')
	catalog() {
		return Object.entries(PERMISSIONS).map(([key, label]) => ({ key, label, group: key.split('.')[0] }));
	}

	@SuperAdminOnly()
	@Get()
	async list(@Admin() a: AdminSession) {
		const users = await this.prisma.user.findMany({
			where: { tenantId: a.tenantId, role: { in: ['ADMIN', 'SUPER_ADMIN'] } },
			include: { permissions: true, employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } } },
			orderBy: [{ role: 'desc' }, { createdAt: 'asc' }],
		});
		return users.map(({ passwordHash: _p, tokenVersion: _t, permissions, ...u }) => ({
			...u,
			permissions: u.role === 'SUPER_ADMIN' ? ALL_PERMISSIONS : permissions.map((p) => p.permission),
		}));
	}

	@SuperAdminOnly()
	@Post()
	async create(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Body() body: unknown) {
		const input = parse(
			z.object({
				name: z.string().trim().min(2).max(80),
				email: z.string().trim().email(),
				permissions: permList,
				employeeId: z.string().uuid().nullish(),
			}),
			body,
		);
		if (input.employeeId && !(await this.prisma.employee.count({ where: { id: input.employeeId, tenantId: a.tenantId } }))) {
			throw new BadRequestException('Employee not found');
		}
		const temporaryPassword = randomPassword(14);
		try {
			const user = await this.prisma.$transaction(async (tx) => {
				const u = await tx.user.create({
					data: {
						tenantId: a.tenantId,
						name: input.name,
						email: input.email.toLowerCase(),
						role: 'ADMIN',
						passwordHash: await bcrypt.hash(temporaryPassword, 12),
						employeeId: input.employeeId ?? null,
						permissions: { create: input.permissions.map((permission) => ({ permission, grantedBy: a.user.id })) },
					},
				});
				await this.audit.admin(a, ctx, { action: 'admin.create', entity: 'User', entityId: u.id, after: { name: u.name, email: u.email, permissions: input.permissions } }, tx);
				return u;
			});
			const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: a.tenantId } });
			await this.notifications.enqueue(a.tenantId, 'EMAIL', 'ADMIN_INVITE', user.email, {
				name: user.name,
				inviter: a.user.name,
				company: tenant.name,
				email: user.email,
				login_link: `${config().APP_PUBLIC_URL}/login?workspace=${tenant.slug}`,
			});
			return { id: user.id, temporaryPassword };
		} catch (e) {
			if ((e as { code?: string }).code === 'P2002') throw new ConflictException('A user with this email already exists, or that employee is already linked');
			throw e;
		}
	}

	@SuperAdminOnly()
	@Put(':id/permissions')
	async setPermissions(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
		const { permissions } = parse(z.object({ permissions: permList }), body);
		const user = await this.prisma.user.findFirst({ where: { id, tenantId: a.tenantId, role: 'ADMIN' }, include: { permissions: true } });
		if (!user) throw new NotFoundException('Admin not found');
		const before = user.permissions.map((p) => p.permission).sort();
		await this.prisma.$transaction(async (tx) => {
			await tx.userPermission.deleteMany({ where: { userId: id } });
			await tx.userPermission.createMany({ data: permissions.map((permission) => ({ userId: id, permission, grantedBy: a.user.id })) });
			await this.audit.admin(a, ctx, { action: 'admin.permissions.set', entity: 'User', entityId: id, before, after: [...permissions].sort() }, tx);
		});
		return { ok: true };
	}

	@SuperAdminOnly()
	@Patch(':id')
	async update(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
		const input = parse(z.object({ isActive: z.boolean().optional(), name: z.string().trim().min(2).max(80).optional() }), body);
		const user = await this.prisma.user.findFirst({ where: { id, tenantId: a.tenantId, role: 'ADMIN' } });
		if (!user) throw new NotFoundException('Admin not found');
		const updated = await this.prisma.$transaction(async (tx) => {
			const u = await tx.user.update({
				where: { id },
				data: { ...input, ...(input.isActive === false ? { tokenVersion: { increment: 1 } } : {}) },
			});
			await this.audit.admin(a, ctx, {
				action: input.isActive === false ? 'admin.revoke' : input.isActive === true ? 'admin.restore' : 'admin.update',
				entity: 'User',
				entityId: id,
				before: { isActive: user.isActive, name: user.name },
				after: { isActive: u.isActive, name: u.name },
			}, tx);
			return u;
		});
		return { id: updated.id, isActive: updated.isActive };
	}

	@SuperAdminOnly()
	@Post(':id/reset-password')
	async resetPassword(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
		const user = await this.prisma.user.findFirst({ where: { id, tenantId: a.tenantId, role: 'ADMIN' } });
		if (!user) throw new NotFoundException('Admin not found');
		const temporaryPassword = randomPassword(14);
		await this.prisma.user.update({ where: { id }, data: { passwordHash: await bcrypt.hash(temporaryPassword, 12), tokenVersion: { increment: 1 } } });
		await this.audit.admin(a, ctx, { action: 'admin.password.reset', entity: 'User', entityId: id });
		return { temporaryPassword };
	}
}
