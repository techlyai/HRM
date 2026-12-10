import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../common/auth';
import { safeEqual } from '../common/crypto';
import { NotificationsService } from './notifications.service';
import { WhatsAppConfigService } from './whatsapp-config.service';

/** WhatsApp Cloud API webhook: subscription handshake + signed delivery status callbacks. */
@Controller('public/webhooks/whatsapp')
export class WhatsAppWebhookController {
	constructor(
		private readonly notifications: NotificationsService,
		private readonly waConfig: WhatsAppConfigService,
	) {}

	@Public()
	@Get()
	async verify(@Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string) {
		const { verifyTokens } = await this.waConfig.webhookSecrets();
		if (mode === 'subscribe' && token && verifyTokens.some((t) => safeEqual(token, t))) return challenge;
		throw new ForbiddenException();
	}

	@Public()
	@HttpCode(200)
	@Post()
	async receive(@Req() req: Request & { rawBody?: Buffer }, @Body() body: unknown) {
		if (!(await this.notifications.verifySignature(req.rawBody, req.headers['x-hub-signature-256'] as string | undefined))) {
			throw new ForbiddenException('Invalid signature');
		}
		const updated = await this.notifications.applyStatusWebhook(body);
		return { ok: true, updated };
	}
}
