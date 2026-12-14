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
}

export interface Report {
	title: string;
	subtitle: string;
	columns: ReportColumn[];
	rows: Record<string, string | number>[];
}

export const REPORT_TYPES = ['daily', 'weekly', 'monthly', 'employee', 'department', 'location', 'late', 'hours', 'leave', 'permission', 'missed-punch'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

const MAX_RANGE_DAYS = 93;
const hm = (min: number) => `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '-');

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
		const [days, holidays, leave] = await Promise.all([
			this.prisma.attendanceDay.findMany({ where: { tenantId, employeeId: { in: ids }, workDate: { gte: dateOnly(from), lte: dateOnly(to) } } }),
			this.calendar.holidays(tenantId, from, to),
			this.calendar.leaveDates(tenantId, from, to, ids),
		]);
		const dayMap = new Map(days.map((d) => [`${d.employeeId}|${isoOf(d.workDate)}`, d]));
		const rows: RegisterRow[] = [];
		for (const e of employees) {
			for (const date of dates) {
				const d = dayMap.get(`${e.id}|${date}`);
				const kind = CalendarService.classify(date, e, holidays, leave.get(e.id));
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

	async build(tenantId: string, type: ReportType, q: { from?: string; to?: string; date?: string; month?: string } & Filters): Promise<Report> {
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
		const tz = tenant.timezone;
		const today = localDate(new Date(), tz);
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
}
