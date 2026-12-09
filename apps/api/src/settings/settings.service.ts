import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import type { AdminSession, RequestContext } from '../common/auth';
import { parse } from '../common/validation';
import { PrismaService } from '../prisma/prisma.service';
import { resolveSettings, settingsSchema, TenantSettings } from './settings.schema';

@Injectable()
export class SettingsService {
	constructor(
		private readonly prisma: PrismaService,
		private readonly audit: AuditService,
	) {}

	async get(tenantId: string): Promise<TenantSettings> {
		const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { settings: true } });
		return resolveSettings(t.settings);
	}

	async update(admin: AdminSession, ctx: RequestContext, body: unknown) {
		const next = parse(settingsSchema, body);
		const before = await this.get(admin.tenantId);
		await this.prisma.$transaction(async (tx) => {
			await tx.tenant.update({
				where: { id: admin.tenantId },
				data: { settings: next as unknown as Prisma.InputJsonValue },
			});
			await this.audit.admin(admin, ctx, { action: 'settings.update', entity: 'Tenant', entityId: admin.tenantId, before, after: next }, tx);
		});
		return next;
	}
}
