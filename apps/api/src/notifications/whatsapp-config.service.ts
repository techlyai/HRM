import { Injectable } from '@nestjs/common';
import { decrypt, encrypt, randomToken } from '../common/crypto';
import { config } from '../config';
import { PrismaService } from '../prisma/prisma.service';

export const WHATSAPP_KIND = 'whatsapp';

/** Non-secret settings, stored in clear. */
export type WhatsAppProvider = 'meta' | 'msg91';
export const MSG91_DEFAULT_URL = 'https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/';

export interface WhatsAppPublicConfig {
	/** meta = WhatsApp Cloud API directly; msg91 = MSG91 (Indian WhatsApp provider). */
	provider?: WhatsAppProvider;
	/** MSG91: the WhatsApp number connected in the MSG91 panel, with country code (e.g. 919876543210). */
	integratedNumber?: string;
	/** MSG91: override of the send endpoint, if MSG91 gives a different one for the account. */
	msg91Url?: string;
	phoneNumberId?: string;
	businessAccountId?: string;
	apiVersion?: string;
	/** Public web address employees open links on, e.g. https://hr.company.com. Overrides APP_PUBLIC_URL. */
	publicUrl?: string;
	/** Language code the approved templates were created in (Meta), e.g. en, en_US. */
	templateLanguage?: string;
}
interface WhatsAppSecrets {
	token?: string;
	/** MSG91 auth key */
	authKey?: string;
	appSecret?: string;
	verifyToken?: string;
}

export interface ResolvedWhatsApp {
	source: 'settings' | 'env' | 'none';
	provider: WhatsAppProvider;
	authKey: string | null;
	integratedNumber: string | null;
	msg91Url: string;
	enabled: boolean;
	token: string | null;
	phoneNumberId: string | null;
	businessAccountId: string | null;
	apiVersion: string;
	appSecret: string | null;
	verifyToken: string | null;
	publicUrl: string;
	templateLanguage: string | null;
}

/**
 * WhatsApp Cloud API credentials. Values saved from the admin UI (encrypted at rest) win over the .env fallback,
 * so a company can connect WhatsApp without editing server files or restarting.
 */
@Injectable()
export class WhatsAppConfigService {
	private cache = new Map<string, { at: number; value: ResolvedWhatsApp }>();

	constructor(private readonly prisma: PrismaService) {}

	invalidate(tenantId?: string) {
		if (tenantId) this.cache.delete(tenantId);
		else this.cache.clear();
	}

	async resolve(tenantId: string): Promise<ResolvedWhatsApp> {
		const hit = this.cache.get(tenantId);
		if (hit && Date.now() - hit.at < 30_000) return hit.value;
		const row = await this.prisma.integration.findUnique({ where: { tenantId_kind: { tenantId, kind: WHATSAPP_KIND } } });
		const c = config();
		const pub = (row?.config ?? {}) as WhatsAppPublicConfig;
		const sec = row?.secretsEncrypted ? (JSON.parse(decrypt(row.secretsEncrypted)) as WhatsAppSecrets) : {};
		const provider: WhatsAppProvider = pub.provider ?? (c.WHATSAPP_TOKEN && c.WHATSAPP_PHONE_NUMBER_ID ? 'meta' : 'msg91');
		const fromSettings = provider === 'msg91' ? !!(row && sec.authKey && pub.integratedNumber) : !!(row && sec.token && pub.phoneNumberId);
		const fromEnv = provider === 'meta' && !!(c.WHATSAPP_TOKEN && c.WHATSAPP_PHONE_NUMBER_ID);
		const value: ResolvedWhatsApp = {
			source: fromSettings ? 'settings' : fromEnv ? 'env' : 'none',
			provider,
			authKey: sec.authKey ?? null,
			integratedNumber: pub.integratedNumber ?? null,
			msg91Url: pub.msg91Url || MSG91_DEFAULT_URL,
			enabled: row ? row.enabled : true,
			token: fromSettings ? sec.token! : (c.WHATSAPP_TOKEN ?? null),
			phoneNumberId: fromSettings ? pub.phoneNumberId! : (c.WHATSAPP_PHONE_NUMBER_ID ?? null),
			businessAccountId: pub.businessAccountId ?? null,
			apiVersion: pub.apiVersion || c.WHATSAPP_API_VERSION,
			appSecret: sec.appSecret ?? c.WHATSAPP_APP_SECRET ?? null,
			verifyToken: sec.verifyToken ?? c.WHATSAPP_VERIFY_TOKEN ?? null,
			publicUrl: (pub.publicUrl || c.APP_PUBLIC_URL).replace(/\/+$/, ''),
			templateLanguage: pub.templateLanguage ?? null,
		};
		this.cache.set(tenantId, { at: Date.now(), value });
		return value;
	}

	/** True when messages for this tenant can actually be sent. */
	async ready(tenantId: string) {
		const r = await this.resolve(tenantId);
		return r.source !== 'none' && r.enabled;
	}

	/** Raw stored values (for the settings form). */
	async stored(tenantId: string) {
		const row = await this.prisma.integration.findUnique({ where: { tenantId_kind: { tenantId, kind: WHATSAPP_KIND } } });
		const pub = (row?.config ?? {}) as WhatsAppPublicConfig;
		const sec = row?.secretsEncrypted ? (JSON.parse(decrypt(row.secretsEncrypted)) as WhatsAppSecrets) : {};
		return { row, pub, sec };
	}

	async save(
		tenantId: string,
		userId: string,
		input: WhatsAppPublicConfig & { enabled: boolean; token?: string | null; appSecret?: string | null; authKey?: string | null },
	) {
		const { pub: oldPub, sec: oldSec } = await this.stored(tenantId);
		// Blank secret fields keep the saved value, so the form never has to show secrets back.
		const sec: WhatsAppSecrets = {
			token: input.token?.trim() || oldSec.token,
			authKey: input.authKey?.trim() || oldSec.authKey,
			appSecret: input.appSecret?.trim() || oldSec.appSecret,
			verifyToken: oldSec.verifyToken || randomToken(18),
		};
		const pub: WhatsAppPublicConfig = {
			...oldPub,
			provider: input.provider ?? oldPub.provider ?? 'meta',
			integratedNumber: input.integratedNumber?.replace(/[^\d]/g, '') || undefined,
			msg91Url: input.msg91Url?.trim() || undefined,
			phoneNumberId: input.phoneNumberId?.trim() || undefined,
			businessAccountId: input.businessAccountId?.trim() || undefined,
			apiVersion: input.apiVersion?.trim() || undefined,
			publicUrl: input.publicUrl?.trim().replace(/\/+$/, '') || undefined,
			templateLanguage: input.templateLanguage?.trim() || undefined,
		};
		const data = { enabled: input.enabled, config: pub as object, secretsEncrypted: encrypt(JSON.stringify(sec)), updatedById: userId };
		await this.prisma.integration.upsert({
			where: { tenantId_kind: { tenantId, kind: WHATSAPP_KIND } },
			create: { tenantId, kind: WHATSAPP_KIND, ...data },
			update: data,
		});
		this.invalidate(tenantId);
	}

	async remove(tenantId: string) {
		await this.prisma.integration.deleteMany({ where: { tenantId, kind: WHATSAPP_KIND } });
		this.invalidate(tenantId);
	}

	/** Every app secret / verify token that may sign or verify an incoming webhook (one company per install). */
	async webhookSecrets(): Promise<{ appSecrets: string[]; verifyTokens: string[] }> {
		const rows = await this.prisma.integration.findMany({ where: { kind: WHATSAPP_KIND, secretsEncrypted: { not: null } } });
		const c = config();
		const appSecrets = new Set<string>();
		const verifyTokens = new Set<string>();
		for (const r of rows) {
			const s = JSON.parse(decrypt(r.secretsEncrypted!)) as WhatsAppSecrets;
			if (s.appSecret) appSecrets.add(s.appSecret);
			if (s.verifyToken) verifyTokens.add(s.verifyToken);
		}
		if (c.WHATSAPP_APP_SECRET) appSecrets.add(c.WHATSAPP_APP_SECRET);
		if (c.WHATSAPP_VERIFY_TOKEN) verifyTokens.add(c.WHATSAPP_VERIFY_TOKEN);
		return { appSecrets: [...appSecrets], verifyTokens: [...verifyTokens] };
	}

	/** Base URL for links sent to employees. */
	async publicUrl(tenantId: string) {
		return (await this.resolve(tenantId)).publicUrl;
	}
}
