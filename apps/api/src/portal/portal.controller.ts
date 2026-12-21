import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { RequestType } from '@prisma/client';
import { DateTime } from 'luxon';
import { z } from 'zod';
import { AttendanceService } from '../attendance/attendance.service';
import { Emp, EmployeeAccess, EmployeeSession, ReqCtx, RequestContext } from '../common/auth';
import { dateOnly, isoOf, localDate } from '../common/time';
import { parse } from '../common/validation';
import { FaceService } from '../face/face.service';
import { PrismaService } from '../prisma/prisma.service';
import { ReportsService } from '../reports/reports.service';
import { RequestsService } from '../requests/requests.service';
import { StorageService } from '../storage/storage.service';
import { resolveSettings, TenantSettings } from '../settings/settings.schema';

const punchSchema = z.object({
	type: z.enum(['IN', 'OUT']),
	latitude: z.number(),
	longitude: z.number(),
	accuracy: z.number().min(0).max(100000),
	positionTimestamp: z.number().nullish(),
	deviceId: z.string().max(100).nullish(),
	nonce: z.string().uuid(),
	faceTicket: z.string().max(100).nullish(),
	// JPEG data URL from the front camera (about 30-150 KB)
	photo: z.string().max(800_000).nullish(),
});

type ModuleName = keyof TenantSettings['modules'];
const REQUEST_TYPES: Record<string, RequestType> = { leave: 'LEAVE', permission: 'PERMISSION', 'missed-punch': 'MISSED_PUNCH', 'week-off': 'WEEK_OFF' };

/** Employee self-service API. Module visibility is enforced here, not just hidden in the UI. */
@Controller('portal')
export class PortalController {
	constructor(
		private readonly prisma: PrismaService,
		private readonly attendance: AttendanceService,
		private readonly reports: ReportsService,
		private readonly requests: RequestsService,
		private readonly face: FaceService,
		private readonly storage: StorageService,
	) {}

	private async requireModule(s: EmployeeSession, m: ModuleName) {
		const t = await this.prisma.tenant.findUniqueOrThrow({ where: { id: s.tenantId } });
		const settings = resolveSettings(t.settings);
		if (!settings.modules[m].enabled) throw new ForbiddenException('This module is turned off by your administrator');
		return { tenant: t, settings };
	}

	@EmployeeAccess()
	@Get('attendance/today')
	today(@Emp() s: EmployeeSession) {
		return this.attendance.todayState(s.employee);
	}

	@EmployeeAccess()
	@HttpCode(200)
	@Post('attendance/punch')
	async punch(@Emp() s: EmployeeSession, @ReqCtx() ctx: RequestContext, @Body() body: unknown) {
		const input = parse(punchSchema, body);
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: s.tenantId } });
		let photoKey: string | null = null;
		if (input.photo) {
			const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(input.photo);
			if (!m) throw new BadRequestException('The photo could not be read. Please take it again.');
			photoKey = await this.storage.putPunchPhoto(s.tenantId, Buffer.from(m[1], 'base64'));
		} else if (resolveSettings(tenant.settings).attendance.selfieRequired) {
			throw new BadRequestException('Take a photo to mark attendance.');
		}
		const faceVerified = this.face.consumeTicket(s.employee.id, input.faceTicket);
		return this.attendance.punch(s.employee, { ...input, photoKey }, ctx, { faceVerified });
	}

	@EmployeeAccess()
	@Get('attendance/history')
	async history(@Emp() s: EmployeeSession, @Query() q: Record<string, string>) {
		const { tenant } = await this.requireModule(s, 'attendanceHistory');
		const to = q.to ?? localDate(new Date(), tenant.timezone);
		const from = q.from ?? DateTime.fromISO(to).minus({ days: 30 }).toISODate()!;
		const [days, events] = await Promise.all([
			this.reports.register(s.tenantId, from, to, { employeeId: s.employee.id }),
			this.prisma.attendanceEvent.findMany({
				where: { employeeId: s.employee.id, workDate: { gte: dateOnly(from), lte: dateOnly(to) } },
				select: { id: true, type: true, source: true, serverTime: true, effectiveTime: true, workDate: true, accepted: true, rejectReason: true, distanceMeters: true, confidence: true, voidsEventId: true },
				orderBy: { serverTime: 'desc' },
				take: 300,
			}),
		]);
		return { from, to, timezone: tenant.timezone, days: days.reverse(), events: events.map((e) => ({ ...e, workDate: isoOf(e.workDate) })) };
	}

	@EmployeeAccess()
	@Get('attendance/monthly')
	async monthly(@Emp() s: EmployeeSession, @Query('month') month?: string) {
		const { tenant } = await this.requireModule(s, 'monthlyAttendance');
		const m = month && /^\d{4}-\d{2}$/.test(month) ? month : localDate(new Date(), tenant.timezone).slice(0, 7);
		const start = DateTime.fromISO(`${m}-01`);
		const days = await this.reports.register(s.tenantId, start.toISODate()!, start.endOf('month').toISODate()!, { employeeId: s.employee.id });
		const sum = (st: string) => days.filter((d) => d.status === st).length;
		return {
			month: m,
			timezone: tenant.timezone,
			days,
			summary: {
				present: sum('PRESENT'),
				incomplete: sum('INCOMPLETE'),
				absent: sum('ABSENT'),
				leave: sum('ON_LEAVE'),
				holidays: sum('HOLIDAY'),
				weeklyOff: sum('WEEKLY_OFF'),
				late: days.filter((d) => d.isLate).length,
				workedMinutes: days.reduce((a, d) => a + d.workedMinutes, 0),
			},
		};
	}

	@EmployeeAccess()
	@Get('holidays')
	async holidays(@Emp() s: EmployeeSession, @Query('year') year?: string) {
		await this.requireModule(s, 'holidayCalendar');
		const y = Number(year) || new Date().getUTCFullYear();
		const rows = await this.prisma.holiday.findMany({
			where: { tenantId: s.tenantId, date: { gte: dateOnly(`${y}-01-01`), lte: dateOnly(`${y}-12-31`) } },
			orderBy: { date: 'asc' },
		});
		return rows.map((h) => ({ id: h.id, name: h.name, date: isoOf(h.date), optional: h.optional }));
	}

	@EmployeeAccess()
	@Get('notifications')
	async notifications(@Emp() s: EmployeeSession) {
		await this.requireModule(s, 'notifications');
		return this.prisma.notification.findMany({ where: { employeeId: s.employee.id }, orderBy: { createdAt: 'desc' }, take: 100 });
	}

	@EmployeeAccess()
	@HttpCode(200)
	@Post('notifications/read')
	async readAll(@Emp() s: EmployeeSession) {
		await this.prisma.notification.updateMany({ where: { employeeId: s.employee.id, readAt: null }, data: { readAt: new Date() } });
		return { ok: true };
	}

	// ----- Requests -----
	@EmployeeAccess()
	@Get('leave/balances')
	async balances(@Emp() s: EmployeeSession) {
		await this.requireModule(s, 'leave');
		return this.requests.balances(s.employee);
	}

	@EmployeeAccess()
	@Get('requests/:kind')
	listMine(@Emp() s: EmployeeSession, @Param('kind') kind: string) {
		const type = REQUEST_TYPES[kind];
		if (!type) throw new BadRequestException('Unknown request type');
		return this.requests.listMine(s.employee, type);
	}

	@EmployeeAccess()
	@Post('requests/:kind')
	submit(@Emp() s: EmployeeSession, @Param('kind') kind: string, @Body() body: unknown) {
		const type = REQUEST_TYPES[kind];
		if (!type) throw new BadRequestException('Unknown request type');
		return this.requests.submit(s.employee, type, body);
	}

	@EmployeeAccess()
	@HttpCode(200)
	@Post('requests/:id/cancel')
	cancel(@Emp() s: EmployeeSession, @Param('id', ParseUUIDPipe) id: string) {
		return this.requests.cancel(s.employee, id);
	}

	// ----- Face -----
	@EmployeeAccess()
	@HttpCode(200)
	@Post('face/challenge')
	challenge(@Emp() s: EmployeeSession) {
		return this.face.challenge(s.employee);
	}

	@EmployeeAccess()
	@HttpCode(200)
	@Post('face/enroll')
	enroll(@Emp() s: EmployeeSession, @Body() body: unknown) {
		return this.face.enroll(s.employee, body);
	}

	@EmployeeAccess()
	@HttpCode(200)
	@Post('face/verify')
	verify(@Emp() s: EmployeeSession, @Body() body: unknown) {
		return this.face.verify(s.employee, body);
	}

	@EmployeeAccess()
	@HttpCode(200)
	@Post('face/withdraw')
	withdraw(@Emp() s: EmployeeSession) {
		return this.face.withdraw(s.employee);
	}
}
