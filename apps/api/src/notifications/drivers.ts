import { Injectable, Logger } from '@nestjs/common';
import { OutboundMessage } from '@prisma/client';
import nodemailer, { Transporter } from 'nodemailer';
import { config } from '../config';
import { placeholders } from './templates';
import { ResolvedWhatsApp, WhatsAppConfigService } from './whatsapp-config.service';

export interface SendResult {
	provider: string;
	providerMessageId?: string;
}

export interface MessageDriver {
	send(msg: OutboundMessage, waTemplate?: { name: string; language: string; bodyTemplate: string }): Promise<SendResult>;
}

export class NotConfiguredError extends Error {}

export class WhatsAppApiError extends Error {
	constructor(
		message: string,
		readonly status: number,
		readonly code: number | null,
	) {
		super(message);
	}
}

/** Plain-language hints for the Meta error codes admins actually hit while setting up. */
export function explainWhatsAppError(code: number | null, status: number): string | null {
	if (code === 190 || status === 401) return 'The access token is invalid or has expired. Create a permanent System User token in Meta Business settings and save it again.';
	if (code === 100) return 'Meta rejected a value: check the Phone number ID, and that the template name and language match the approved template exactly.';
	if (code === 132001) return 'The message template does not exist in this language, or is not approved yet. Check WhatsApp Manager → Message templates.';
	if (code === 132000) return 'The number of variables in the message does not match the approved template.';
	if (code === 131030) return 'This recipient is not in the allowed test list. While the app is in test mode, add the number under WhatsApp → API Setup → To.';
	if (code === 131026) return 'The recipient cannot receive this message (not a WhatsApp number, or an old app version).';
	if (code === 131047) return 'More than 24 hours since the employee last messaged you: only approved templates can be sent.';
	if (code === 80007 || code === 130429) return 'Meta rate limit reached. Messages will be retried automatically.';
	if (code === 368 || code === 131031) return 'The WhatsApp Business account is restricted or blocked. Check Meta Business Support.';
	return null;
}

/** WhatsApp Business Cloud API. Business-initiated messages use approved templates with positional parameters. */
@Injectable()
export class WhatsAppDriver implements MessageDriver {
	private readonly log = new Logger('WhatsApp');

	constructor(private readonly cfg: WhatsAppConfigService) {}

	/** Call the Graph API with this tenant's credentials. */
	async graph<T>(tenantId: string, path: string, init: { method?: 'GET' | 'POST'; body?: unknown } = {}): Promise<T> {
		const c = await this.cfg.resolve(tenantId);
		if (c.source === 'none') throw new NotConfiguredError('WhatsApp is not connected. Add the keys in Settings → WhatsApp.');
		if (c.provider !== 'meta') throw new NotConfiguredError('This check is only available when connected to Meta directly.');
		const res = await fetch(`https://graph.facebook.com/${c.apiVersion}/${path}`, {
			method: init.method ?? 'GET',
			headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
			body: init.body ? JSON.stringify(init.body) : undefined,
			signal: AbortSignal.timeout(15000),
		});
		const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } };
		if (!res.ok || json.error) {
			const code = json.error?.code ?? null;
			const hint = explainWhatsAppError(code, res.status);
			throw new WhatsAppApiError(`WhatsApp API ${res.status}: ${json.error?.message ?? 'unknown error'} (code ${code ?? '-'})${hint ? `. ${hint}` : ''}`, res.status, code);
		}
		return json;
	}

	/** Send a template (or plain text) message directly; used by the queue and by the admin "send test" button. */
	async sendRaw(tenantId: string, to: string, wa: { name: string; language: string; params: string[] } | { text: string }): Promise<string> {
		const c = await this.cfg.resolve(tenantId);
		if (c.provider === 'msg91') return this.sendMsg91(c, to, wa);
		const payload =
			'name' in wa
				? {
						messaging_product: 'whatsapp',
						to: to.replace(/[^\d]/g, ''),
						type: 'template',
						template: {
							name: wa.name,
							language: { code: wa.language },
							...(wa.params.length ? { components: [{ type: 'body', parameters: wa.params.map((text) => ({ type: 'text', text })) }] } : {}),
						},
					}
				: { messaging_product: 'whatsapp', to: to.replace(/[^\d]/g, ''), type: 'text', text: { body: wa.text, preview_url: true } };
		const json = await this.graph<{ messages?: { id: string }[] }>(tenantId, `${c.phoneNumberId}/messages`, { method: 'POST', body: payload });
		const id = json.messages?.[0]?.id;
		if (!id) throw new Error('WhatsApp API returned no message id');
		return id;
	}

	/**
	 * MSG91 WhatsApp (bulk template API). Body variables are named body_1, body_2 ... in template order.
	 * MSG91 only sends business-initiated messages from approved templates, so plain text is refused here.
	 */
	private async sendMsg91(c: ResolvedWhatsApp, to: string, wa: { name: string; language: string; params: string[] } | { text: string }): Promise<string> {
		if (!c.authKey || !c.integratedNumber) throw new NotConfiguredError('MSG91 is not connected. Add the auth key and WhatsApp number in Settings → WhatsApp.');
		if (!('name' in wa)) throw new NotConfiguredError('MSG91 can only send approved templates. Give this message a WhatsApp template name.');
		const components = Object.fromEntries(wa.params.map((value, i) => [`body_${i + 1}`, { type: 'text', value }]));
		const body = {
			integrated_number: c.integratedNumber,
			content_type: 'template',
			payload: {
				messaging_product: 'whatsapp',
				type: 'template',
				template: {
					name: wa.name,
					language: { code: wa.language, policy: 'deterministic' },
					namespace: null,
					to_and_components: [{ to: [to.replace(/[^\d]/g, '')], components }],
				},
			},
		};
		const res = await fetch(c.msg91Url, {
			method: 'POST',
			headers: { authkey: c.authKey, 'Content-Type': 'application/json', Accept: 'application/json' },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(15000),
		});
		const text = await res.text();
		let json: { status?: string; type?: string; hasError?: boolean; errors?: unknown; message?: unknown; request_id?: string; data?: unknown } = {};
		try {
			json = JSON.parse(text);
		} catch {
			/* non-JSON reply */
		}
		const failed = !res.ok || json.hasError === true || json.status === 'fail' || json.type === 'error';
		if (failed) {
			const detail = json.errors ?? json.message ?? (text.slice(0, 300) || res.statusText);
			const hint =
				res.status === 401 || /auth/i.test(JSON.stringify(detail))
					? ' Check the MSG91 auth key (MSG91 panel → Authkey).'
					: /template/i.test(JSON.stringify(detail))
						? ' Check that the template name and language match the approved template in the MSG91 panel.'
						: '';
			throw new WhatsAppApiError(`MSG91 ${res.status}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}.${hint}`, res.status, null);
		}
		const id = json.request_id ?? (typeof json.data === 'string' ? json.data : null) ?? `msg91-${Date.now()}`;
		return String(id);
	}

	async send(msg: OutboundMessage, wa?: { name: string; language: string; bodyTemplate: string }): Promise<SendResult> {
		const c = await this.cfg.resolve(msg.tenantId);
		if (c.source === 'none' || !c.enabled) {
			if (config().NODE_ENV === 'production') {
				throw new NotConfiguredError(c.source === 'none' ? 'WhatsApp is not connected. Add the credentials in Settings → WhatsApp.' : 'WhatsApp sending is switched off in Settings → WhatsApp.');
			}
			// Development only: no credentials, so record the message instead of sending it.
			this.log.warn(`[dev, not sent] to ${msg.recipient}: ${msg.body}`);
			return { provider: 'whatsapp-dev-log', providerMessageId: `dev-${msg.id}` };
		}
		const vars = (msg.variables ?? {}) as Record<string, string>;
		const id = wa
			? await this.sendRaw(msg.tenantId, msg.recipient, {
					name: wa.name,
					language: c.templateLanguage ?? wa.language,
					params: placeholders(wa.bodyTemplate).map((k) => String(vars[k] ?? '-')),
				})
			: await this.sendRaw(msg.tenantId, msg.recipient, { text: msg.body });
		return { provider: c.provider === 'msg91' ? 'msg91' : 'whatsapp-cloud', providerMessageId: id };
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
