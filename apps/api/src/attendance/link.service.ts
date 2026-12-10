import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomToken, safeEqual, sha256 } from '../common/crypto';
import { WhatsAppConfigService } from '../notifications/whatsapp-config.service';
import { PrismaService } from '../prisma/prisma.service';

export type LinkCheck =
	| { ok: true; tokenId: string; employeeId: string }
	| { ok: false; reason: 'invalid' | 'expired' | 'used' | 'locked' | 'wrong_code' };

const MAX_CODE_TRIES = 5;

/**
 * One-time attendance links. The raw token only exists in the WhatsApp message; the database keeps its SHA-256.
 * A link is consumed the first time the matching employee code is entered (replay protection) and expires.
 */
@Injectable()
export class AttendanceLinkService {
	constructor(
		private readonly prisma: PrismaService,
		private readonly waConfig: WhatsAppConfigService,
	) {}

	async create(
		tenant: { id: string; slug: string },
		employeeId: string,
		ttlMinutes: number,
		tx: Prisma.TransactionClient | PrismaService = this.prisma,
	) {
		const token = randomToken(32);
		const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);
		await tx.attendanceToken.create({ data: { tenantId: tenant.id, employeeId, tokenHash: sha256(token), expiresAt } });
		return { token, expiresAt, url: `${await this.waConfig.publicUrl(tenant.id)}/${tenant.slug}/attend?t=${token}` };
	}

	/** Validate the token + employee code and consume the token atomically. */
	async consume(tenantId: string, token: string, employeeCode: string): Promise<LinkCheck> {
		const row = await this.prisma.attendanceToken.findUnique({
			where: { tokenHash: sha256(token) },
			include: { employee: { select: { employeeCode: true, status: true } } },
		});
		if (!row || row.tenantId !== tenantId || row.employee.status === 'INACTIVE') return { ok: false, reason: 'invalid' };
		if (row.usedAt) return { ok: false, reason: 'used' };
		if (row.expiresAt < new Date()) return { ok: false, reason: 'expired' };
		if (row.failedTries >= MAX_CODE_TRIES) return { ok: false, reason: 'locked' };
		if (!safeEqual(row.employee.employeeCode.toUpperCase(), employeeCode.trim().toUpperCase())) {
			await this.prisma.attendanceToken.update({ where: { id: row.id }, data: { failedTries: { increment: 1 } } });
			return { ok: false, reason: 'wrong_code' };
		}
		// Conditional update: two concurrent openings of the same link cannot both succeed.
		const claimed = await this.prisma.attendanceToken.updateMany({
			where: { id: row.id, usedAt: null },
			data: { usedAt: new Date() },
		});
		if (claimed.count !== 1) return { ok: false, reason: 'used' };
		return { ok: true, tokenId: row.id, employeeId: row.employeeId };
	}
}
