import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Admin, AdminAccess, AdminSession, ReqCtx, RequestContext } from '../common/auth';
import { dateOnly, eachDate, localDate } from '../common/time';

const MAX_DAYS = 93;

interface EmployeeSummary {
	employeeId: string;
	employeeCode: string;
	name: string;
	department: string;
	location: string;
	workdays: number;
	present: number;
	incomplete: number;
	absent: number;
	late: number;
	leave: number;
	holidays: number;
	workedMinutes: number;
}
import { parse, zDate, zTime } from '../common/validation';
import { PrismaService } from '../prisma/prisma.service';
import { ReportsService } from '../reports/reports.service';
import { StorageService } from '../storage/storage.service';
import { AttendanceService } from './attendance.service';

@Controller('admin/attendance')
export class AttendanceAdminController {
	constructor(
		private readonly prisma: PrismaService,
		private readonly attendance: AttendanceService,
		private readonly reports: ReportsService,
		private readonly storage: StorageService,
	) {}

	/** Resolve ?from=&to= (or legacy ?date=) to a validated inclusive range in the company timezone. */
	private async range(tenantId: string, q: Record<string, string>) {
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
		const iso = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
		const today = localDate(new Date(), tenant.timezone);
		const from = iso(q.from) ?? iso(q.date) ?? today;
		const to = iso(q.to) ?? iso(q.date) ?? from;
		if (to < from) throw new BadRequestException('"To" date is before "From" date');
		if (eachDate(from, to).length > MAX_DAYS) throw new BadRequestException(`Choose a range of at most ${MAX_DAYS} days`);
		return { tenant, from, to };
	}

	/**
	 * Attendance register for a date or a range. Returns one row per employee per day, plus a
	 * per-employee summary (present/absent/late/leave days, hours) for ranges.
	 */
	@AdminAccess('attendance.view')
	@Get('register')
	async register(@Admin() a: AdminSession, @Query() q: Record<string, string>) {
		const { tenant, from, to } = await this.range(a.tenantId, q);
		const rows = await this.reports.register(a.tenantId, from, to, { departmentId: q.departmentId, officeLocationId: q.officeLocationId });
		const byEmp = new Map<string, EmployeeSummary>();
		for (const r of rows) {
			const s =
				byEmp.get(r.employeeId) ??
				{ employeeId: r.employeeId, employeeCode: r.employeeCode, name: r.name, department: r.department, location: r.location, workdays: 0, present: 0, incomplete: 0, absent: 0, late: 0, leave: 0, holidays: 0, workedMinutes: 0 };
			if (['PRESENT', 'INCOMPLETE', 'ABSENT'].includes(r.status)) s.workdays++;
			if (r.status === 'PRESENT') s.present++;
			if (r.status === 'INCOMPLETE') s.incomplete++;
			if (r.status === 'ABSENT') s.absent++;
			if (r.status === 'ON_LEAVE') s.leave++;
			if (r.status === 'HOLIDAY') s.holidays++;
			if (r.isLate) s.late++;
			s.workedMinutes += r.workedMinutes;
			byEmp.set(r.employeeId, s);
		}
		return { date: from, from, to, timezone: tenant.timezone, rows, summary: [...byEmp.values()] };
	}

	/** Full punch ledger including rejected attempts, with confidence and risk flags. */
	@AdminAccess('attendance.view')
	@Get('events')
	async events(@Admin() a: AdminSession, @Query() q: Record<string, string>) {
		const { from, to } = await this.range(a.tenantId, q);
		return this.prisma.attendanceEvent.findMany({
			where: {
				tenantId: a.tenantId,
				workDate: { gte: dateOnly(from), lte: dateOnly(to) },
				...(q.employeeId ? { employeeId: q.employeeId } : {}),
				...(q.accepted === 'true' ? { accepted: true } : q.accepted === 'false' ? { accepted: false } : {}),
			},
			include: { employee: { select: { employeeCode: true, firstName: true, lastName: true } }, officeLocation: { select: { name: true } } },
			orderBy: { serverTime: 'desc' },
			take: 1000,
		});
	}

	/** The selfie taken with a punch, served inline to admins only. */
	@AdminAccess('attendance.view')
	@Get('events/:id/photo')
	async photo(@Admin() a: AdminSession, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
		const ev = await this.prisma.attendanceEvent.findFirst({ where: { id, tenantId: a.tenantId }, select: { photoKey: true } });
		if (!ev?.photoKey) throw new NotFoundException('No photo for this punch');
		const buf = await this.storage.read(ev.photoKey);
		res.setHeader('Content-Type', 'image/jpeg');
		res.setHeader('Content-Disposition', 'inline');
		res.setHeader('X-Content-Type-Options', 'nosniff');
		res.setHeader('Cache-Control', 'private, max-age=300');
		res.send(buf);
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
