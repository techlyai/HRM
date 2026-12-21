import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, RequestType } from '@prisma/client';
import ExcelJS from 'exceljs';
import { DateTime } from 'luxon';
import PDFDocument from 'pdfkit';
import { CalendarService } from '../attendance/calendar.service';
import { dateOnly, eachDate, isoOf, localDate, localDateTime } from '../common/time';
import { PrismaService } from '../prisma/prisma.service';

export type RegisterStatus = 'PRESENT' | 'INCOMPLETE' | 'ABSENT' | 'ON_LEAVE' | 'HOLIDAY' | 'WEEKLY_OFF' | 'NOT_EMPLOYED' | 'NOT_STARTED' | 'UPCOMING';

export interface RegisterRow {
	date: string;
	employeeId: string;
	employeeCode: string;
	name: string;
	department: string;
	designation: string;
	location: string;
	shift: string;
	status: RegisterStatus;
	firstIn: Date | null;
	lastOut: Date | null;
	workedMinutes: number;
	isLate: boolean;
	lateMinutes: number;
	departmentId: string | null;
	officeLocationId: string | null;
}

export interface Filters {
	employeeId?: string;
	departmentId?: string;
	officeLocationId?: string;
}

export interface ReportColumn {
	key: string;
	label: string;
	align?: 'left' | 'right';
	/** Relative width in the PDF (default 1). */
	width?: number;
}

type ReportRow = Record<string, string | number>;

/** A titled table inside a PDF report (e.g. "Checked in" and "Not checked in"). */
export interface ReportSection {
	title: string;
	tone?: 'good' | 'bad' | 'neutral';
	columns: ReportColumn[];
	rows: ReportRow[];
	emptyText?: string;
}

export interface Report {
	title: string;
	subtitle: string;
	columns: ReportColumn[];
	rows: ReportRow[];
	/** Present on the employee-section exports: these render with the detailed PDF layout. */
	company?: string;
	generatedAt?: string;
	meta?: { label: string; value: string }[];
	summary?: { label: string; value: string | number; tone?: 'good' | 'bad' | 'neutral' }[];
	sections?: ReportSection[];
	fileName?: string;
}

export const REPORT_TYPES = ['daily', 'weekly', 'monthly', 'employee', 'department', 'location', 'late', 'hours', 'leave', 'permission', 'missed-punch', 'employee-details', 'attendance', 'attendance-detailed'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

const MAX_RANGE_DAYS = 93;
const hm = (min: number) => `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '-');
const lateText = (min: number) => (min >= 60 ? hm(min) : `${min}m`);
const niceDate = (iso: string) => DateTime.fromISO(iso, { zone: 'utc' }).toFormat('dd LLL yyyy');
const words = (v: string) => v.charAt(0) + v.slice(1).toLowerCase().replace(/_/g, ' ');
const STATUS_TEXT: Record<RegisterStatus, string> = {
	PRESENT: 'Present',
	INCOMPLETE: 'Incomplete',
	ABSENT: 'Absent',
	ON_LEAVE: 'On leave',
	HOLIDAY: 'Holiday',
	WEEKLY_OFF: 'Week off',
	NOT_EMPLOYED: 'Not joined',
	NOT_STARTED: 'Shift not started',
	UPCOMING: 'Upcoming',
};
/** Why an employee has no check-in on a day. */
const NOT_IN_REASON: Partial<Record<RegisterStatus, string>> = {
	ABSENT: 'Absent',
	ON_LEAVE: 'On approved leave',
	HOLIDAY: 'Holiday',
	WEEKLY_OFF: 'Week off',
	NOT_STARTED: 'Shift not started yet',
};
const SOURCE_TEXT = { PORTAL: 'Portal (GPS)', MISSED_PUNCH: 'Missed punch request', ADMIN_CORRECTION: 'Admin entry' } as const;

@Injectable()
export class ReportsService {
	constructor(
		private readonly prisma: PrismaService,
		private readonly calendar: CalendarService,
	) {}

	/** Day-by-day attendance for all matching employees in a date range. */
	async register(tenantId: string, from: string, to: string, f: Filters = {}, now = new Date()): Promise<RegisterRow[]> {
		if (to < from) throw new BadRequestException('End date is before start date');
		const dates = eachDate(from, to);
		if (dates.length > MAX_RANGE_DAYS) throw new BadRequestException(`Reports are limited to ${MAX_RANGE_DAYS} days`);
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
		const today = localDate(now, tenant.timezone);
		const employees = await this.prisma.employee.findMany({
			where: {
				tenantId,
				...(f.employeeId ? { id: f.employeeId } : { status: { not: 'INACTIVE' } }),
				...(f.departmentId ? { departmentId: f.departmentId } : {}),
				...(f.officeLocationId ? { officeLocationId: f.officeLocationId } : {}),
			},
			include: { department: true, designation: true, officeLocation: true, shift: true },
			orderBy: { employeeCode: 'asc' },
		});
		const ids = employees.map((e) => e.id);
		const [days, holidays, leave, weekOff] = await Promise.all([
			this.prisma.attendanceDay.findMany({ where: { tenantId, employeeId: { in: ids }, workDate: { gte: dateOnly(from), lte: dateOnly(to) } } }),
			this.calendar.holidays(tenantId, from, to),
			this.calendar.leaveDates(tenantId, from, to, ids),
			this.calendar.weekOffDates(tenantId, from, to, ids),
		]);
		const dayMap = new Map(days.map((d) => [`${d.employeeId}|${isoOf(d.workDate)}`, d]));
		const rows: RegisterRow[] = [];
		for (const e of employees) {
			for (const date of dates) {
				const d = dayMap.get(`${e.id}|${date}`);
				const kind = CalendarService.classify(date, e, holidays, leave.get(e.id), weekOff.get(e.id));
				let status: RegisterStatus;
				if (d?.firstIn) status = d.status === 'PRESENT' ? 'PRESENT' : 'INCOMPLETE';
				else if (kind !== 'WORKDAY') status = kind;
				else if (date > today) status = 'UPCOMING';
				else if (date === today && e.shift) {
					const start = localDateTime(date, e.shift.startTime, tenant.timezone);
					status = now.getTime() < start.getTime() + e.shift.graceMinutes * 60_000 ? 'NOT_STARTED' : 'ABSENT';
				} else status = 'ABSENT';
				rows.push({
					date,
					employeeId: e.id,
					employeeCode: e.employeeCode,
					name: [e.firstName, e.lastName].filter(Boolean).join(' '),
					department: e.department?.name ?? '-',
					designation: e.designation?.name ?? '-',
					location: e.officeLocation?.name ?? '-',
					shift: e.shift ? `${e.shift.startTime}-${e.shift.endTime}` : '-',
					status,
					firstIn: d?.firstIn ?? null,
					lastOut: d?.lastOut ?? null,
					workedMinutes: d?.workedMinutes ?? 0,
					isLate: d?.isLate ?? false,
					lateMinutes: d?.lateMinutes ?? 0,
					departmentId: e.departmentId,
					officeLocationId: e.officeLocationId,
				});
			}
		}
		return rows;
	}

	private fmtTime(d: Date | null, tz: string) {
		return d ? DateTime.fromJSDate(d, { zone: tz }).toFormat('h:mm a') : '-';
	}

	private summarise(rows: RegisterRow[]) {
		const s = { workdays: 0, present: 0, incomplete: 0, absent: 0, late: 0, leave: 0, holiday: 0, worked: 0 };
		for (const r of rows) {
			if (['PRESENT', 'INCOMPLETE', 'ABSENT'].includes(r.status)) s.workdays++;
			if (r.status === 'PRESENT') s.present++;
			if (r.status === 'INCOMPLETE') s.incomplete++;
			if (r.status === 'ABSENT') s.absent++;
			if (r.status === 'ON_LEAVE') s.leave++;
			if (r.status === 'HOLIDAY') s.holiday++;
			if (r.isLate) s.late++;
			s.worked += r.workedMinutes;
		}
		return s;
	}

	private groupBy<T>(rows: T[], key: (r: T) => string) {
		const m = new Map<string, T[]>();
		for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
		return m;
	}

	async build(tenantId: string, type: ReportType, q: { from?: string; to?: string; date?: string; month?: string; status?: string } & Filters): Promise<Report> {
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
		const tz = tenant.timezone;
		const today = localDate(new Date(), tz);
		if (type === 'employee-details') return this.employeeDetails(tenant, q);
		if (type === 'attendance' || type === 'attendance-detailed') return this.attendanceExport(tenant, type, q);
		let from = q.from ?? today;
		let to = q.to ?? from;
		if (type === 'daily') from = to = q.date ?? q.from ?? today;
		if (type === 'weekly' && !q.to) {
			const start = DateTime.fromISO(q.from ?? today).startOf('week');
			from = start.toISODate()!;
			to = start.plus({ days: 6 }).toISODate()!;
		}
		if (type === 'monthly') {
			const m = DateTime.fromISO(`${q.month ?? today.slice(0, 7)}-01`);
			from = m.startOf('month').toISODate()!;
			to = m.endOf('month').toISODate()!;
		}
		for (const v of [from, to]) if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new BadRequestException('Dates must be YYYY-MM-DD');
		const subtitle = `${tenant.name} · ${from === to ? from : `${from} to ${to}`}`;
		const filters: Filters = { employeeId: q.employeeId, departmentId: q.departmentId, officeLocationId: q.officeLocationId };

		if (type === 'leave' || type === 'permission' || type === 'missed-punch') {
			return this.requestReport(tenantId, type, from, to, filters, subtitle);
		}
		if (type === 'employee' && !q.employeeId) throw new BadRequestException('Choose an employee');

		const reg = await this.register(tenantId, from, to, filters);

		if (type === 'daily' || type === 'employee') {
			return {
				title: type === 'daily' ? 'Daily attendance' : `Attendance · ${reg[0]?.name ?? ''} (${reg[0]?.employeeCode ?? ''})`,
				subtitle,
				columns: [
					...(type === 'employee' ? [{ key: 'date', label: 'Date' }] : [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Employee' }, { key: 'department', label: 'Department' }, { key: 'location', label: 'Location' }]),
					{ key: 'shift', label: 'Shift' },
					{ key: 'in', label: 'In' },
					{ key: 'out', label: 'Out' },
					{ key: 'worked', label: 'Worked', align: 'right' },
					{ key: 'late', label: 'Late by', align: 'right' },
					{ key: 'status', label: 'Status' },
				],
				rows: reg.map((r) => ({
					date: r.date,
					code: r.employeeCode,
					name: r.name,
					department: r.department,
					location: r.location,
					shift: r.shift,
					in: this.fmtTime(r.firstIn, tz),
					out: this.fmtTime(r.lastOut, tz),
					worked: r.workedMinutes ? hm(r.workedMinutes) : '-',
					late: r.isLate ? `${r.lateMinutes}m` : '-',
					status: r.status.replace('_', ' '),
				})),
			};
		}

		if (type === 'weekly' || type === 'monthly' || type === 'hours') {
			const byEmp = this.groupBy(reg, (r) => r.employeeId);
			const rows = [...byEmp.values()].map((rs) => {
				const s = this.summarise(rs);
				const daysWorked = s.present + s.incomplete;
				return {
					code: rs[0].employeeCode,
					name: rs[0].name,
					department: rs[0].department,
					workdays: s.workdays,
					present: s.present,
					incomplete: s.incomplete,
					absent: s.absent,
					late: s.late,
					leave: s.leave,
					worked: hm(s.worked),
					avg: daysWorked ? hm(Math.round(s.worked / daysWorked)) : '-',
					attendance: pct(daysWorked, s.workdays),
				};
			});
			const columns: ReportColumn[] =
				type === 'hours'
					? [
							{ key: 'code', label: 'Code' },
							{ key: 'name', label: 'Employee' },
							{ key: 'department', label: 'Department' },
							{ key: 'present', label: 'Full days', align: 'right' },
							{ key: 'incomplete', label: 'Short days', align: 'right' },
							{ key: 'worked', label: 'Total hours', align: 'right' },
							{ key: 'avg', label: 'Avg / day', align: 'right' },
						]
					: [
							{ key: 'code', label: 'Code' },
							{ key: 'name', label: 'Employee' },
							{ key: 'department', label: 'Department' },
							{ key: 'workdays', label: 'Workdays', align: 'right' },
							{ key: 'present', label: 'Present', align: 'right' },
							{ key: 'incomplete', label: 'Short', align: 'right' },
							{ key: 'absent', label: 'Absent', align: 'right' },
							{ key: 'late', label: 'Late', align: 'right' },
							{ key: 'leave', label: 'Leave', align: 'right' },
							{ key: 'worked', label: 'Hours', align: 'right' },
							{ key: 'attendance', label: 'Attendance', align: 'right' },
						];
			return { title: type === 'weekly' ? 'Weekly attendance summary' : type === 'monthly' ? 'Monthly attendance summary' : 'Working hours', subtitle, columns, rows };
		}

		if (type === 'department' || type === 'location') {
			const groups = this.groupBy(reg, (r) => (type === 'department' ? r.department : r.location));
			const rows = [...groups.entries()]
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([label, rs]) => {
					const s = this.summarise(rs);
					return {
						group: label,
						employees: new Set(rs.map((r) => r.employeeId)).size,
						workdays: s.workdays,
						present: s.present + s.incomplete,
						absent: s.absent,
						late: s.late,
						leave: s.leave,
						attendance: pct(s.present + s.incomplete, s.workdays),
					};
				});
			return {
				title: type === 'department' ? 'Department-wise attendance' : 'Location-wise attendance',
				subtitle,
				columns: [
					{ key: 'group', label: type === 'department' ? 'Department' : 'Location' },
					{ key: 'employees', label: 'Employees', align: 'right' },
					{ key: 'workdays', label: 'Expected days', align: 'right' },
					{ key: 'present', label: 'Present days', align: 'right' },
					{ key: 'absent', label: 'Absent days', align: 'right' },
					{ key: 'late', label: 'Late', align: 'right' },
					{ key: 'leave', label: 'Leave days', align: 'right' },
					{ key: 'attendance', label: 'Attendance', align: 'right' },
				],
				rows,
			};
		}

		// late
		return {
			title: 'Late arrivals',
			subtitle,
			columns: [
				{ key: 'date', label: 'Date' },
				{ key: 'code', label: 'Code' },
				{ key: 'name', label: 'Employee' },
				{ key: 'department', label: 'Department' },
				{ key: 'shift', label: 'Shift' },
				{ key: 'in', label: 'In' },
				{ key: 'late', label: 'Late by', align: 'right' },
			],
			rows: reg
				.filter((r) => r.isLate)
				.map((r) => ({ date: r.date, code: r.employeeCode, name: r.name, department: r.department, shift: r.shift, in: this.fmtTime(r.firstIn, tz), late: `${r.lateMinutes}m` })),
		};
	}

	private async requestReport(tenantId: string, type: 'leave' | 'permission' | 'missed-punch', from: string, to: string, f: Filters, subtitle: string): Promise<Report> {
		const rtype: RequestType = type === 'leave' ? 'LEAVE' : type === 'permission' ? 'PERMISSION' : 'MISSED_PUNCH';
		const where: Prisma.EmployeeRequestWhereInput = {
			tenantId,
			type: rtype,
			fromDate: { lte: dateOnly(to) },
			toDate: { gte: dateOnly(from) },
			...(f.employeeId ? { employeeId: f.employeeId } : {}),
			employee: { ...(f.departmentId ? { departmentId: f.departmentId } : {}), ...(f.officeLocationId ? { officeLocationId: f.officeLocationId } : {}) },
		};
		const rows = await this.prisma.employeeRequest.findMany({
			where,
			include: { employee: { include: { department: true } }, leaveType: true },
			orderBy: { fromDate: 'asc' },
		});
		const base = (r: (typeof rows)[number]) => ({
			code: r.employee.employeeCode,
			name: [r.employee.firstName, r.employee.lastName].filter(Boolean).join(' '),
			department: r.employee.department?.name ?? '-',
			status: r.status,
			reason: r.reason ?? '',
			applied: isoOf(r.createdAt),
		});
		if (type === 'leave') {
			return {
				title: 'Leave report',
				subtitle,
				columns: [
					{ key: 'code', label: 'Code' }, { key: 'name', label: 'Employee' }, { key: 'department', label: 'Department' },
					{ key: 'leaveType', label: 'Type' }, { key: 'from', label: 'From' }, { key: 'to', label: 'To' },
					{ key: 'days', label: 'Days', align: 'right' }, { key: 'status', label: 'Status' }, { key: 'reason', label: 'Reason' },
				],
				rows: rows.map((r) => ({ ...base(r), leaveType: r.leaveType?.code ?? '-', from: isoOf(r.fromDate), to: isoOf(r.toDate), days: r.days ?? 0 })),
			};
		}
		if (type === 'permission') {
			return {
				title: 'Permission report',
				subtitle,
				columns: [
					{ key: 'code', label: 'Code' }, { key: 'name', label: 'Employee' }, { key: 'department', label: 'Department' },
					{ key: 'date', label: 'Date' }, { key: 'window', label: 'Time' }, { key: 'minutes', label: 'Minutes', align: 'right' },
					{ key: 'status', label: 'Status' }, { key: 'reason', label: 'Reason' },
				],
				rows: rows.map((r) => ({ ...base(r), date: isoOf(r.fromDate), window: `${r.fromTime}-${r.toTime}`, minutes: r.minutes ?? 0 })),
			};
		}
		return {
			title: 'Missed punch report',
			subtitle,
			columns: [
				{ key: 'code', label: 'Code' }, { key: 'name', label: 'Employee' }, { key: 'department', label: 'Department' },
				{ key: 'date', label: 'Date' }, { key: 'punch', label: 'Punch' }, { key: 'time', label: 'Time' },
				{ key: 'status', label: 'Status' }, { key: 'reason', label: 'Reason' },
			],
			rows: rows.map((r) => ({ ...base(r), date: isoOf(r.fromDate), punch: r.punchType ?? '-', time: r.fromTime ?? '-' })),
		};
	}

	// ---------------- Employee-section exports ----------------

	private stamp(tz: string) {
		return `${DateTime.now().setZone(tz).toFormat('dd LLL yyyy, h:mm a')} (${tz})`;
	}

	/** Names of the chosen branch / department filters, for the report header. */
	private async filterMeta(tenantId: string, f: Filters) {
		const [loc, dept] = await Promise.all([
			f.officeLocationId ? this.prisma.officeLocation.findFirst({ where: { id: f.officeLocationId, tenantId }, select: { name: true } }) : null,
			f.departmentId ? this.prisma.department.findFirst({ where: { id: f.departmentId, tenantId }, select: { name: true } }) : null,
		]);
		if (f.officeLocationId && !loc) throw new BadRequestException('Shop / branch not found');
		if (f.departmentId && !dept) throw new BadRequestException('Department not found');
		return [
			{ label: 'Shop / branch', value: loc?.name ?? 'All' },
			{ label: 'Department', value: dept?.name ?? 'All' },
		];
	}

	private async employeeDetails(tenant: { id: string; name: string; timezone: string }, q: { status?: string } & Filters): Promise<Report> {
		const statuses = ['ACTIVE', 'ON_NOTICE', 'INACTIVE'] as const;
		const status = statuses.find((s) => s === q.status);
		if (q.status && !status) throw new BadRequestException('Unknown employment status');
		const filters = await this.filterMeta(tenant.id, q);
		const employees = await this.prisma.employee.findMany({
			where: {
				tenantId: tenant.id,
				...(status ? { status } : {}),
				...(q.departmentId ? { departmentId: q.departmentId } : {}),
				...(q.officeLocationId ? { officeLocationId: q.officeLocationId } : {}),
			},
			include: { department: true, designation: true, officeLocation: true, shift: true, reportingManager: { select: { firstName: true, lastName: true } } },
			orderBy: { employeeCode: 'asc' },
		});
		const count = (s: string) => employees.filter((e) => e.status === s).length;
		const today = localDate(new Date(), tenant.timezone);
		return {
			title: 'Employee details',
			subtitle: `${tenant.name} · ${employees.length} employee${employees.length === 1 ? '' : 's'}`,
			company: tenant.name,
			generatedAt: this.stamp(tenant.timezone),
			fileName: `employee-details-${today}`,
			meta: [...filters, { label: 'Employment status', value: status ? words(status) : 'All' }],
			summary: [
				{ label: 'Total employees', value: employees.length },
				{ label: 'Active', value: count('ACTIVE'), tone: 'good' },
				{ label: 'On notice', value: count('ON_NOTICE') },
				{ label: 'Inactive', value: count('INACTIVE'), tone: 'bad' },
			],
			columns: [
				{ key: 'code', label: 'Employee ID', width: 0.9 },
				{ key: 'name', label: 'Employee name', width: 1.5 },
				{ key: 'phone', label: 'Phone', width: 1.2 },
				{ key: 'email', label: 'Email', width: 1.6 },
				{ key: 'location', label: 'Shop / branch', width: 1.2 },
				{ key: 'department', label: 'Department', width: 1.1 },
				{ key: 'designation', label: 'Designation', width: 1.2 },
				{ key: 'type', label: 'Type', width: 0.8 },
				{ key: 'status', label: 'Status', width: 0.8 },
				{ key: 'joined', label: 'Joined', width: 1 },
				{ key: 'shift', label: 'Shift', width: 1.25 },
				{ key: 'manager', label: 'Reports to', width: 1.2 },
			],
			rows: employees.map((e) => ({
				code: e.employeeCode,
				name: [e.firstName, e.lastName].filter(Boolean).join(' '),
				phone: e.phone,
				email: e.email ?? '-',
				location: e.officeLocation?.name ?? 'Not assigned',
				department: e.department?.name ?? '-',
				designation: e.designation?.name ?? '-',
				type: words(e.employmentType),
				status: words(e.status),
				joined: niceDate(isoOf(e.joiningDate)),
				shift: e.shift ? `${e.shift.name} ${e.shift.startTime}-${e.shift.endTime}` : '-',
				manager: e.reportingManager ? [e.reportingManager.firstName, e.reportingManager.lastName].filter(Boolean).join(' ') : '-',
			})),
		};
	}

	/**
	 * Attendance exports for the employee section.
	 * `attendance` is the standard register; `attendance-detailed` adds where each check-in happened
	 * and lists separately everyone who did not check in.
	 */
	private async attendanceExport(
		tenant: { id: string; name: string; timezone: string },
		type: 'attendance' | 'attendance-detailed',
		q: { from?: string; to?: string; date?: string; month?: string } & Filters,
	): Promise<Report> {
		const tz = tenant.timezone;
		const isIso = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && DateTime.fromISO(v).isValid;
		const now = new Date();
		const today = localDate(now, tz);
		let from: string;
		let to: string;
		if (q.month !== undefined) {
			const m = DateTime.fromISO(`${q.month}-01`);
			if (!/^\d{4}-\d{2}$/.test(q.month) || !m.isValid) throw new BadRequestException('Month must be YYYY-MM');
			from = m.startOf('month').toISODate()!;
			to = m.endOf('month').toISODate()!;
		} else {
			from = q.from ?? q.date ?? today;
			to = q.to ?? from;
			if (!isIso(from) || !isIso(to)) throw new BadRequestException('Dates must be YYYY-MM-DD');
		}
		const filters: Filters = { employeeId: q.employeeId, departmentId: q.departmentId, officeLocationId: q.officeLocationId };
		const meta = await this.filterMeta(tenant.id, filters);
		// Days still to come and days before joining are not attendance facts, so they are left out.
		const reg = (await this.register(tenant.id, from, to, filters, now)).filter((r) => r.status !== 'UPCOMING' && r.status !== 'NOT_EMPLOYED');
		reg.sort((a, b) => a.date.localeCompare(b.date) || a.employeeCode.localeCompare(b.employeeCode));
		const inRows = reg.filter((r) => r.firstIn);
		const outRows = reg.filter((r) => !r.firstIn);
		const single = from === to;
		const period = single ? niceDate(from) : `${niceDate(from)} to ${niceDate(to)}`;
		const employees = new Set(reg.map((r) => r.employeeId)).size;
		const statusOf = (r: RegisterRow) => (r.firstIn && !r.lastOut && r.date === today ? 'Checked in' : STATUS_TEXT[r.status]);
		const base = {
			subtitle: `${tenant.name} · ${period}`,
			company: tenant.name,
			generatedAt: this.stamp(tz),
			meta: [{ label: 'Period', value: period }, ...meta],
			summary: [
				{ label: 'Total employees', value: employees },
				{ label: single ? 'Checked in' : 'Check-ins (employee-days)', value: inRows.length, tone: 'good' as const },
				{ label: single ? 'Not checked in' : 'No check-in (employee-days)', value: outRows.length, tone: 'bad' as const },
				{ label: 'Absent', value: outRows.filter((r) => r.status === 'ABSENT').length },
				{ label: 'Leave / holiday / week off', value: outRows.filter((r) => ['ON_LEAVE', 'HOLIDAY', 'WEEKLY_OFF'].includes(r.status)).length },
			],
			fileName: `${type}-${from}${single ? '' : `_to_${to}`}`,
		};

		if (type === 'attendance') {
			return {
				...base,
				title: 'Attendance report',
				columns: [
					{ key: 'code', label: 'Employee ID', width: 0.9 },
					{ key: 'name', label: 'Employee name', width: 1.6 },
					{ key: 'date', label: 'Date', width: 0.9 },
					{ key: 'location', label: 'Shop / branch', width: 1.3 },
					{ key: 'department', label: 'Department', width: 1.1 },
					{ key: 'shift', label: 'Shift', width: 0.9 },
					{ key: 'in', label: 'Check-in', width: 0.8 },
					{ key: 'out', label: 'Check-out', width: 0.8 },
					{ key: 'worked', label: 'Worked', width: 0.7, align: 'right' },
					{ key: 'late', label: 'Late by', width: 0.6, align: 'right' },
					{ key: 'status', label: 'Status', width: 1 },
				],
				rows: reg.map((r) => ({
					code: r.employeeCode,
					name: r.name,
					date: niceDate(r.date),
					location: r.location === '-' ? 'Not assigned' : r.location,
					department: r.department,
					shift: r.shift,
					in: this.fmtTime(r.firstIn, tz),
					out: this.fmtTime(r.lastOut, tz),
					worked: r.workedMinutes ? hm(r.workedMinutes) : '-',
					late: r.isLate ? lateText(r.lateMinutes) : '-',
					status: statusOf(r),
				})),
			};
		}

		// The check-in behind each day's first IN: accepted, not voided, earliest effective time.
		const events = inRows.length
			? await this.prisma.attendanceEvent.findMany({
					where: { tenantId: tenant.id, type: 'IN', accepted: true, employeeId: { in: [...new Set(inRows.map((r) => r.employeeId))] }, workDate: { gte: dateOnly(from), lte: dateOnly(to) } },
					include: { officeLocation: { select: { name: true } } },
					orderBy: { effectiveTime: 'asc' },
				})
			: [];
		const voided = new Set(events.filter((e) => e.voidsEventId).map((e) => e.voidsEventId!));
		const firstEvent = new Map<string, (typeof events)[number]>();
		for (const e of events) {
			if (e.voidsEventId || voided.has(e.id)) continue;
			const key = `${e.employeeId}|${isoOf(e.workDate)}`;
			if (!firstEvent.has(key)) firstEvent.set(key, e);
		}
		const exact = (d: Date | null) => (d ? DateTime.fromJSDate(d, { zone: tz }).toFormat('h:mm:ss a') : '-');
		const assigned = (r: RegisterRow) => (r.location === '-' ? 'Not assigned' : r.location);
		const checkedIn = inRows.map((r) => {
			const e = firstEvent.get(`${r.employeeId}|${r.date}`);
			const hasGps = e?.latitude != null && e?.longitude != null;
			const branch = e?.officeLocation?.name ?? assigned(r);
			return {
				code: r.employeeCode,
				name: r.name,
				date: niceDate(r.date),
				checkin: 'Checked in',
				in: exact(e?.effectiveTime ?? r.firstIn),
				location: branch,
				place: hasGps ? (e!.distanceMeters != null ? `${Math.round(e!.distanceMeters)} m from ${branch}` : `At ${branch}`) : 'Not captured',
				gps: hasGps ? `${e!.latitude!.toFixed(6)}, ${e!.longitude!.toFixed(6)}` : 'Not available',
				accuracy: hasGps && e!.accuracyMeters != null ? `${Math.round(e!.accuracyMeters)} m` : '-',
				source: e ? SOURCE_TEXT[e.source] : '-',
				late: r.isLate ? `Late ${lateText(r.lateMinutes)}` : 'On time',
				out: this.fmtTime(r.lastOut, tz),
				reason: '',
			};
		});
		const notIn = outRows.map((r) => ({
			code: r.employeeCode,
			name: r.name,
			date: niceDate(r.date),
			checkin: 'Not checked in',
			in: '-',
			location: assigned(r),
			department: r.department,
			shift: r.shift,
			reason: NOT_IN_REASON[r.status] ?? STATUS_TEXT[r.status],
		}));
		const inColumns: ReportColumn[] = [
			{ key: 'code', label: 'Employee ID', width: 0.85 },
			{ key: 'name', label: 'Employee name', width: 1.45 },
			{ key: 'date', label: 'Date', width: 0.9 },
			{ key: 'checkin', label: 'Check-in status', width: 0.95 },
			{ key: 'in', label: 'Check-in time', width: 0.95 },
			{ key: 'location', label: 'Shop / branch', width: 1.2 },
			{ key: 'place', label: 'Check-in location', width: 1.5 },
			{ key: 'gps', label: 'GPS coordinates', width: 1.45 },
			{ key: 'accuracy', label: 'GPS accuracy', width: 0.8 },
			{ key: 'source', label: 'Recorded by', width: 1.25 },
			{ key: 'late', label: 'Punctuality', width: 0.85 },
			{ key: 'out', label: 'Check-out', width: 0.8 },
		];
		const outColumns: ReportColumn[] = [
			{ key: 'code', label: 'Employee ID', width: 0.85 },
			{ key: 'name', label: 'Employee name', width: 1.6 },
			{ key: 'date', label: 'Date', width: 0.9 },
			{ key: 'location', label: 'Assigned shop / branch', width: 1.5 },
			{ key: 'department', label: 'Department', width: 1.2 },
			{ key: 'shift', label: 'Shift', width: 0.9 },
			{ key: 'checkin', label: 'Check-in status', width: 1.1 },
			{ key: 'reason', label: 'Reason', width: 1.4 },
		];
		const sections: ReportSection[] = [];
		if (!single) {
			const byDate = this.groupBy(reg, (r) => r.date);
			sections.push({
				title: 'Day-by-day summary',
				columns: [
					{ key: 'date', label: 'Date', width: 1.2 },
					{ key: 'total', label: 'Employees', align: 'right' },
					{ key: 'in', label: 'Checked in', align: 'right' },
					{ key: 'out', label: 'Not checked in', align: 'right' },
					{ key: 'absent', label: 'Absent', align: 'right' },
					{ key: 'leave', label: 'On leave', align: 'right' },
					{ key: 'off', label: 'Holiday / week off', align: 'right' },
				],
				rows: [...byDate.entries()].map(([date, rs]) => ({
					date: `${niceDate(date)} (${DateTime.fromISO(date, { zone: 'utc' }).toFormat('ccc')})`,
					total: rs.length,
					in: rs.filter((r) => r.firstIn).length,
					out: rs.filter((r) => !r.firstIn).length,
					absent: rs.filter((r) => !r.firstIn && r.status === 'ABSENT').length,
					leave: rs.filter((r) => !r.firstIn && r.status === 'ON_LEAVE').length,
					off: rs.filter((r) => !r.firstIn && (r.status === 'HOLIDAY' || r.status === 'WEEKLY_OFF')).length,
				})),
			});
		}
		sections.push(
			{ title: `Employees who checked in (${checkedIn.length})`, tone: 'good', columns: inColumns, rows: checkedIn, emptyText: 'Nobody checked in during this period.' },
			{ title: `Employees who did not check in (${notIn.length})`, tone: 'bad', columns: outColumns, rows: notIn, emptyText: 'Everyone checked in during this period.' },
		);
		return {
			...base,
			title: 'Enhanced attendance report',
			sections,
			// Flat table for JSON / CSV / Excel: one row per employee per day, checked in or not.
			columns: [
				{ key: 'code', label: 'Employee ID' },
				{ key: 'name', label: 'Employee name' },
				{ key: 'date', label: 'Date' },
				{ key: 'checkin', label: 'Check-in status' },
				{ key: 'in', label: 'Check-in time' },
				{ key: 'location', label: 'Shop / branch' },
				{ key: 'place', label: 'Check-in location' },
				{ key: 'gps', label: 'GPS coordinates' },
				{ key: 'accuracy', label: 'GPS accuracy' },
				{ key: 'source', label: 'Recorded by' },
				{ key: 'late', label: 'Punctuality' },
				{ key: 'out', label: 'Check-out' },
				{ key: 'reason', label: 'Reason' },
			],
			rows: [...checkedIn, ...notIn.map((r) => ({ ...r, place: '-', gps: '-', accuracy: '-', source: '-', late: '-', out: '-' }))],
		};
	}

	// ---------------- Exporters ----------------

	toCsv(r: Report): Buffer {
		const esc = (v: unknown) => {
			let s = String(v ?? '');
			// Neutralise spreadsheet formula injection.
			if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
			return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
		};
		const lines = [r.columns.map((c) => esc(c.label)).join(','), ...r.rows.map((row) => r.columns.map((c) => esc(row[c.key])).join(','))];
		return Buffer.from('﻿' + lines.join('\r\n'), 'utf8');
	}

	async toXlsx(r: Report): Promise<Buffer> {
		const wb = new ExcelJS.Workbook();
		wb.creator = 'HRM Portal';
		const ws = wb.addWorksheet(r.title.slice(0, 31).replace(/[\\/*?:[\]]/g, ' '));
		ws.addRow([r.title]).font = { bold: true, size: 14 };
		ws.addRow([r.subtitle]).font = { color: { argb: 'FF6B6B6B' } };
		ws.addRow([]);
		const header = ws.addRow(r.columns.map((c) => c.label));
		header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
		header.eachCell((cell) => (cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } }));
		for (const row of r.rows) ws.addRow(r.columns.map((c) => row[c.key]));
		r.columns.forEach((c, i) => {
			const col = ws.getColumn(i + 1);
			col.width = Math.min(40, Math.max(c.label.length + 2, ...r.rows.map((row) => String(row[c.key] ?? '').length + 2)));
			if (c.align === 'right') col.alignment = { horizontal: 'right' };
		});
		ws.views = [{ state: 'frozen', ySplit: 4 }];
		return Buffer.from(await wb.xlsx.writeBuffer());
	}

	toPdf(r: Report): Promise<Buffer> {
		if (r.generatedAt) return this.toDetailedPdf(r);
		return new Promise((resolve, reject) => {
			const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
			const chunks: Buffer[] = [];
			doc.on('data', (c: Buffer) => chunks.push(c));
			doc.on('end', () => resolve(Buffer.concat(chunks)));
			doc.on('error', reject);
			const width = doc.page.width - 72;
			const colW = width / r.columns.length;
			doc.font('Helvetica-Bold').fontSize(15).text(r.title);
			doc.font('Helvetica').fontSize(9).fillColor('#666').text(r.subtitle).moveDown(0.8).fillColor('#000');
			const drawHeader = () => {
				const y = doc.y;
				doc.rect(36, y - 2, width, 16).fill('#1f2937');
				doc.fillColor('#fff').font('Helvetica-Bold').fontSize(8);
				r.columns.forEach((c, i) => doc.text(c.label, 36 + i * colW + 3, y + 2, { width: colW - 6, align: c.align ?? 'left', lineBreak: false }));
				doc.fillColor('#000').font('Helvetica');
				doc.y = y + 18;
			};
			drawHeader();
			r.rows.forEach((row, idx) => {
				if (doc.y > doc.page.height - 50) {
					doc.addPage();
					drawHeader();
				}
				const y = doc.y;
				if (idx % 2 === 1) doc.rect(36, y - 2, width, 14).fill('#f3f4f6').fillColor('#000');
				doc.fontSize(8);
				r.columns.forEach((c, i) =>
					doc.text(String(row[c.key] ?? ''), 36 + i * colW + 3, y, { width: colW - 6, align: c.align ?? 'left', lineBreak: false, ellipsis: true }),
				);
				doc.y = y + 14;
			});
			if (!r.rows.length) doc.fontSize(10).text('No records for this period.');
			doc.end();
		});
	}

	/** Detailed layout for the employee-section exports: header, filters, summary tiles, titled tables, page numbers. */
	private toDetailedPdf(r: Report): Promise<Buffer> {
		return new Promise((resolve, reject) => {
			const M = 32;
			const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: M, bufferPages: true, info: { Title: r.title, Author: r.company ?? 'HRM Portal' } });
			const chunks: Buffer[] = [];
			doc.on('data', (c: Buffer) => chunks.push(c));
			doc.on('end', () => resolve(Buffer.concat(chunks)));
			doc.on('error', reject);
			const W = doc.page.width - M * 2;
			const bottom = doc.page.height - M - 18;
			const TONE = { good: { bg: '#e7f6ee', fg: '#13744a' }, bad: { bg: '#fdecea', fg: '#b8352a' }, neutral: { bg: '#eceff3', fg: '#1f2937' } };

			// Header
			doc.font('Helvetica-Bold').fontSize(9).fillColor('#6b7280').text((r.company ?? '').toUpperCase(), M, M, { characterSpacing: 0.6, lineBreak: false });
			doc.font('Helvetica').fontSize(8).fillColor('#6b7280').text(`Generated on ${r.generatedAt}`, M, M, { width: W, align: 'right', lineBreak: false });
			doc.font('Helvetica-Bold').fontSize(17).fillColor('#111827').text(r.title, M, M + 14, { lineBreak: false });
			let y = M + 40;
			if (r.meta?.length) {
				let x = M;
				for (const m of r.meta) {
					const label = `${m.label}: `;
					doc.font('Helvetica').fontSize(8.5).fillColor('#6b7280');
					const lw = doc.widthOfString(label);
					doc.font('Helvetica-Bold');
					const vw = doc.widthOfString(m.value);
					if (x + lw + vw > M + W && x > M) {
						x = M;
						y += 13;
					}
					doc.font('Helvetica').fillColor('#6b7280').text(label, x, y, { lineBreak: false });
					doc.font('Helvetica-Bold').fillColor('#111827').text(m.value, x + lw, y, { lineBreak: false });
					x += lw + vw + 18;
				}
				y += 15;
			}
			doc.moveTo(M, y).lineTo(M + W, y).lineWidth(0.7).strokeColor('#d1d5db').stroke();
			y += 10;

			// Summary tiles
			if (r.summary?.length) {
				const gap = 8;
				const tw = (W - gap * (r.summary.length - 1)) / r.summary.length;
				r.summary.forEach((t, i) => {
					const c = TONE[t.tone ?? 'neutral'];
					const x = M + i * (tw + gap);
					doc.roundedRect(x, y, tw, 40, 5).fill(c.bg);
					doc.font('Helvetica-Bold').fontSize(16).fillColor(c.fg).text(String(t.value), x + 10, y + 6, { width: tw - 20, lineBreak: false });
					doc.font('Helvetica').fontSize(7.5).fillColor(c.fg).text(t.label, x + 10, y + 26, { width: tw - 20, lineBreak: false, ellipsis: true });
				});
				y += 52;
			}

			const FS = 7.5;
			const PAD = 4;
			/** Break words that are wider than the cell (emails, long names) so they wrap instead of overflowing. */
			const fit = (text: string, w: number) =>
				text
					.split(' ')
					.map((word) => {
						if (doc.widthOfString(word) <= w) return word;
						const parts: string[] = [];
						let cur = '';
						for (const ch of word) {
							if (cur && doc.widthOfString(cur + ch) > w) {
								parts.push(cur);
								cur = ch;
							} else cur += ch;
						}
						return [...parts, cur].join(' ');
					})
					.join(' ');
			const table = (columns: ReportColumn[], rows: ReportRow[], emptyText: string) => {
				const total = columns.reduce((a, c) => a + (c.width ?? 1), 0);
				const widths = columns.map((c) => ((c.width ?? 1) / total) * W);
				const xs = widths.map((_, i) => M + widths.slice(0, i).reduce((a, b) => a + b, 0));
				/** Wrapped cell texts and the row height they need. */
				const measure = (cells: string[], font: string) => {
					doc.font(font).fontSize(FS);
					const texts = cells.map((t, i) => fit(t, widths[i] - PAD * 2));
					const h = Math.max(...texts.map((t, i) => doc.heightOfString(t, { width: widths[i] - PAD * 2 })));
					return { texts, h: Math.ceil(h) + 7 };
				};
				const draw = (texts: string[], color: string) => {
					doc.fillColor(color);
					columns.forEach((c, i) => doc.text(texts[i], xs[i] + PAD, y + 4, { width: widths[i] - PAD * 2, align: c.align ?? 'left' }));
				};
				const head = measure(columns.map((c) => c.label), 'Helvetica-Bold');
				const header = () => {
					doc.rect(M, y, W, head.h).fill('#1f2937');
					doc.font('Helvetica-Bold').fontSize(FS);
					draw(head.texts, '#ffffff');
					y += head.h;
				};
				if (y + head.h + 14 > bottom) {
					doc.addPage();
					y = M;
				}
				header();
				if (!rows.length) {
					doc.font('Helvetica').fontSize(8.5).fillColor('#6b7280').text(emptyText, M + PAD, y + 6, { lineBreak: false });
					y += 22;
					return;
				}
				rows.forEach((row, idx) => {
					const m = measure(columns.map((c) => String(row[c.key] ?? '')), 'Helvetica');
					if (y + m.h > bottom) {
						doc.addPage();
						y = M;
						header();
					}
					if (idx % 2 === 1) doc.rect(M, y, W, m.h).fill('#f1f3f5');
					doc.font('Helvetica').fontSize(FS);
					draw(m.texts, '#111827');
					y += m.h;
				});
				doc.moveTo(M, y).lineTo(M + W, y).lineWidth(0.5).strokeColor('#d1d5db').stroke();
				y += 6;
			};

			if (r.sections?.length) {
				for (const s of r.sections) {
					// Keep a section heading together with its table header and first row.
					if (y + 22 + 30 + 16 > bottom) {
						doc.addPage();
						y = M;
					}
					const c = TONE[s.tone ?? 'neutral'];
					doc.rect(M, y, 3, 14).fill(c.fg);
					doc.font('Helvetica-Bold').fontSize(11).fillColor(c.fg).text(s.title, M + 9, y + 2, { lineBreak: false });
					y += 22;
					table(s.columns, s.rows, s.emptyText ?? 'No records.');
					y += 10;
				}
			} else {
				table(r.columns, r.rows, 'No records match the selected filters.');
			}

			// Footer on every page, written last so "Page x of y" knows the total.
			const range = doc.bufferedPageRange();
			for (let i = 0; i < range.count; i++) {
				doc.switchToPage(range.start + i);
				doc.page.margins.bottom = 0;
				const fy = doc.page.height - M - 6;
				doc.font('Helvetica').fontSize(7.5).fillColor('#6b7280');
				doc.text(`${r.company ?? ''} · ${r.title} · Generated on ${r.generatedAt}`, M, fy, { width: W * 0.75, lineBreak: false, ellipsis: true });
				doc.text(`Page ${i + 1} of ${range.count}`, M, fy, { width: W, align: 'right', lineBreak: false });
			}
			doc.end();
		});
	}
}
