import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../common/audit.service';
import { Admin, AdminAccess, AdminSession, ReqCtx, RequestContext, SuperAdminOnly } from '../common/auth';
import { parse } from '../common/validation';
import { FaceService } from '../face/face.service';
import { DEFAULT_TEMPLATES, TEMPLATE_KEYS } from '../notifications/templates';
import { NotificationsService } from '../notifications/notifications.service';
import { WhatsAppDriver } from '../notifications/drivers';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from './settings.service';
import { config } from '../config';

@Controller('admin')
export class SettingsController {
	constructor(
		private readonly settings: SettingsService,
		private readonly prisma: PrismaService,
		private readonly audit: AuditService,
		private readonly notifications: NotificationsService,
		private readonly whatsapp: WhatsAppDriver,
		private readonly face: FaceService,
	) {}

	@AdminAccess()
	@Get('settings')
	get(@Admin() a: AdminSession) {
		return this.settings.get(a.tenantId);
	}

	@SuperAdminOnly()
	@Put('settings')
	update(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Body() body: unknown) {
		return this.settings.update(a, ctx, body);
	}

	@SuperAdminOnly()
	@Get('integrations')
	integrations() {
		const c = config();
		return {
			whatsapp: { configured: this.whatsapp.configured, mode: this.whatsapp.configured ? 'cloud-api' : c.NODE_ENV === 'production' ? 'not-configured' : 'development-log' },
			email: { configured: !!c.SMTP_HOST, host: c.SMTP_HOST ?? null },
			storage: { driver: c.STORAGE_DRIVER },
			webhookUrl: `${c.APP_PUBLIC_URL}/api/public/webhooks/whatsapp`,
		};
	}

	// ----- Templates -----
	@SuperAdminOnly()
	@Get('templates')
	async templates(@Admin() a: AdminSession) {
		const overrides = await this.prisma.notificationTemplate.findMany({ where: { tenantId: a.tenantId } });
		return DEFAULT_TEMPLATES.map((d) => {
			const o = overrides.find((x) => x.key === d.key && x.channel === d.channel);
			return {
				key: d.key,
				channel: d.channel,
				description: d.description,
				subject: o?.subject ?? d.subject ?? null,
				body: o?.body ?? d.body,
				waTemplateName: o?.waTemplateName ?? d.waTemplateName ?? null,
				waLanguage: o?.waLanguage ?? 'en',
				isActive: o?.isActive ?? true,
				customised: !!o,
				defaultBody: d.body,
			};
		});
	}

	@SuperAdminOnly()
	@Put('templates')
	async saveTemplate(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Body() body: unknown) {
		const input = parse(
			z.object({
				key: z.enum(TEMPLATE_KEYS as [string, ...string[]]),
				channel: z.enum(['WHATSAPP', 'EMAIL']),
				subject: z.string().max(200).nullish(),
				body: z.string().min(1).max(2000),
				waTemplateName: z.string().regex(/^[a-z0-9_]{1,512}$/).nullish(),
				waLanguage: z.string().max(10).nullish(),
				isActive: z.boolean(),
			}),
			body,
		);
		if (!DEFAULT_TEMPLATES.some((d) => d.key === input.key && d.channel === input.channel)) throw new NotFoundException('Unknown template');
		const row = await this.prisma.notificationTemplate.upsert({
			where: { tenantId_key_channel: { tenantId: a.tenantId, key: input.key, channel: input.channel } },
			create: { ...input, tenantId: a.tenantId },
			update: input,
		});
		await this.audit.admin(a, ctx, { action: 'template.update', entity: 'NotificationTemplate', entityId: row.id, after: input });
		return row;
	}

	@SuperAdminOnly()
	@Delete('templates/:key/:channel')
	async resetTemplate(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('key') key: string, @Param('channel') channel: string) {
		await this.prisma.notificationTemplate.deleteMany({ where: { tenantId: a.tenantId, key, channel: channel as 'WHATSAPP' | 'EMAIL' } });
		await this.audit.admin(a, ctx, { action: 'template.reset', entity: 'NotificationTemplate', entityId: `${key}:${channel}` });
		return { ok: true };
	}

	// ----- Delivery log -----
	@AdminAccess('notifications.view')
	@Get('messages')
	messages(@Admin() a: AdminSession, @Query() q: Record<string, string>) {
		return this.prisma.outboundMessage.findMany({
			where: {
				tenantId: a.tenantId,
				...(q.status ? { status: q.status as 'FAILED' } : {}),
				...(q.channel ? { channel: q.channel as 'WHATSAPP' } : {}),
			},
			orderBy: { createdAt: 'desc' },
			take: 300,
			select: {
				id: true, channel: true, templateKey: true, recipient: true, subject: true, body: true, status: true, attempts: true,
				maxAttempts: true, lastError: true, provider: true, providerMessageId: true, scheduledFor: true, nextAttemptAt: true,
				sentAt: true, deliveredAt: true, createdAt: true,
			},
		});
	}

	@AdminAccess('notifications.view')
	@HttpCode(200)
	@Post('messages/:id/retry')
	async retry(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
		const ok = await this.notifications.retry(a.tenantId, id);
		if (!ok) throw new NotFoundException('Failed message not found');
		await this.audit.admin(a, ctx, { action: 'message.retry', entity: 'OutboundMessage', entityId: id });
		return { ok };
	}

	// ----- In-app notifications for admins -----
	@AdminAccess()
	@Get('notifications')
	inbox(@Admin() a: AdminSession) {
		return this.prisma.notification.findMany({ where: { tenantId: a.tenantId, userId: a.user.id }, orderBy: { createdAt: 'desc' }, take: 100 });
	}

	@AdminAccess()
	@HttpCode(200)
	@Post('notifications/read')
	async readAll(@Admin() a: AdminSession) {
		await this.prisma.notification.updateMany({ where: { tenantId: a.tenantId, userId: a.user.id, readAt: null }, data: { readAt: new Date() } });
		return { ok: true };
	}

	// ----- Audit log -----
	@SuperAdminOnly()
	@Get('audit')
	auditLog(@Admin() a: AdminSession, @Query() q: Record<string, string>) {
		return this.prisma.auditLog.findMany({
			where: {
				tenantId: a.tenantId,
				...(q.entity ? { entity: q.entity } : {}),
				...(q.action ? { action: { contains: q.action } } : {}),
			},
			orderBy: { createdAt: 'desc' },
			take: Math.min(500, Number(q.limit) || 200),
		});
	}

	// ----- Face administration -----
	@AdminAccess('face.manage')
	@Get('face/logs')
	faceLogs(@Admin() a: AdminSession, @Query('employeeId') employeeId?: string) {
		return this.face.logs(a.tenantId, employeeId);
	}

	@AdminAccess('face.manage')
	@HttpCode(200)
	@Post('face/:employeeId/delete')
	faceDelete(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('employeeId', ParseUUIDPipe) id: string) {
		return this.face.adminDelete(a, ctx, id);
	}
}
