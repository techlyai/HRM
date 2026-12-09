import { DateTime } from 'luxon';

/** Calendar date (yyyy-MM-dd) of an instant in a timezone. */
export const localDate = (at: Date, tz: string) => DateTime.fromJSDate(at, { zone: tz }).toISODate()!;

/** A JS Date suitable for a Prisma @db.Date column from yyyy-MM-dd. */
export const dateOnly = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

export const isoOf = (d: Date) => d.toISOString().slice(0, 10);

/** Instant for a local wall-clock time on a local date. */
export function localDateTime(isoDate: string, hhmm: string, tz: string): Date {
	const [h, m] = hhmm.split(':').map(Number);
	return DateTime.fromISO(isoDate, { zone: tz }).set({ hour: h, minute: m, second: 0, millisecond: 0 }).toJSDate();
}

export const isoWeekday = (isoDate: string) => DateTime.fromISO(isoDate, { zone: 'utc' }).weekday;

export function eachDate(fromIso: string, toIso: string): string[] {
	const out: string[] = [];
	let d = DateTime.fromISO(fromIso, { zone: 'utc' });
	const end = DateTime.fromISO(toIso, { zone: 'utc' });
	while (d <= end && out.length < 1000) {
		out.push(d.toISODate()!);
		d = d.plus({ days: 1 });
	}
	return out;
}

export const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000));

export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const hhmmToMinutes = (v: string) => {
	const [h, m] = v.split(':').map(Number);
	return h * 60 + m;
};
