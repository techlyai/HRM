import { Global, Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AdminSession, RequestContext } from './auth';

type Tx = Prisma.TransactionClient | PrismaService;

export interface AuditEntry {
	action: string;
	entity: string;
	entityId?: string | null;
	before?: unknown;
	after?: unknown;
}

const clean = (v: unknown) => (v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue));

/** Append-only audit trail for every sensitive administrative action. */
@Injectable()
export class AuditService {
	constructor(private readonly prisma: PrismaService) {}

	async admin(admin: AdminSession, ctx: RequestContext | null, e: AuditEntry, tx: Tx = this.prisma) {
		await tx.auditLog.create({
			data: {
				tenantId: admin.tenantId,
				actorUserId: admin.user.id,
				actorLabel: `${admin.user.name} <${admin.user.email}>`,
				action: e.action,
				entity: e.entity,
				entityId: e.entityId ?? null,
				before: clean(e.before),
				after: clean(e.after),
				ip: ctx?.ip ?? null,
			},
		});
	}

	async system(tenantId: string, actorLabel: string, e: AuditEntry, ip: string | null = null, tx: Tx = this.prisma) {
		await tx.auditLog.create({
			data: {
				tenantId,
				actorUserId: null,
				actorLabel,
				action: e.action,
				entity: e.entity,
				entityId: e.entityId ?? null,
				before: clean(e.before),
				after: clean(e.after),
				ip,
			},
		});
	}
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditCoreModule {}
