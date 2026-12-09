import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../common/auth';
import { safeEqual } from '../common/crypto';
import { config } from '../config';
import { NotificationsService } from './notifications.service';

/** WhatsApp Cloud API webhook: subscription handshake + signed delivery status callbacks. */
@Controller('public/webhooks/whatsapp')
export class WhatsAppWebhookController {
	constructor(private readonly notifications: NotificationsService) {}

	@Public()
	@Get()
	verify(@Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string) {
		const expected = config().WHATSAPP_VERIFY_TOKEN;
		if (mode === 'subscribe' && expected && token && safeEqual(token, expected)) return challenge;
		throw new ForbiddenException();
	}

	@Public()
	@HttpCode(200)
	@Post()
	async receive(@Req() req: Request & { rawBody?: Buffer }, @Body() body: unknown) {
		if (!this.notifications.verifySignature(req.rawBody, req.headers['x-hub-signature-256'] as string | undefined)) {
			throw new ForbiddenException('Invalid signature');
		}
		const updated = await this.notifications.applyStatusWebhook(body);
		return { ok: true, updated };
	}
}
