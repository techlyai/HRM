import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Admin, AdminAccess, AdminSession, ReqCtx, RequestContext } from '../common/auth';
import { dateOnly, localDate } from '../common/time';
import { parse, zDate, zTime } from '../common/validation';
import { PrismaService } from '../prisma/prisma.service';
import { ReportsService } from '../reports/reports.service';
import { AttendanceService } from './attendance.service';

@Controller('admin/attendance')
export class AttendanceAdminController {
	constructor(
		private readonly prisma: PrismaService,
		private readonly attendance: AttendanceService,
		private readonly reports: ReportsService,
	) {}

	/** Live register for one date. */
	@AdminAccess('attendance.view')
	@Get('register')
	async register(@Admin() a: AdminSession, @Query() q: Record<string, string>) {
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: a.tenantId } });
		const date = q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date) ? q.date : localDate(new Date(), tenant.timezone);
		const rows = await this.reports.register(a.tenantId, date, date, { departmentId: q.departmentId, officeLocationId: q.officeLocationId });
		return { date, timezone: tenant.timezone, rows };
	}

	/** Full punch ledger including rejected attempts, with confidence and risk flags. */
	@AdminAccess('attendance.view')
	@Get('events')
	async events(@Admin() a: AdminSession, @Query() q: Record<string, string>) {
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: a.tenantId } });
		const date = q.date && /^\d{4}-\d{2}-\d{2}$/.test(q.date) ? q.date : localDate(new Date(), tenant.timezone);
		return this.prisma.attendanceEvent.findMany({
			where: {
				tenantId: a.tenantId,
				workDate: dateOnly(date),
				...(q.employeeId ? { employeeId: q.employeeId } : {}),
				...(q.accepted === 'true' ? { accepted: true } : q.accepted === 'false' ? { accepted: false } : {}),
			},
			include: { employee: { select: { employeeCode: true, firstName: true, lastName: true } }, officeLocation: { select: { name: true } } },
			orderBy: { serverTime: 'desc' },
			take: 500,
		});
	}

	@AdminAccess('attendance.correct')
	@Post('corrections')
	correction(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Body() body: unknown) {
		const input = parse(
			z.object({ employeeId: z.string().uuid(), date: zDate, time: zTime, type: z.enum(['IN', 'OUT']), reason: z.string().trim().min(5, 'Give a reason (at least 5 characters)').max(500) }),
			body,
		);
		return this.attendance.addCorrection(a, ctx, input);
	}

	@AdminAccess('attendance.correct')
	@HttpCode(200)
	@Post('events/:id/void')
	void(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
		const { reason } = parse(z.object({ reason: z.string().trim().min(5, 'Give a reason (at least 5 characters)').max(500) }), body);
		return this.attendance.voidEvent(a, ctx, id, reason);
	}
}
