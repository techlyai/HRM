import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../common/audit.service';
import { Admin, AdminSession, ReqCtx, RequestContext, SuperAdminOnly } from '../common/auth';
import { parse } from '../common/validation';
import { config } from '../config';
import { NotConfiguredError, WhatsAppApiError, WhatsAppDriver } from '../notifications/drivers';
import { NotificationsService } from '../notifications/notifications.service';
import { DEFAULT_TEMPLATES, render, SAMPLE_VARS, toMetaTemplate } from '../notifications/templates';
import { MSG91_DEFAULT_URL, WhatsAppConfigService } from '../notifications/whatsapp-config.service';
import { PrismaService } from '../prisma/prisma.service';

const isLocal = (url: string) => /\/\/(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.)/.test(url) || url.startsWith('http://');

/** Connect WhatsApp (Meta Cloud API) from the admin UI: save keys, verify, send a test, and see the templates to submit. */
@Controller('admin/integrations')
export class IntegrationsController {
	constructor(
		private readonly prisma: PrismaService,
		private readonly audit: AuditService,
		private readonly cfg: WhatsAppConfigService,
		private readonly wa: WhatsAppDriver,
		private readonly notifications: NotificationsService,
	) {}

	@SuperAdminOnly()
	@Get()
	async overview(@Admin() a: AdminSession) {
		const c = config();
		const w = await this.cfg.resolve(a.tenantId);
		return {
			whatsapp: { configured: w.source !== 'none', enabled: w.enabled, source: w.source, mode: w.source !== 'none' ? 'cloud-api' : c.NODE_ENV === 'production' ? 'not-configured' : 'development-log' },
			email: { configured: !!c.SMTP_HOST, host: c.SMTP_HOST ?? null },
			storage: { driver: c.STORAGE_DRIVER },
			webhookUrl: `${w.publicUrl}/api/public/webhooks/whatsapp`,
		};
	}

	@SuperAdminOnly()
	@Get('whatsapp')
	async whatsapp(@Admin() a: AdminSession) {
		const { row, pub, sec } = await this.cfg.stored(a.tenantId);
		const r = await this.cfg.resolve(a.tenantId);
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: a.tenantId } });
		const templates = await Promise.all(
			DEFAULT_TEMPLATES.filter((t) => t.channel === 'WHATSAPP').map(async (d) => {
				const t = await this.notifications.template(a.tenantId, d.key, 'WHATSAPP');
				const meta = toMetaTemplate(t?.body ?? d.body);
				return {
					key: d.key,
					description: d.description,
					active: !!t,
					name: t?.waTemplateName ?? d.waTemplateName ?? null,
					language: r.templateLanguage ?? t?.waLanguage ?? 'en',
					category: 'UTILITY',
					body: meta.text,
					variables: meta.variables.map((v) => (v.name === 'company' ? { ...v, sample: tenant.name } : v)),
					preview: render(t?.body ?? d.body, { ...SAMPLE_VARS, company: tenant.name }),
				};
			}),
		);
		return {
			connected: r.source !== 'none',
			source: r.source,
			provider: r.provider,
			integratedNumber: pub.integratedNumber ?? null,
			msg91Url: pub.msg91Url ?? null,
			msg91DefaultUrl: MSG91_DEFAULT_URL,
			authKeySet: !!sec.authKey,
			authKeyHint: sec.authKey ? `••••${sec.authKey.slice(-4)}` : null,
			enabled: r.enabled,
			mode: config().NODE_ENV === 'production' ? 'production' : 'development',
			phoneNumberId: pub.phoneNumberId ?? (r.source === 'env' ? r.phoneNumberId : null),
			businessAccountId: pub.businessAccountId ?? null,
			apiVersion: pub.apiVersion ?? r.apiVersion,
			templateLanguage: pub.templateLanguage ?? null,
			publicUrl: pub.publicUrl ?? null,
			effectivePublicUrl: r.publicUrl,
			publicUrlReachable: !isLocal(r.publicUrl),
			tokenSet: !!sec.token || r.source === 'env',
			tokenHint: sec.token ? `••••${sec.token.slice(-4)}` : null,
			appSecretSet: !!(sec.appSecret || config().WHATSAPP_APP_SECRET),
			webhookUrl: `${r.publicUrl}/api/public/webhooks/whatsapp`,
			verifyToken: sec.verifyToken ?? config().WHATSAPP_VERIFY_TOKEN ?? null,
			updatedAt: row?.updatedAt ?? null,
			templates,
		};
	}

	@SuperAdminOnly()
	@Put('whatsapp')
	async save(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Body() body: unknown) {
		const input = parse(
			z.object({
				enabled: z.boolean(),
				provider: z.enum(['meta', 'msg91']).default('meta'),
				authKey: z.string().trim().min(10, 'That MSG91 auth key looks too short').max(200).optional().or(z.literal('')),
				integratedNumber: z.preprocess((v) => (typeof v === 'string' ? v.replace(/[\s()-]/g, '') : v), z.string().regex(/^(\+?\d{10,15})?$/, 'Enter the WhatsApp number with country code, e.g. 919876543210')).optional(),
				msg91Url: z.string().trim().url().startsWith('https://', 'Use the https:// address MSG91 gives').optional().or(z.literal('')),
				phoneNumberId: z.string().trim().regex(/^\d{5,30}$/, 'Phone number ID is the long number from WhatsApp → API Setup (digits only)').optional().or(z.literal('')),
				businessAccountId: z.string().trim().regex(/^\d{5,30}$/, 'WhatsApp Business Account ID is digits only').optional().or(z.literal('')),
				apiVersion: z.string().trim().regex(/^v\d{2}\.\d$/, 'API version looks like v21.0').optional().or(z.literal('')),
				templateLanguage: z.string().trim().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, 'Language code looks like en or en_US').optional().or(z.literal('')),
				publicUrl: z.string().trim().url('Enter the full address, e.g. https://hr.yourcompany.com').optional().or(z.literal('')),
				token: z.string().trim().min(20, 'That access token looks too short').max(1000).optional().or(z.literal('')),
				appSecret: z.string().trim().max(200).optional().or(z.literal('')),
			}),
			body,
		);
		await this.cfg.save(a.tenantId, a.user.id, input);
		// Never write secrets to the audit log; only record that they changed.
		const { token, appSecret, authKey, ...visible } = input;
		await this.audit.admin(a, ctx, { action: 'integration.whatsapp.update', entity: 'Integration', entityId: 'whatsapp', after: { ...visible, tokenChanged: !!token, appSecretChanged: !!appSecret, authKeyChanged: !!authKey } });
		return this.whatsapp(a);
	}

	@SuperAdminOnly()
	@Delete('whatsapp')
	async disconnect(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext) {
		await this.cfg.remove(a.tenantId);
		await this.audit.admin(a, ctx, { action: 'integration.whatsapp.disconnect', entity: 'Integration', entityId: 'whatsapp' });
		return { ok: true };
	}

	/** Ask Meta about the phone number and the templates, so setup mistakes show up before real messages fail. */
	@SuperAdminOnly()
	@HttpCode(200)
	@Post('whatsapp/verify')
	async verify(@Admin() a: AdminSession) {
		const r = await this.cfg.resolve(a.tenantId);
		if (r.source === 'none') throw new BadRequestException('Save the keys first.');
		if (r.provider === 'msg91') {
			return { ok: true, provider: 'msg91', note: `MSG91 keys are saved for number ${r.integratedNumber}. MSG91 has no separate connection check: use “Send test” with an approved template to confirm.` };
		}
		try {
			const phone = await this.wa.graph<{ display_phone_number?: string; verified_name?: string; quality_rating?: string; code_verification_status?: string; name_status?: string; messaging_limit_tier?: string }>(
				a.tenantId,
				`${r.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,code_verification_status,name_status,messaging_limit_tier`,
			);
			let templates: { name: string; status: string; language: string }[] | null = null;
			let templatesError: string | null = null;
			if (r.businessAccountId) {
				try {
					const t = await this.wa.graph<{ data: { name: string; status: string; language: string }[] }>(a.tenantId, `${r.businessAccountId}/message_templates?fields=name,status,language&limit=200`);
					templates = t.data;
				} catch (e) {
					templatesError = (e as Error).message;
				}
			}
			return { ok: true, phone, templates, templatesError };
		} catch (e) {
			return { ok: false, error: e instanceof WhatsAppApiError || e instanceof NotConfiguredError ? e.message : `Could not reach Meta: ${(e as Error).message}` };
		}
	}

	/** Send a real test message to one number. "hello_world" exists on every new WhatsApp Business account. */
	@SuperAdminOnly()
	@HttpCode(200)
	@Post('whatsapp/test')
	async test(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Body() body: unknown) {
		const input = parse(
			z.object({
				to: z.preprocess((v) => (typeof v === 'string' ? v.replace(/[\s()-]/g, '') : v), z.string().regex(/^\+?\d{10,15}$/, 'Enter the number with country code, e.g. +919876543210')),
				template: z.string().regex(/^(hello_world|[A-Z_]+)$/),
			}),
			body,
		);
		const r = await this.cfg.resolve(a.tenantId);
		if (r.source === 'none') throw new BadRequestException('Save the keys first.');
		if (input.template === 'hello_world' && r.provider === 'msg91') throw new BadRequestException('hello_world is a Meta sample. With MSG91, choose one of your approved templates.');
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: a.tenantId } });
		let wa: { name: string; language: string; params: string[] };
		if (input.template === 'hello_world') {
			wa = { name: 'hello_world', language: 'en_US', params: [] };
		} else {
			const t = await this.notifications.template(a.tenantId, input.template, 'WHATSAPP');
			if (!t?.waTemplateName) throw new BadRequestException('That message has no WhatsApp template name.');
			const meta = toMetaTemplate(t.body);
			const vars: Record<string, string> = { ...SAMPLE_VARS, company: tenant.name, link: `${r.publicUrl}/${tenant.slug}/portal` };
			wa = { name: t.waTemplateName, language: r.templateLanguage ?? t.waLanguage ?? 'en', params: meta.variables.map((v) => vars[v.name] ?? '-') };
		}
		try {
			const id = await this.wa.sendRaw(a.tenantId, input.to, wa);
			await this.audit.admin(a, ctx, { action: 'integration.whatsapp.test', entity: 'Integration', entityId: 'whatsapp', after: { to: input.to, template: wa.name } });
			return { ok: true, messageId: id, template: wa.name };
		} catch (e) {
			return { ok: false, error: (e as Error).message };
		}
	}
}
