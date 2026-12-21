import { Controller, Get } from '@nestjs/common';
import { DateTime } from 'luxon';
import { Admin, AdminAccess, AdminSession } from '../common/auth';
import { localDate } from '../common/time';
import { PrismaService } from '../prisma/prisma.service';
import { ReportsService } from '../reports/reports.service';

@Controller('admin/dashboard')
export class DashboardController {
	constructor(
		private readonly prisma: PrismaService,
		private readonly reports: ReportsService,
	) {}

	@AdminAccess('dashboard.view')
	@Get()
	async get(@Admin() a: AdminSession) {
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: a.tenantId } });
		const today = localDate(new Date(), tenant.timezone);
		const weekStart = DateTime.fromISO(today).minus({ days: 6 }).toISODate()!;
		const [reg, week, pending, totalEmployees, recent, failedMessages] = await Promise.all([
			this.reports.register(a.tenantId, today, today),
			this.reports.register(a.tenantId, weekStart, today),
			this.prisma.employeeRequest.groupBy({ by: ['type'], where: { tenantId: a.tenantId, status: 'PENDING' }, _count: true }),
			this.prisma.employee.count({ where: { tenantId: a.tenantId, status: { not: 'INACTIVE' } } }),
			this.prisma.attendanceEvent.findMany({
				where: { tenantId: a.tenantId, source: 'PORTAL' },
				orderBy: { serverTime: 'desc' },
				take: 8,
				include: { employee: { select: { firstName: true, lastName: true, employeeCode: true } } },
			}),
			this.prisma.outboundMessage.count({ where: { tenantId: a.tenantId, status: 'FAILED', createdAt: { gte: new Date(Date.now() - 86_400_000) } } }),
		]);
		const count = (s: string[]) => reg.filter((r) => s.includes(r.status)).length;
		const pendingOf = (t: string) => pending.find((p) => p.type === t)?._count ?? 0;
		const group = (key: 'department' | 'location') => {
			const m = new Map<string, { name: string; expected: number; present: number }>();
			for (const r of reg) {
				const g = m.get(r[key]) ?? { name: r[key], expected: 0, present: 0 };
				if (['PRESENT', 'INCOMPLETE', 'ABSENT', 'NOT_STARTED'].includes(r.status)) g.expected++;
				if (['PRESENT', 'INCOMPLETE'].includes(r.status)) g.present++;
				m.set(r[key], g);
			}
			return [...m.values()].sort((x, y) => y.expected - x.expected);
		};
		const trend = [...new Set(week.map((r) => r.date))].map((date) => {
			const rs = week.filter((r) => r.date === date);
			return {
				date,
				present: rs.filter((r) => ['PRESENT', 'INCOMPLETE'].includes(r.status)).length,
				absent: rs.filter((r) => r.status === 'ABSENT').length,
				late: rs.filter((r) => r.isLate).length,
			};
		});
		return {
			date: today,
			timezone: tenant.timezone,
			totals: {
				totalEmployees,
				present: count(['PRESENT', 'INCOMPLETE']),
				absent: count(['ABSENT']),
				notStarted: count(['NOT_STARTED']),
				late: reg.filter((r) => r.isLate).length,
				checkedIn: reg.filter((r) => r.firstIn && !r.lastOut).length,
				checkedOut: reg.filter((r) => r.firstIn && r.lastOut).length,
				onLeave: count(['ON_LEAVE']),
				pendingLeave: pendingOf('LEAVE'),
				pendingPermission: pendingOf('PERMISSION'),
				pendingMissedPunch: pendingOf('MISSED_PUNCH'),
				pendingWeekOff: pendingOf('WEEK_OFF'),
				failedMessages24h: failedMessages,
			},
			departments: group('department'),
			locations: group('location'),
			trend,
			recent: recent.map((e) => ({
				id: e.id,
				type: e.type,
				accepted: e.accepted,
				reason: e.rejectReason,
				confidence: e.confidence,
				at: e.serverTime,
				employee: `${e.employee.firstName} ${e.employee.lastName ?? ''}`.trim(),
				code: e.employee.employeeCode,
			})),
		};
	}
}
