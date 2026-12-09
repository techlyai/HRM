import { Injectable, Logger } from '@nestjs/common';
import { OutboundMessage } from '@prisma/client';
import nodemailer, { Transporter } from 'nodemailer';
import { config } from '../config';
import { placeholders } from './templates';

export interface SendResult {
	provider: string;
	providerMessageId?: string;
}

export interface MessageDriver {
	send(msg: OutboundMessage, waTemplate?: { name: string; language: string; bodyTemplate: string }): Promise<SendResult>;
}

export class NotConfiguredError extends Error {}

/** WhatsApp Business Cloud API. Business-initiated messages use approved templates with positional parameters. */
@Injectable()
export class WhatsAppDriver implements MessageDriver {
	private readonly log = new Logger('WhatsApp');

	get configured() {
		const c = config();
		return !!(c.WHATSAPP_TOKEN && c.WHATSAPP_PHONE_NUMBER_ID);
	}

	async send(msg: OutboundMessage, wa?: { name: string; language: string; bodyTemplate: string }): Promise<SendResult> {
		const c = config();
		if (!this.configured) {
			if (c.NODE_ENV === 'production') {
				throw new NotConfiguredError('WhatsApp Cloud API credentials are not configured');
			}
			// Development only: no credentials, so record the message instead of sending it.
			this.log.warn(`[dev, not sent] to ${msg.recipient}: ${msg.body}`);
			return { provider: 'whatsapp-dev-log', providerMessageId: `dev-${msg.id}` };
		}
		const to = msg.recipient.replace(/[^\d]/g, '');
		const vars = (msg.variables ?? {}) as Record<string, string>;
		const payload = wa
			? {
					messaging_product: 'whatsapp',
					to,
					type: 'template',
					template: {
						name: wa.name,
						language: { code: wa.language },
						components: [
							{
								type: 'body',
								parameters: placeholders(wa.bodyTemplate).map((k) => ({ type: 'text', text: String(vars[k] ?? '-') })),
							},
						],
					},
				}
			: { messaging_product: 'whatsapp', to, type: 'text', text: { body: msg.body, preview_url: true } };
		const res = await fetch(
			`https://graph.facebook.com/${c.WHATSAPP_API_VERSION}/${c.WHATSAPP_PHONE_NUMBER_ID}/messages`,
			{
				method: 'POST',
				headers: { Authorization: `Bearer ${c.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
				body: JSON.stringify(payload),
				signal: AbortSignal.timeout(15000),
			},
		);
		const json = (await res.json().catch(() => ({}))) as {
			messages?: { id: string }[];
			error?: { message?: string; code?: number };
		};
		if (!res.ok || !json.messages?.[0]?.id) {
			throw new Error(`WhatsApp API ${res.status}: ${json.error?.message ?? 'unknown error'} (code ${json.error?.code ?? '-'})`);
		}
		return { provider: 'whatsapp-cloud', providerMessageId: json.messages[0].id };
	}
}

@Injectable()
export class EmailDriver implements MessageDriver {
	private transporter: Transporter | null = null;

	private get transport(): Transporter {
		const c = config();
		if (!c.SMTP_HOST) throw new NotConfiguredError('SMTP is not configured');
		if (!this.transporter) {
			this.transporter = nodemailer.createTransport({
				host: c.SMTP_HOST,
				port: c.SMTP_PORT ?? 587,
				secure: (c.SMTP_PORT ?? 587) === 465,
				auth: c.SMTP_USER ? { user: c.SMTP_USER, pass: c.SMTP_PASS } : undefined,
			});
		}
		return this.transporter;
	}

	async send(msg: OutboundMessage): Promise<SendResult> {
		const info = await this.transport.sendMail({
			from: config().SMTP_FROM,
			to: msg.recipient,
			subject: msg.subject ?? 'Notification',
			text: msg.body,
		});
		return { provider: 'smtp', providerMessageId: `smtp-${info.messageId}` };
	}
}
