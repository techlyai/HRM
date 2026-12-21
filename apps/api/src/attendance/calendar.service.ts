import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { dateOnly, eachDate, isoOf, isoWeekday } from '../common/time';

export type ExpectedKind = 'WORKDAY' | 'HOLIDAY' | 'WEEKLY_OFF' | 'ON_LEAVE' | 'NOT_EMPLOYED';

/** Answers "was this employee expected to work on this date?" for attendance, reports and reminders. */
@Injectable()
export class CalendarService {
	constructor(private readonly prisma: PrismaService) {}

	async holidays(tenantId: string, from: string, to: string): Promise<Map<string, string>> {
		const rows = await this.prisma.holiday.findMany({
			where: { tenantId, optional: false, date: { gte: dateOnly(from), lte: dateOnly(to) } },
		});
		return new Map(rows.map((h) => [isoOf(h.date), h.name]));
	}

	/** Approved leave dates per employee. */
	leaveDates(tenantId: string, from: string, to: string, employeeIds?: string[]): Promise<Map<string, Set<string>>> {
		return this.approvedDates('LEAVE', tenantId, from, to, employeeIds);
	}

	/** Approved week off dates per employee (extra days off on top of the shift's fixed weekly off). */
	weekOffDates(tenantId: string, from: string, to: string, employeeIds?: string[]): Promise<Map<string, Set<string>>> {
		return this.approvedDates('WEEK_OFF', tenantId, from, to, employeeIds);
	}

	private async approvedDates(type: 'LEAVE' | 'WEEK_OFF', tenantId: string, from: string, to: string, employeeIds?: string[]): Promise<Map<string, Set<string>>> {
		const rows = await this.prisma.employeeRequest.findMany({
			where: {
				tenantId,
				type,
				status: 'APPROVED',
				fromDate: { lte: dateOnly(to) },
				toDate: { gte: dateOnly(from) },
				...(employeeIds ? { employeeId: { in: employeeIds } } : {}),
			},
			select: { employeeId: true, fromDate: true, toDate: true },
		});
		const map = new Map<string, Set<string>>();
		for (const r of rows) {
			const set = map.get(r.employeeId) ?? new Set<string>();
			for (const d of eachDate(isoOf(r.fromDate), isoOf(r.toDate))) if (d >= from && d <= to) set.add(d);
			map.set(r.employeeId, set);
		}
		return map;
	}

	static classify(
		iso: string,
		emp: { joiningDate: Date; shift?: { workDays: number[] } | null },
		holidays: Map<string, string>,
		leave: Set<string> | undefined,
		weekOff?: Set<string>,
	): ExpectedKind {
		if (iso < isoOf(emp.joiningDate)) return 'NOT_EMPLOYED';
		// An approved week off is a non-working day, so it is not charged as leave even inside a leave period.
		if (weekOff?.has(iso)) return 'WEEKLY_OFF';
		if (leave?.has(iso)) return 'ON_LEAVE';
		if (holidays.has(iso)) return 'HOLIDAY';
		const workDays = emp.shift?.workDays ?? [1, 2, 3, 4, 5, 6];
		if (!workDays.includes(isoWeekday(iso))) return 'WEEKLY_OFF';
		return 'WORKDAY';
	}

	/** Number of working days in a range for leave accounting (weekly offs and holidays excluded). */
	static workingDays(
		from: string,
		to: string,
		workDays: number[],
		holidays: Map<string, string>,
	): number {
		return eachDate(from, to).filter((d) => workDays.includes(isoWeekday(d)) && !holidays.has(d)).length;
	}
}
