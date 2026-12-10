import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Channel, MessageStatus, OutboundMessage, Prisma } from '@prisma/client';
import { createHmac } from 'crypto';
import { safeEqual } from '../common/crypto';
import { config } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import { EmailDriver, MessageDriver, NotConfiguredError, WhatsAppDriver } from './drivers';
import { DEFAULT_TEMPLATES, render } from './templates';
import { WhatsAppConfigService } from './whatsapp-config.service';

type Vars = Record<string, string | number | null | undefined>;

export interface EnqueueOptions {
	employeeId?: string | null;
	dedupeKey?: string;
	scheduledFor?: Date;
}

/** Exponential backoff: 30s, 2m, 8m, 32m ... */
export const backoffMs = (attempt: number) => 30_000 * Math.pow(4, Math.max(0, attempt - 1));

@Injectable()
export class NotificationsService {
	private readonly log = new Logger('Notifications');
	private processing = false;

	constructor(
		private readonly prisma: PrismaService,
		private readonly whatsapp: WhatsAppDriver,
		private readonly email: EmailDriver,
		private readonly waConfig: WhatsAppConfigService,
	) {}

	/** Resolve a template: tenant override first, then the built-in default. */
	async template(tenantId: string, key: string, channel: Channel) {
		const override = await this.prisma.notificationTemplate.findUnique({
			where: { tenantId_key_channel: { tenantId, key, channel } },
		});
		const def = DEFAULT_TEMPLATES.find((t) => t.key === key && t.channel === channel);
		if (override && !override.isActive) return null;
		if (!override && !def) return null;
		return {
			subject: override?.subject ?? def?.subject ?? null,
			body: override?.body ?? def!.body,
			waTemplateName: override?.waTemplateName ?? def?.waTemplateName ?? null,
			waLanguage: override?.waLanguage ?? 'en',
		};
	}

	/**
	 * Queue an outbound message. Returns null when the template is disabled or the dedupe key was already used
	 * (e.g. the shift reminder for this employee and date was already queued).
	 */
	async enqueue(
		tenantId: string,
		channel: Channel,
		templateKey: string,
		recipient: string | null | undefined,
		vars: Vars,
		opts: EnqueueOptions = {},
	): Promise<OutboundMessage | null> {
		if (!recipient) return null;
		const tpl = await this.template(tenantId, templateKey, channel);
		if (!tpl) return null;
		const when = opts.scheduledFor ?? new Date();
		try {
			return await this.prisma.outboundMessage.create({
				data: {
					tenantId,
					channel,
					templateKey,
					recipient,
					employeeId: opts.employeeId ?? null,
					subject: tpl.subject ? render(tpl.subject, vars) : null,
					body: render(tpl.body, vars),
					variables: vars as Prisma.InputJsonValue,
					dedupeKey: opts.dedupeKey ?? null,
					scheduledFor: when,
					nextAttemptAt: when,
				},
			});
		} catch (e) {
			if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null;
			throw e;
		}
	}

	driverFor(channel: Channel): MessageDriver {
		return channel === 'WHATSAPP' ? this.whatsapp : this.email;
	}

	@Interval('outbound-queue', 10_000)
	async tick() {
		if (this.processing || process.env.HRM_DISABLE_WORKER === '1') return;
		this.processing = true;
		try {
			await this.processDue();
		} catch (e) {
			this.log.error(`Queue processing failed: ${e}`);
		} finally {
			this.processing = false;
		}
	}

	/**
	 * Claim due messages with FOR UPDATE SKIP LOCKED (safe with several workers), send them,
	 * and record the outcome. Failures are retried with backoff and end as FAILED with an admin alert.
	 */
	async processDue(limit = 25): Promise<number> {
		// Messages stuck in SENDING (worker crashed mid-send) go back to the queue.
		await this.prisma.$executeRaw`
			UPDATE "OutboundMessage" SET status = 'QUEUED', "updatedAt" = now()
			WHERE status = 'SENDING' AND "updatedAt" < now() - interval '5 minutes'`;
		const claimed = await this.prisma.$queryRaw<{ id: string }[]>`
			UPDATE "OutboundMessage" SET status = 'SENDING', attempts = attempts + 1, "updatedAt" = now()
			WHERE id IN (
				SELECT id FROM "OutboundMessage"
				WHERE status = 'QUEUED' AND "nextAttemptAt" <= now()
				ORDER BY "nextAttemptAt" ASC
				LIMIT ${limit}
				FOR UPDATE SKIP LOCKED
			)
			RETURNING id`;
		for (const { id } of claimed) await this.sendOne(id);
		return claimed.length;
	}

	private async sendOne(id: string) {
		const msg = await this.prisma.outboundMessage.findUniqueOrThrow({ where: { id } });
		try {
			let wa: { name: string; language: string; bodyTemplate: string } | undefined;
			if (msg.channel === 'WHATSAPP') {
				const tpl = await this.template(msg.tenantId, msg.templateKey, 'WHATSAPP');
				if (tpl?.waTemplateName) wa = { name: tpl.waTemplateName, language: tpl.waLanguage ?? 'en', bodyTemplate: tpl.body };
			}
			const result = await this.driverFor(msg.channel).send(msg, wa);
			await this.prisma.outboundMessage.update({
				where: { id },
				data: {
					status: 'SENT',
					sentAt: new Date(),
					provider: result.provider,
					providerMessageId: result.providerMessageId ?? null,
					lastError: null,
				},
			});
		} catch (e) {
			const error = e instanceof Error ? e.message : String(e);
			const permanent = e instanceof NotConfiguredError;
			const exhausted = permanent || msg.attempts >= msg.maxAttempts;
			await this.prisma.outboundMessage.update({
				where: { id },
				data: {
					status: exhausted ? 'FAILED' : 'QUEUED',
					lastError: error.slice(0, 1000),
					nextAttemptAt: new Date(Date.now() + backoffMs(msg.attempts)),
				},
			});
			this.log.warn(`Message ${id} (${msg.channel} ${msg.templateKey}) attempt ${msg.attempts} failed: ${error}`);
			if (exhausted) await this.alertFailure(msg, error);
		}
	}

	/** No silent failures: every permanently failed message raises an in-app alert for Super Admins. */
	private async alertFailure(msg: OutboundMessage, error: string) {
		const supers = await this.prisma.user.findMany({
			where: { tenantId: msg.tenantId, role: 'SUPER_ADMIN', isActive: true },
			select: { id: true },
		});
		if (!supers.length) return;
		await this.prisma.notification.createMany({
			data: supers.map((u) => ({
				tenantId: msg.tenantId,
				userId: u.id,
				title: `${msg.channel === 'WHATSAPP' ? 'WhatsApp' : 'Email'} delivery failed`,
				body: `${msg.templateKey} to ${msg.recipient}: ${error}`.slice(0, 500),
				link: '/admin/notifications',
			})),
		});
	}

	async retry(tenantId: string, id: string) {
		const r = await this.prisma.outboundMessage.updateMany({
			where: { id, tenantId, status: 'FAILED' },
			data: { status: 'QUEUED', nextAttemptAt: new Date(), maxAttempts: { increment: 1 } },
		});
		return r.count === 1;
	}

	// ---------- WhatsApp webhook (delivery receipts) ----------

	async verifySignature(rawBody: Buffer | undefined, signature: string | undefined): Promise<boolean> {
		const { appSecrets } = await this.waConfig.webhookSecrets();
		if (!appSecrets.length) return config().NODE_ENV !== 'production';
		if (!rawBody || !signature?.startsWith('sha256=')) return false;
		return appSecrets.some((secret) => safeEqual('sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex'), signature));
	}

	async applyStatusWebhook(body: unknown): Promise<number> {
		const statusMap: Record<string, MessageStatus> = {
			sent: 'SENT',
			delivered: 'DELIVERED',
			read: 'READ',
			failed: 'FAILED',
		};
		let updated = 0;
		const entries = (body as { entry?: { changes?: { value?: { statuses?: unknown[] } }[] }[] })?.entry ?? [];
		for (const entry of entries)
			for (const change of entry.changes ?? [])
				for (const s of (change.value?.statuses ?? []) as {
					id: string;
					status: string;
					errors?: { title?: string; message?: string }[];
				}[]) {
					const status = statusMap[s.status];
					if (!status || !s.id) continue;
					const err = s.errors?.map((x) => x.message ?? x.title).join('; ');
					const r = await this.prisma.outboundMessage.updateMany({
						where: { providerMessageId: s.id },
						data: {
							status,
							deliveredAt: status === 'DELIVERED' || status === 'READ' ? new Date() : undefined,
							lastError: status === 'FAILED' ? (err ?? 'Delivery failed') : undefined,
						},
					});
					updated += r.count;
					if (status === 'FAILED' && r.count) {
						const msg = await this.prisma.outboundMessage.findUnique({ where: { providerMessageId: s.id } });
						if (msg) await this.alertFailure(msg, err ?? 'Delivery failed');
					}
				}
		return updated;
	}

	// ---------- In-app ----------

	async notifyEmployee(tenantId: string, employeeId: string, title: string, body: string, link?: string) {
		await this.prisma.notification.create({ data: { tenantId, employeeId, title, body, link } });
	}

	async notifyUsers(tenantId: string, userIds: string[], title: string, body: string, link?: string) {
		if (!userIds.length) return;
		await this.prisma.notification.createMany({
			data: [...new Set(userIds)].map((userId) => ({ tenantId, userId, title, body, link })),
		});
	}
}
