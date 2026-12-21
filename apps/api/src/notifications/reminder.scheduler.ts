import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DateTime } from 'luxon';
import { AttendanceLinkService } from '../attendance/link.service';
import { CalendarService } from '../attendance/calendar.service';
import { localDate, localDateTime } from '../common/time';
import { PrismaService } from '../prisma/prisma.service';
import { resolveSettings } from '../settings/settings.schema';
import { NotificationsService } from './notifications.service';

/** '18:30' → '6:30 PM' for messages to employees. */
const clock12 = (t: string) => {
	const [h, m] = t.split(':').map(Number);
	return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

export interface ReminderWindow {
	kind: 'IN' | 'OUT';
	dueAt: Date;
	until: Date;
}

/**
 * Pure scheduling rule: an IN reminder is due from (shift start - N minutes) until the shift start;
 * an OUT reminder from the shift end for 30 minutes. Night shifts end on the next calendar day.
 */
export function reminderWindows(
	isoDate: string,
	shift: { startTime: string; endTime: string },
	tz: string,
	minutesBefore: number,
	sendOut: boolean,
): ReminderWindow[] {
	const start = localDateTime(isoDate, shift.startTime, tz);
	let end = localDateTime(isoDate, shift.endTime, tz);
	if (end <= start) end = new Date(end.getTime() + 24 * 3_600_000);
	const out: ReminderWindow[] = [{ kind: 'IN', dueAt: new Date(start.getTime() - minutesBefore * 60_000), until: start }];
	if (sendOut) out.push({ kind: 'OUT', dueAt: end, until: new Date(end.getTime() + 30 * 60_000) });
	return out;
}

@Injectable()
export class ReminderScheduler {
	private readonly log = new Logger('Reminders');
	private running = false;

	constructor(
		private readonly prisma: PrismaService,
		private readonly calendar: CalendarService,
		private readonly links: AttendanceLinkService,
		private readonly notifications: NotificationsService,
	) {}

	@Cron('*/30 * * * * *', { name: 'shift-reminders' })
	async tick() {
		if (this.running || process.env.HRM_DISABLE_WORKER === '1') return;
		this.running = true;
		try {
			await this.run(new Date());
		} catch (e) {
			this.log.error(`Reminder run failed: ${e}`);
		} finally {
			this.running = false;
		}
	}

	/** Queue every reminder that is due at `now`. Idempotent: dedupe keys stop double sends. */
	async run(now: Date): Promise<number> {
		let queued = 0;
		const tenants = await this.prisma.tenant.findMany();
		for (const tenant of tenants) {
			const settings = resolveSettings(tenant.settings);
			if (!settings.whatsapp.enabled) continue;
			const today = localDate(now, tenant.timezone);
			// Yesterday too: a night shift's OUT reminder falls on the next calendar day.
			const yesterday = DateTime.fromISO(today).minus({ days: 1 }).toISODate()!;
			const holidays = await this.calendar.holidays(tenant.id, yesterday, today);
			const leave = await this.calendar.leaveDates(tenant.id, yesterday, today);
			const weekOff = await this.calendar.weekOffDates(tenant.id, yesterday, today);
			const employees = await this.prisma.employee.findMany({
				where: { tenantId: tenant.id, status: { not: 'INACTIVE' }, shiftId: { not: null } },
				include: { shift: true },
			});
			for (const emp of employees) {
				for (const iso of [yesterday, today]) {
					if (CalendarService.classify(iso, emp, holidays, leave.get(emp.id), weekOff.get(emp.id)) !== 'WORKDAY') continue;
					for (const w of reminderWindows(
						iso,
						emp.shift!,
						tenant.timezone,
						settings.whatsapp.minutesBeforeShift,
						settings.whatsapp.sendOutReminder,
					)) {
						if (now < w.dueAt || now >= w.until) continue;
						const dedupeKey = `reminder:${w.kind}:${emp.id}:${iso}`;
						const exists = await this.prisma.outboundMessage.findUnique({ where: { dedupeKey } });
						if (exists) continue;
						const link = await this.links.create(tenant, emp.id, settings.whatsapp.linkTtlMinutes);
						const msg = await this.notifications.enqueue(
							tenant.id,
							'WHATSAPP',
							w.kind === 'IN' ? 'SHIFT_REMINDER' : 'OUT_REMINDER',
							emp.phone,
							{
								name: emp.firstName,
								company: tenant.name,
								shift_start: clock12(emp.shift!.startTime),
								shift_end: clock12(emp.shift!.endTime),
								link: link.url,
							},
							{ employeeId: emp.id, dedupeKey },
						);
						if (msg) queued++;
					}
				}
			}
		}
		if (queued) this.log.log(`Queued ${queued} shift reminder(s)`);
		return queued;
	}
}
