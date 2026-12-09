/**
 * Local demo data: a sample company with staff, offices, shifts, holidays, about six weeks of
 * attendance (including late arrivals, absences, rejected out-of-fence attempts, a correction and an
 * approved missed punch) and requests in every state.
 *
 *   npm run demo:seed -w apps/api              # only into an empty database
 *   npm run demo:seed -w apps/api -- --reset   # wipes the local database first
 *
 * For local demonstration only: refuses to run with NODE_ENV=production.
 */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';

for (const f of ['.env']) {
	try {
		process.loadEnvFile(f);
	} catch {
		/* optional */
	}
}
process.env.HRM_DISABLE_WORKER = '1';

import { NestFactory } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { DateTime } from 'luxon';
import { AppModule } from '../app.module';
import { AttendanceService } from '../attendance/attendance.service';
import { CalendarService } from '../attendance/calendar.service';
import { OUTSIDE_GEOFENCE_MESSAGE } from '../attendance/verification';
import { TenantService } from '../auth/tenant.service';
import { dateOnly, eachDate, localDate, localDateTime } from '../common/time';
import { PrismaService } from '../prisma/prisma.service';

export const DEMO_PASSWORD = 'Demo@12345';
const TZ = 'Asia/Kolkata';

/** Deterministic PRNG so every seed produces the same story. */
function rng(seed: number) {
	return () => {
		seed |= 0;
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
const rand = rng(20261209);
const between = (a: number, b: number) => Math.round(a + rand() * (b - a));
const chance = (p: number) => rand() < p;

/** A point roughly `meters` from (lat, lng) in a random direction. */
function offset(lat: number, lng: number, meters: number) {
	const angle = rand() * Math.PI * 2;
	const dLat = (meters * Math.cos(angle)) / 111_320;
	const dLng = (meters * Math.sin(angle)) / (111_320 * Math.cos((lat * Math.PI) / 180));
	return { latitude: lat + dLat, longitude: lng + dLng };
}

const STAFF: { first: string; last: string; gender: string; dept: string; desig: string; loc: 0 | 1; shift: 'General' | 'Morning'; joined: string; manager?: number }[] = [
	{ first: 'Ananya', last: 'Rao', gender: 'Female', dept: 'Operations', desig: 'Operations Manager', loc: 0, shift: 'General', joined: '2023-04-03' },
	{ first: 'Rahul', last: 'Verma', gender: 'Male', dept: 'Operations', desig: 'Executive', loc: 0, shift: 'General', joined: '2024-01-15', manager: 0 },
	{ first: 'Priya', last: 'Nair', gender: 'Female', dept: 'Operations', desig: 'Executive', loc: 0, shift: 'Morning', joined: '2024-06-10', manager: 0 },
	{ first: 'Arjun', last: 'Mehta', gender: 'Male', dept: 'Sales', desig: 'Sales Manager', loc: 0, shift: 'General', joined: '2022-11-01' },
	{ first: 'Sneha', last: 'Iyer', gender: 'Female', dept: 'Sales', desig: 'Sales Executive', loc: 0, shift: 'General', joined: '2024-03-04', manager: 3 },
	{ first: 'Vikram', last: 'Singh', gender: 'Male', dept: 'Sales', desig: 'Sales Executive', loc: 1, shift: 'General', joined: '2025-02-17', manager: 3 },
	{ first: 'Kavya', last: 'Reddy', gender: 'Female', dept: 'Finance', desig: 'Accountant', loc: 0, shift: 'General', joined: '2023-08-21' },
	{ first: 'Rohan', last: 'Das', gender: 'Male', dept: 'Finance', desig: 'Accounts Assistant', loc: 0, shift: 'General', joined: '2025-07-01', manager: 6 },
	{ first: 'Meera', last: 'Pillai', gender: 'Female', dept: 'Human Resources', desig: 'HR Executive', loc: 0, shift: 'General', joined: '2024-09-09' },
	{ first: 'Karthik', last: 'Subramanian', gender: 'Male', dept: 'IT', desig: 'IT Lead', loc: 1, shift: 'General', joined: '2023-01-09' },
	{ first: 'Divya', last: 'Krishnan', gender: 'Female', dept: 'IT', desig: 'Support Engineer', loc: 1, shift: 'Morning', joined: '2025-05-12', manager: 9 },
	{ first: 'Aditya', last: 'Kulkarni', gender: 'Male', dept: 'Operations', desig: 'Executive', loc: 1, shift: 'Morning', joined: '2024-12-02', manager: 0 },
	{ first: 'Pooja', last: 'Sharma', gender: 'Female', dept: 'Sales', desig: 'Sales Executive', loc: 0, shift: 'General', joined: '2026-11-16', manager: 3 },
	{ first: 'Nikhil', last: 'Joshi', gender: 'Male', dept: 'IT', desig: 'Support Engineer', loc: 0, shift: 'General', joined: '2025-10-06', manager: 9 },
];

async function main() {
	if (process.env.NODE_ENV === 'production') throw new Error('Demo data is for local use only (NODE_ENV=production).');
	const reset = process.argv.includes('--reset');
	const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
	const prisma = app.get(PrismaService);
	const attendance = app.get(AttendanceService);

	const existing = await prisma.tenant.count();
	if (existing && !reset) throw new Error('The database already has a company. Re-run with --reset to wipe it and load the demo.');
	if (reset) {
		const tables = await prisma.$queryRaw<{ tablename: string }[]>`
			SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
		await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`);
	}

	// Company + MD (same path as first-run setup)
	const { tenant, user: md } = await app.get(TenantService).setupCompany({
		companyName: 'Demo Industries Pvt Ltd',
		timezone: TZ,
		employeeCodePrefix: 'EMP',
		adminName: 'Suresh Kumar (MD)',
		email: 'md@demo.local',
		password: DEMO_PASSWORD,
	});
	const t = tenant.id;

	// Admin with limited permissions
	const hr = await prisma.user.create({
		data: { tenantId: t, email: 'hr@demo.local', name: 'Lakshmi Menon (HR Manager)', passwordHash: await bcrypt.hash(DEMO_PASSWORD, 12), role: 'ADMIN' },
	});
	const hrPerms = ['dashboard.view', 'employees.view', 'employees.create', 'employees.documents', 'attendance.view', 'requests.view', 'requests.leave.approve', 'requests.permission.approve', 'reports.view', 'reports.export'];
	await prisma.userPermission.createMany({ data: hrPerms.map((permission) => ({ userId: hr.id, permission, grantedBy: md.id })) });

	// Organisation
	const offices = [
		await prisma.officeLocation.create({ data: { tenantId: t, name: 'Head Office – Bengaluru', address: 'MG Road, Bengaluru 560001', latitude: 12.9716, longitude: 77.5946, radiusMeters: 150 } }),
		await prisma.officeLocation.create({ data: { tenantId: t, name: 'Chennai Branch', address: 'Anna Salai, Chennai 600002', latitude: 13.0604, longitude: 80.2496, radiusMeters: 120 } }),
	];
	const general = await prisma.shift.findFirstOrThrow({ where: { tenantId: t, name: 'General' } });
	const morning = await prisma.shift.create({ data: { tenantId: t, name: 'Morning', startTime: '07:00', endTime: '16:00', graceMinutes: 10, workDays: [1, 2, 3, 4, 5, 6] } });
	const shifts = { General: general, Morning: morning };
	const depts = new Map<string, string>();
	for (const name of ['Operations', 'Sales', 'Finance', 'Human Resources', 'IT']) depts.set(name, (await prisma.department.create({ data: { tenantId: t, name } })).id);
	const desigs = new Map<string, string>();
	for (const name of [...new Set(STAFF.map((s) => s.desig))]) desigs.set(name, (await prisma.designation.create({ data: { tenantId: t, name } })).id);
	for (const [date, name] of [
		['2026-11-24', 'Guru Nanak Jayanti'],
		['2026-12-25', 'Christmas'],
		['2027-01-01', 'New Year'],
		['2027-01-26', 'Republic Day'],
	])
		await prisma.holiday.create({ data: { tenantId: t, name, date: dateOnly(date) } });

	// Employees (codes allocated from the tenant sequence, as onboarding does)
	const portalHash = await bcrypt.hash(DEMO_PASSWORD, 12);
	const emps: { id: string; code: string; s: (typeof STAFF)[number]; device: string }[] = [];
	for (const [i, s] of STAFF.entries()) {
		const [seq] = await prisma.$queryRaw<{ employeeCodeSeq: number }[]>`
			UPDATE "Tenant" SET "employeeCodeSeq" = "employeeCodeSeq" + 1 WHERE id = ${t} RETURNING "employeeCodeSeq"`;
		const code = `EMP${String(seq.employeeCodeSeq).padStart(4, '0')}`;
		const e = await prisma.employee.create({
			data: {
				tenantId: t,
				employeeCode: code,
				aadhaarName: `${s.first} ${s.last}`,
				firstName: s.first,
				lastName: s.last,
				gender: s.gender,
				phone: `98450${String(10001 + i).slice(-5)}`,
				email: `${s.first.toLowerCase()}.${s.last.toLowerCase()}@demo.local`,
				city: s.loc === 0 ? 'Bengaluru' : 'Chennai',
				state: s.loc === 0 ? 'Karnataka' : 'Tamil Nadu',
				departmentId: depts.get(s.dept),
				designationId: desigs.get(s.desig),
				joiningDate: dateOnly(s.joined),
				reportingManagerId: s.manager != null ? emps[s.manager].id : null,
				shiftId: shifts[s.shift].id,
				officeLocationId: offices[s.loc].id,
				employmentType: i === 13 ? 'INTERN' : 'FULL_TIME',
				status: i === 7 ? 'ON_NOTICE' : 'ACTIVE',
				portalPasswordHash: portalHash,
				createdById: md.id,
			},
		});
		emps.push({ id: e.id, code, s, device: `demo-device-${i + 1}` });
	}

	const now = new Date();
	const today = localDate(now, TZ);
	const start = DateTime.fromISO(today, { zone: TZ }).minus({ months: 1 }).startOf('month').toISODate()!;
	const leaveTypes = new Map((await prisma.leaveType.findMany({ where: { tenantId: t } })).map((l) => [l.code, l.id]));
	const day = (offsetDays: number) => DateTime.fromISO(today, { zone: TZ }).plus({ days: offsetDays }).toISODate()!;

	// Requests. Approved leave must exist before attendance so those days show as leave.
	const req = (data: Omit<Prisma.EmployeeRequestUncheckedCreateInput, 'tenantId'>, actions: { step: number; action: string; by?: string; note?: string }[] = []) =>
		prisma.employeeRequest.create({
			data: { tenantId: t, ...data, actions: { create: actions.map((a) => ({ step: a.step, action: a.action, actorUserId: a.by ?? null, note: a.note ?? null })) } },
		});
	const approvedLeaves: [number, string, string, string, string][] = [
		[1, 'CL', `${start.slice(0, 8)}12`, `${start.slice(0, 8)}13`, 'Family function in hometown'],
		[4, 'SL', `${start.slice(0, 8)}19`, `${start.slice(0, 8)}19`, 'Fever, doctor advised rest'],
		[9, 'EL', day(-9), day(-8), 'Personal travel'],
		[6, 'CL', day(-3), day(-3), 'Bank and property registration work'],
	];
	for (const [i, code, from, to, reason] of approvedLeaves)
		await req(
			{ employeeId: emps[i].id, type: 'LEAVE', status: 'APPROVED', leaveTypeId: leaveTypes.get(code), fromDate: dateOnly(from), toDate: dateOnly(to), days: eachDate(from, to).length, reason, currentStep: 1 },
			[{ step: 0, action: 'APPROVED', by: hr.id, note: 'Approved. Please hand over pending work.' }],
		);
	await req({ employeeId: emps[5].id, type: 'LEAVE', status: 'REJECTED', leaveTypeId: leaveTypes.get('CL'), fromDate: dateOnly(day(-6)), toDate: dateOnly(day(-5)), days: 2, reason: 'Wedding of a friend' }, [
		{ step: 0, action: 'REJECTED', by: md.id, note: 'Quarter-end client visits scheduled. Please choose another date.' },
	]);
	await req({ employeeId: emps[2].id, type: 'LEAVE', status: 'PENDING', leaveTypeId: leaveTypes.get('EL'), fromDate: dateOnly(day(7)), toDate: dateOnly(day(9)), days: 3, reason: 'Sister’s wedding' });
	await req({ employeeId: emps[10].id, type: 'LEAVE', status: 'PENDING', leaveTypeId: leaveTypes.get('SL'), fromDate: dateOnly(day(1)), toDate: dateOnly(day(1)), days: 1, reason: 'Dental surgery appointment' });
	await req({ employeeId: emps[12].id, type: 'PERMISSION', status: 'PENDING', fromDate: dateOnly(day(1)), toDate: dateOnly(day(1)), fromTime: '15:00', toTime: '17:00', minutes: 120, reason: 'Child’s school parent–teacher meeting' });
	await req({ employeeId: emps[4].id, type: 'PERMISSION', status: 'APPROVED', fromDate: dateOnly(day(-2)), toDate: dateOnly(day(-2)), fromTime: '10:00', toTime: '11:30', minutes: 90, reason: 'Passport verification at police station', currentStep: 1 }, [
		{ step: 0, action: 'APPROVED', by: hr.id },
	]);

	// Attendance
	const holidays = await app.get(CalendarService).holidays(t, start, today);
	const leave = await app.get(CalendarService).leaveDates(t, start, today);
	const pendingMissed = { emp: 11, date: day(-1) };
	const missedApproved = { emp: 13, date: day(-4) };
	const correctionCase = { emp: 2, date: day(-2) };
	let events = 0;
	let days = 0;

	for (const [i, e] of emps.entries()) {
		const shift = shifts[e.s.shift];
		const office = offices[e.s.loc];
		const reliability = i === 5 ? 0.82 : i === 7 ? 0.88 : 0.96; // two staff with more absences
		const lateness = i === 1 || i === 11 ? 0.3 : 0.08;
		for (const date of eachDate(start, today)) {
			const kind = CalendarService.classify(date, { joiningDate: dateOnly(e.s.joined), shift }, holidays, leave.get(e.id));
			if (kind !== 'WORKDAY') continue;
			if (!chance(reliability) && date !== today) continue; // absent

			const shiftStart = localDateTime(date, shift.startTime, TZ);
			const shiftEnd = localDateTime(date, shift.endTime, TZ);
			const late = chance(lateness);
			const inAt = new Date(shiftStart.getTime() + (late ? between(12, 55) : between(-18, 8)) * 60_000);
			const outAt = new Date(shiftEnd.getTime() + between(-15, 50) * 60_000);
			if (inAt > now) continue; // shift has not started yet today

			const rows: Prisma.AttendanceEventCreateManyInput[] = [];
			const punch = (type: 'IN' | 'OUT', at: Date) => {
				const dist = chance(0.1) ? between(office.radiusMeters - 25, office.radiusMeters - 3) : between(4, 90);
				const acc = chance(0.1) ? between(45, 80) : between(6, 25);
				const flags: string[] = [];
				let confidence = 100;
				if (dist > office.radiusMeters - 30) (flags.push('NEAR_BOUNDARY'), (confidence -= 10));
				if (acc > 40) (flags.push('WEAK_ACCURACY'), (confidence -= 15));
				if (chance(0.35)) flags.push('OFFICE_NETWORK');
				rows.push({
					tenantId: t, employeeId: e.id, type, source: 'PORTAL', serverTime: at, effectiveTime: at, workDate: dateOnly(date), accepted: true,
					...offset(office.latitude, office.longitude, dist), accuracyMeters: acc, distanceMeters: dist, officeLocationId: office.id,
					confidence: Math.max(40, confidence), riskFlags: flags, deviceId: e.device, requestNonce: randomUUID(), ip: '49.207.' + between(1, 254) + '.' + between(1, 254), userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131 Mobile',
				});
			};
			// Occasionally an attempt from outside the fence is rejected first
			if (chance(0.05)) {
				const at = new Date(inAt.getTime() - between(2, 9) * 60_000);
				const dist = between(400, 2600);
				rows.push({
					tenantId: t, employeeId: e.id, type: 'IN', source: 'PORTAL', serverTime: at, effectiveTime: at, workDate: dateOnly(date), accepted: false, rejectReason: OUTSIDE_GEOFENCE_MESSAGE,
					...offset(office.latitude, office.longitude, dist), accuracyMeters: between(8, 30), distanceMeters: dist, officeLocationId: office.id,
					confidence: 0, riskFlags: ['OUTSIDE_GEOFENCE'], deviceId: e.device, requestNonce: randomUUID(), userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131 Mobile',
				});
			}
			const isMissedApproved = i === missedApproved.emp && date === missedApproved.date;
			if (!isMissedApproved) punch('IN', inAt);
			const forgotOut = (i === pendingMissed.emp && date === pendingMissed.date) || (i === correctionCase.emp && date === correctionCase.date) || (date !== today && chance(0.025));
			if (outAt <= now && !forgotOut) punch('OUT', outAt);
			if (isMissedApproved) {
				punch('OUT', outAt);
				const at = localDateTime(date, '09:25', TZ);
				const request = await req(
					{ employeeId: e.id, type: 'MISSED_PUNCH', status: 'APPROVED', punchType: 'IN', fromDate: dateOnly(date), toDate: dateOnly(date), fromTime: '09:25', reason: 'Phone battery was dead in the morning', currentStep: 1 },
					[{ step: 0, action: 'APPROVED', by: md.id, note: 'Verified with CCTV entry log.' }],
				);
				rows.push({ tenantId: t, employeeId: e.id, type: 'IN', source: 'MISSED_PUNCH', serverTime: new Date(outAt.getTime() + 3_600_000), effectiveTime: at, workDate: dateOnly(date), accepted: true, confidence: 100, requestId: request.id, actorUserId: md.id, note: 'Approved missed punch request' });
			}
			if (i === correctionCase.emp && date === correctionCase.date) {
				const at = localDateTime(date, '16:05', TZ);
				rows.push({ tenantId: t, employeeId: e.id, type: 'OUT', source: 'ADMIN_CORRECTION', serverTime: new Date(), effectiveTime: at, workDate: dateOnly(date), accepted: true, confidence: 100, actorUserId: md.id, note: 'Left with permission for a client site visit; OUT added by MD' });
			}
			await prisma.attendanceEvent.createMany({ data: rows });
			events += rows.length;
			await prisma.$transaction((tx) => attendance.recomputeDay(tx, t, e.id, date));
			days++;
		}
	}
	await req({ employeeId: emps[pendingMissed.emp].id, type: 'MISSED_PUNCH', status: 'PENDING', punchType: 'OUT', fromDate: dateOnly(pendingMissed.date), toDate: dateOnly(pendingMissed.date), fromTime: '16:10', reason: 'Forgot to mark OUT, left at 4:10 PM after shift' });

	// Delivery log samples (the real ones are created by the reminder scheduler)
	for (const [i, e] of emps.slice(0, 6).entries())
		await prisma.outboundMessage.create({
			data: {
				tenantId: t, channel: 'WHATSAPP', templateKey: 'ATTENDANCE_LINK', recipient: `+9198450${String(10001 + i).slice(-5)}`, employeeId: e.id,
				body: `Hi ${e.s.first}, your shift starts in 5 minutes. Mark attendance: (one-time link)`, status: i === 4 ? 'FAILED' : i % 2 ? 'READ' : 'DELIVERED',
				attempts: i === 4 ? 4 : 1, lastError: i === 4 ? 'Recipient phone number not on WhatsApp' : null, provider: 'demo', sentAt: i === 4 ? null : now, deliveredAt: i === 4 ? null : now,
			},
		});
	await prisma.notification.createMany({
		data: [
			{ tenantId: t, userId: md.id, title: 'New leave request', body: `${STAFF[2].first} ${STAFF[2].last} requested 3 days of Earned Leave.`, link: 'requests' },
			{ tenantId: t, userId: md.id, title: 'Missed punch request', body: `${STAFF[11].first} ${STAFF[11].last} asked to add an OUT for ${pendingMissed.date}.`, link: 'requests' },
			{ tenantId: t, userId: md.id, title: 'WhatsApp delivery failed', body: `Attendance link to ${STAFF[4].first} ${STAFF[4].last} failed after 4 attempts.`, link: 'messages' },
		],
	});
	await prisma.auditLog.create({ data: { tenantId: t, actorLabel: 'demo seed', action: 'demo.seed', entity: 'Tenant', entityId: t, after: { employees: emps.length, events, days } } });

	await app.close();
	console.log(`
Demo data loaded: ${emps.length} employees, ${events} punches over ${days} attendance days (${start} → ${today}).

  Admin sign-in      http://localhost:3000/login
    MD (Super Admin)   md@demo.local / ${DEMO_PASSWORD}
    HR (Admin)         hr@demo.local / ${DEMO_PASSWORD}   (limited permissions)

  Employee sign-in   http://localhost:3000/login  →  "Employee" tab   (or /${tenant.slug}/portal)
    any code EMP0001 … EMP${String(emps.length).padStart(4, '0')} / ${DEMO_PASSWORD}
`);
}

main().catch((e) => {
	console.error(e instanceof Error ? e.message : e);
	process.exit(1);
});
