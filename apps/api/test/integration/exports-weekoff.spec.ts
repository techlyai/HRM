import { INestApplication } from '@nestjs/common';
import { DateTime } from 'luxon';
import { dateOnly, localDate } from '../../src/common/time';
import { ReminderScheduler } from '../../src/notifications/reminder.scheduler';
import { PrismaService } from '../../src/prisma/prisma.service';
import { agent, Agent, createApp, createEmployee, employeeSession, OFFICE, punchBody, registerTenant, resetDb, setupOrg } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
const TZ = 'Asia/Kolkata';
const today = () => localDate(new Date(), TZ);
const plus = (iso: string, n: number) => DateTime.fromISO(iso).plus({ days: n }).toISODate()!;
/** Monday of the week `n` weeks from now. */
const monday = (n: number) => DateTime.fromISO(today()).startOf('week').plus({ weeks: n }).toISODate()!;
/** A past working day (Mon-Sat) at least `minBack` days ago. */
function recentWorkday(minBack = 1) {
	for (let i = minBack; i < minBack + 7; i++) {
		const d = plus(today(), -i);
		if (DateTime.fromISO(d).weekday !== 7) return d;
	}
	throw new Error('no workday');
}

beforeAll(async () => {
	app = await createApp();
	prisma = app.get(PrismaService);
	await resetDb(app);
});
afterAll(async () => {
	await app.close();
});

async function adminWith(md: Agent, slug: string, email: string, permissions: string[]) {
	const res = await md.post('/api/admin/admins', { name: 'Manager Person', email, permissions });
	expect(res.status).toBe(201);
	const a = agent(app);
	await a.post('/api/public/login', { slug, email, password: res.body.temporaryPassword });
	return a;
}

type Row = Record<string, string | number>;
interface Section { heading?: { title: string; note: string }; title: string; columns: { key: string; label: string }[]; rows: Row[] }
interface ReportBody { title: string; columns: { key: string; label: string }[]; rows: Row[]; summary: { label: string; value: number }[]; meta: { label: string; value: string }[]; sections?: Section[]; generatedAt: string }
const tile = (r: ReportBody, label: string) => r.summary.find((s) => s.label === label)?.value;
/** Rows of every section whose title starts with `start` (the PDF has one such section per shop / branch). */
const section = (r: ReportBody, start: string) => {
	const found = r.sections!.filter((s) => s.title.startsWith(start));
	return { title: found.map((s) => s.title).join(' + '), columns: found[0].columns, rows: found.flatMap((s) => s.rows) };
};
const block = (r: ReportBody, branch: string, start: string) => {
	const i = r.sections!.findIndex((s) => s.heading?.title === branch);
	return r.sections!.slice(i, i + 2).find((s) => s.title.startsWith(start))!;
};

describe('Employee-section PDF exports', () => {
	let md: Agent;
	let tenantId: string;
	let org: Awaited<ReturnType<typeof setupOrg>>;
	let shopId: string;
	let anita: { id: string; employeeCode: string };
	let bala: { id: string; employeeCode: string };
	let chitra: { id: string; employeeCode: string };
	const past = recentWorkday(8);

	beforeAll(async () => {
		const t = await registerTenant(app, 'export-co');
		md = t.admin;
		tenantId = t.tenantId;
		org = await setupOrg(md);
		const shop = await md.post('/api/admin/org/locations', { name: 'Anna Nagar Shop', address: '2nd Avenue', latitude: 13.085, longitude: 80.2101, radiusMeters: 150, maxAccuracyMeters: 100 });
		expect(shop.status).toBe(201);
		shopId = shop.body.id;

		const a = await createEmployee(md, org, { firstName: 'Anita', lastName: 'Rao', email: 'anita@export.test' });
		const b = await createEmployee(md, org, { firstName: 'Bala', lastName: 'Kumar', officeLocationId: shopId });
		const c = await createEmployee(md, org, { firstName: 'Chitra', lastName: 'Devi' });
		anita = a.employee;
		bala = b.employee;
		chitra = c.employee;

		// Today: Anita checks in from the portal with GPS, Bala does nothing, Chitra is on approved leave.
		const emp = await employeeSession(app, 'export-co', anita.employeeCode, a.temporaryPassword);
		const punch = await emp.post('/api/portal/attendance/punch', punchBody('IN'));
		expect(punch.body.accepted).toBe(true);
		const cl = await prisma.leaveType.findFirstOrThrow({ where: { tenantId, code: 'CL' } });
		await prisma.employeeRequest.create({
			data: { tenantId, employeeId: chitra.id, type: 'LEAVE', status: 'APPROVED', leaveTypeId: cl.id, fromDate: dateOnly(today()), toDate: dateOnly(today()), days: 1 },
		});
		// A past working day: Bala's punches were added by an admin, so they carry no GPS.
		for (const [type, time] of [['IN', '09:30'], ['OUT', '18:30']] as const) {
			const r = await md.post('/api/admin/attendance/corrections', { employeeId: bala.id, date: past, time, type, reason: 'Backfill for export test' });
			expect(r.status).toBe(201);
		}
	});

	it('employee details: lists everyone with contact, branch, designation and status, and filters', async () => {
		const r: ReportBody = (await md.get('/api/admin/reports/employee-details')).body;
		expect(r.title).toBe('Employee details');
		expect(r.rows).toHaveLength(3);
		expect(r.generatedAt).toMatch(/\d{2} \w{3} \d{4}, \d{1,2}:\d{2} [AP]M \(Asia\/Kolkata\)/);
		const row = r.rows.find((x) => x.code === anita.employeeCode)!;
		expect(row).toMatchObject({ name: 'Anita Rao', email: 'anita@export.test', location: 'HQ', department: 'Operations', status: 'Active', type: 'Full time' });
		expect(String(row.phone)).toMatch(/^\+91\d{10}$/);
		expect(r.rows.find((x) => x.code === bala.employeeCode)!.location).toBe('Anna Nagar Shop');
		expect(tile(r, 'Total employees')).toBe(3);
		expect(tile(r, 'Active')).toBe(3);
		// Identity numbers never leave the system through this report.
		expect(JSON.stringify(r).toLowerCase()).not.toContain('aadhaar');

		const shopOnly: ReportBody = (await md.get(`/api/admin/reports/employee-details?officeLocationId=${shopId}`)).body;
		expect(shopOnly.rows.map((x) => x.code)).toEqual([bala.employeeCode]);
		expect(shopOnly.meta).toContainEqual({ label: 'Shop / branch', value: 'Anna Nagar Shop' });
		expect((await md.get('/api/admin/reports/employee-details?status=INACTIVE')).body.rows).toHaveLength(0);
		expect((await md.get('/api/admin/reports/employee-details?status=NOPE')).status).toBe(400);
	});

	it('normal attendance: one row per employee per day with times and status', async () => {
		const r: ReportBody = (await md.get(`/api/admin/reports/attendance?from=${today()}&to=${today()}`)).body;
		expect(r.title).toBe('Attendance report');
		expect(r.rows).toHaveLength(3);
		expect(r.columns.map((c) => c.label)).toEqual(expect.arrayContaining(['Employee ID', 'Employee name', 'Date', 'Shop / branch', 'Check-in', 'Check-out', 'Status']));
		const a = r.rows.find((x) => x.code === anita.employeeCode)!;
		expect(a.in).toMatch(/^\d{1,2}:\d{2} [AP]M$/);
		expect(a.out).toBe('-');
		expect(a.status).toBe('Checked in');
		expect(r.rows.find((x) => x.code === chitra.employeeCode)!.status).toBe('On leave');
		expect(tile(r, 'Total employees')).toBe(3);
		expect(tile(r, 'Checked in')).toBe(1);
		expect(tile(r, 'Not checked in')).toBe(2);

		const old: ReportBody = (await md.get(`/api/admin/reports/attendance?date=${past}`)).body;
		expect(old.rows.find((x) => x.code === bala.employeeCode)).toMatchObject({ in: '9:30 AM', out: '6:30 PM', worked: '9h 00m', status: 'Present' });
		expect(old.rows.find((x) => x.code === anita.employeeCode)!.status).toBe('Absent');
	});

	it('enhanced attendance: separates who checked in (branch, time, GPS) from who did not', async () => {
		const r: ReportBody = (await md.get(`/api/admin/reports/attendance-detailed?from=${today()}&to=${today()}`)).body;
		expect(r.title).toBe('Enhanced attendance report');
		const inS = section(r, 'Employees who checked in');
		const outS = section(r, 'Employees who did not check in');
		// One block per shop / branch, each with its own totals and its own two tables.
		expect(r.sections!.filter((s) => s.heading).map((s) => s.heading!.title)).toEqual(['Anna Nagar Shop', 'HQ']);
		expect(block(r, 'HQ', 'Employees who checked in').title).toBe('Employees who checked in (1)');
		expect(block(r, 'HQ', 'Employees who did not').title).toBe('Employees who did not check in (1)');
		expect(block(r, 'Anna Nagar Shop', 'Employees who checked in').rows).toHaveLength(0);
		expect(block(r, 'Anna Nagar Shop', 'Employees who did not').rows.map((x) => x.code)).toEqual([bala.employeeCode]);
		expect(r.sections!.find((s) => s.heading?.title === 'HQ')!.heading!.note).toMatch(/Employees 2 .* Checked in 1 .* Not checked in 1/);
		const summary = section(r, 'Shop / branch summary').rows;
		expect(summary.map((x) => x.branch)).toEqual(['Anna Nagar Shop', 'HQ', 'Total']);
		expect(summary[2]).toMatchObject({ employees: 3, in: 1, out: 2 });

		expect(inS.rows).toHaveLength(1);
		const a = inS.rows[0];
		expect(a).toMatchObject({ code: anita.employeeCode, name: 'Anita Rao', checkin: 'Checked in', location: 'HQ', source: 'Portal (GPS)' });
		expect(a.in).toMatch(/^\d{1,2}:\d{2}:\d{2} [AP]M$/);
		const [lat, lng] = String(a.gps).split(', ').map(Number);
		expect(lat).toBeCloseTo(OFFICE.latitude + 0.0002, 5);
		expect(lng).toBeCloseTo(OFFICE.longitude + 0.0001, 5);
		expect(a.place).toMatch(/^\d+ m from HQ$/);
		expect(a.accuracy).toMatch(/^\d+ m$/);

		expect(outS.rows.map((x) => x.code).sort()).toEqual([bala.employeeCode, chitra.employeeCode].sort());
		expect(outS.rows.every((x) => x.checkin === 'Not checked in')).toBe(true);
				expect(outS.rows.find((x) => x.code === chitra.employeeCode)!.reason).toBe('On approved leave');
		expect(['Absent', 'Shift not started yet', 'Week off']).toContain(outS.rows.find((x) => x.code === bala.employeeCode)!.reason);

		expect(tile(r, 'Total employees')).toBe(3);
		expect(tile(r, 'Checked in')).toBe(1);
		expect(tile(r, 'Not checked in')).toBe(2);
		// The flat table (CSV / Excel) carries both groups, each row labelled.
		expect(r.rows).toHaveLength(3);
		expect(r.rows.filter((x) => x.checkin === 'Checked in')).toHaveLength(1);
	});

	it('enhanced attendance: handles punches without GPS, branch filter, ranges and future days', async () => {
		const old: ReportBody = (await md.get(`/api/admin/reports/attendance-detailed?date=${past}`)).body;
		const b = section(old, 'Employees who checked in').rows[0];
		expect(b).toMatchObject({ code: bala.employeeCode, in: '9:30:00 AM', location: 'Anna Nagar Shop', gps: 'Not available', place: 'Not captured', accuracy: '-', source: 'Admin entry', late: 'On time', out: '6:30 PM' });
		expect(section(old, 'Employees who did not check in').rows.map((x) => x.reason)).toEqual(['Absent', 'Absent']);

		const shop: ReportBody = (await md.get(`/api/admin/reports/attendance-detailed?date=${past}&officeLocationId=${shopId}`)).body;
		expect(tile(shop, 'Total employees')).toBe(1);
		expect(section(shop, 'Employees who did not check in').rows).toHaveLength(0);
		expect(shop.meta).toContainEqual({ label: 'Shop / branch', value: 'Anna Nagar Shop' });

		// A range ending in the future: only days up to today are reported, and every employee-day is in exactly one group.
		const range: ReportBody = (await md.get(`/api/admin/reports/attendance-detailed?from=${past}&to=${plus(today(), 3)}`)).body;
		const days = DateTime.fromISO(today()).diff(DateTime.fromISO(past), 'days').days + 1;
		const inRows = section(range, 'Employees who checked in').rows.length;
		const outRows = section(range, 'Employees who did not check in').rows.length;
		expect(inRows).toBe(2);
		expect(inRows + outRows).toBe(days * 3);
		expect(tile(range, 'Check-ins (employee-days)')).toBe(2);
		const daily = section(range, 'Day-by-day summary');
		expect(daily.rows).toHaveLength(days);
		expect(daily.rows.reduce((n, x) => n + Number(x.in), 0)).toBe(2);
		expect(daily.rows.every((x) => Number(x.in) + Number(x.out) === 3)).toBe(true);

		// A voided check-in no longer counts as checked in.
		const ev = await prisma.attendanceEvent.findFirstOrThrow({ where: { employeeId: bala.id, type: 'IN', workDate: dateOnly(past) } });
		const out = await prisma.attendanceEvent.findFirstOrThrow({ where: { employeeId: bala.id, type: 'OUT', workDate: dateOnly(past) } });
		for (const e of [out, ev]) expect((await md.post(`/api/admin/attendance/events/${e.id}/void`, { reason: 'Entered by mistake' })).status).toBe(200);
		const after: ReportBody = (await md.get(`/api/admin/reports/attendance-detailed?date=${past}`)).body;
		expect(section(after, 'Employees who checked in').rows).toHaveLength(0);
		expect(tile(after, 'Not checked in')).toBe(3);

		expect((await md.get(`/api/admin/reports/attendance-detailed?from=${plus(today(), -120)}&to=${today()}`)).status).toBe(400);
		expect((await md.get(`/api/admin/reports/attendance-detailed?from=${today()}&to=${past}`)).status).toBe(400);
		expect((await md.get('/api/admin/reports/attendance-detailed?month=2026-13')).status).toBe(400);
		expect((await md.get('/api/admin/reports/attendance?from=not-a-date')).status).toBe(400);
		expect((await md.get('/api/admin/reports/attendance?officeLocationId=11111111-1111-4111-8111-111111111111')).status).toBe(400);
		const month: ReportBody = (await md.get(`/api/admin/reports/attendance?month=${today().slice(0, 7)}`)).body;
		expect(month.meta[0].label).toBe('Period');
	});

	it('downloads each report as a PDF, audits it, and refuses admins without export rights', async () => {
		const urls = ['employee-details?', `attendance?from=${past}&to=${today()}&`, `attendance-detailed?from=${past}&to=${today()}&`, `attendance-detailed?date=${today()}&`];
		for (const u of urls) {
			const res = await md.get(`/api/admin/reports/${u}format=pdf`).buffer(true).parse((r, cb) => {
				const chunks: Buffer[] = [];
				r.on('data', (c: Buffer) => chunks.push(c));
				r.on('end', () => cb(null, Buffer.concat(chunks)));
			});
			expect(res.status).toBe(200);
			expect(res.headers['content-type']).toContain('application/pdf');
			expect(res.headers['content-disposition']).toMatch(/attachment; filename="[\w-]+\.pdf"/);
			const pdf = res.body as Buffer;
			expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
			expect(pdf.subarray(-6).toString()).toContain('%%EOF');
			expect(pdf.length).toBeGreaterThan(1500);
		}
		const named = await md.get(`/api/admin/reports/attendance-detailed?from=${past}&to=${today()}&format=pdf`);
		expect(named.headers['content-disposition']).toContain(`attendance-detailed-${past}_to_${today()}.pdf`);
		// The other formats still work for the new reports.
		const csv = await md.get(`/api/admin/reports/attendance-detailed?date=${today()}&format=csv`);
		expect(csv.text).toContain('Not checked in');
		expect(csv.text).toContain('Anita Rao');
		expect(await prisma.auditLog.count({ where: { tenantId, action: 'report.export', entityId: 'attendance-detailed' } })).toBeGreaterThanOrEqual(3);

		const viewer = await adminWith(md, 'export-co', 'viewer@export.test', ['employees.view', 'reports.view']);
		expect((await viewer.get('/api/admin/reports/employee-details')).status).toBe(200);
		for (const u of urls) expect((await viewer.get(`/api/admin/reports/${u}format=pdf`)).status).toBe(403);
		const hr = await adminWith(md, 'export-co', 'hr@export.test', ['employees.view', 'attendance.view']);
		expect((await hr.get('/api/admin/reports/employee-details?format=pdf')).status).toBe(403);
		expect((await agent(app).get('/api/admin/reports/employee-details?format=pdf')).status).toBe(401);
		// An employee session cannot reach admin exports.
		const emp = await employeeSession(app, 'export-co', (await createEmployee(md, org)).employee.employeeCode, 'x').catch(() => null);
		expect(emp).toBeNull();

		// Existing reports keep their original PDF layout and are unaffected.
		const weekly = await md.get(`/api/admin/reports/weekly?from=${past}&to=${today()}&format=pdf`);
		expect(weekly.status).toBe(200);
		expect(weekly.headers['content-disposition']).toContain(`weekly-report-${past}.pdf`);
	});
});

describe('Week off requests', () => {
	let md: Agent;
	let slug: string;
	let tenantId: string;
	let org: Awaited<ReturnType<typeof setupOrg>>;

	beforeAll(async () => {
		const t = await registerTenant(app, 'weekoff-co');
		md = t.admin;
		slug = t.slug;
		tenantId = t.tenantId;
		org = await setupOrg(md);
	});

	async function newEmployee() {
		const { employee, temporaryPassword } = await createEmployee(md, org);
		return { employee, emp: await employeeSession(app, slug, employee.employeeCode, temporaryPassword) };
	}
	const statusOn = async (employeeId: string, date: string) => (await md.get(`/api/admin/reports/employee?employeeId=${employeeId}&from=${date}&to=${date}`)).body.rows[0].status;

	it('is offered in the portal and validates the date against shift, holidays, leave and the weekly limit', async () => {
		const { employee, emp } = await newEmployee();
		const me = (await emp.get('/api/portal/me')).body;
		expect(me.modules.weekOff).toMatchObject({ enabled: true, maxPerWeek: 1 });

		const tue = plus(monday(1), 1);
		const res = await emp.post('/api/portal/requests/week-off', { date: tue });
		expect(res.status).toBe(201);
		expect(res.body).toMatchObject({ type: 'WEEK_OFF', status: 'PENDING', days: 1 });
		expect(res.body.fromDate.slice(0, 10)).toBe(tue);
		expect(res.body.toDate.slice(0, 10)).toBe(tue);
		// Same date again, and a second day in the same Monday-Sunday week.
		expect((await emp.post('/api/portal/requests/week-off', { date: tue })).status).toBe(409);
		const limit = await emp.post('/api/portal/requests/week-off', { date: plus(monday(1), 2) });
		expect(limit.status).toBe(400);
		expect(limit.body.message).toMatch(/1 week off day\(s\) in a week/);
		// The following week is a new allowance.
		expect((await emp.post('/api/portal/requests/week-off', { date: plus(monday(2), 1) })).status).toBe(201);
		expect(await prisma.employeeRequest.count({ where: { employeeId: employee.id, type: 'WEEK_OFF' } })).toBe(2);

		// Sunday is already the shift's weekly off; a holiday is already off.
		const sunday = await emp.post('/api/portal/requests/week-off', { date: plus(monday(3), 6) });
		expect(sunday.status).toBe(400);
		expect(sunday.body.message).toMatch(/already your weekly off/);
		await md.post('/api/admin/org/holidays', { name: 'Founders Day', date: plus(monday(3), 3) });
		expect((await emp.post('/api/portal/requests/week-off', { date: plus(monday(3), 3) })).status).toBe(400);
		// A day that already has leave applied.
		const cl = (await emp.get('/api/portal/leave/balances')).body.find((b: { code: string }) => b.code === 'CL');
		const fri = plus(monday(3), 4);
		expect((await emp.post('/api/portal/requests/leave', { leaveTypeId: cl.id, fromDate: fri, toDate: fri, reason: 'Family function' })).status).toBe(201);
		expect((await emp.post('/api/portal/requests/week-off', { date: fri })).status).toBe(409);
		// Too far back, too far ahead, malformed.
		expect((await emp.post('/api/portal/requests/week-off', { date: plus(today(), -30) })).status).toBe(400);
		expect((await emp.post('/api/portal/requests/week-off', { date: plus(today(), 90) })).status).toBe(400);
		expect((await emp.post('/api/portal/requests/week-off', { date: '2026-02-30' })).status).toBe(400);
		expect((await emp.post('/api/portal/requests/week-off', {})).status).toBe(400);

		// Listed under the employee's own requests, and cancellable while pending.
		const mine = (await emp.get('/api/portal/requests/week-off')).body;
		expect(mine).toHaveLength(2);
		expect((await emp.post(`/api/portal/requests/${res.body.id}/cancel`)).status).toBe(200);
		expect((await emp.post('/api/portal/requests/week-off', { date: plus(monday(1), 2) })).status).toBe(201);
	});

	it('shows as a week off in attendance only after approval, with its own approve permission', async () => {
		const { employee, emp } = await newEmployee();
		const date = recentWorkday(1);
		expect(await statusOn(employee.id, date)).toBe('ABSENT');
		const req = await emp.post('/api/portal/requests/week-off', { date, reason: 'Took my off on this day' });
		expect(req.status).toBe(201);
		expect(await statusOn(employee.id, date)).toBe('ABSENT'); // pending changes nothing

		const leaveOnly = await adminWith(md, slug, 'leave@weekoff.test', ['requests.view', 'requests.leave.approve']);
		expect((await leaveOnly.post(`/api/admin/requests/${req.body.id}/decision`, { action: 'APPROVE' })).status).toBe(403);
		const approver = await adminWith(md, slug, 'off@weekoff.test', ['requests.view', 'requests.week_off.approve']);
		const listed = (await approver.get('/api/admin/requests?type=WEEK_OFF&status=PENDING&mine=1')).body;
		expect(listed.map((r: { id: string }) => r.id)).toContain(req.body.id);
		const decided = await approver.post(`/api/admin/requests/${req.body.id}/decision`, { action: 'APPROVE', note: 'Enjoy' });
		expect(decided.body.status).toBe('APPROVED');
		expect((await approver.post(`/api/admin/requests/${req.body.id}/decision`, { action: 'APPROVE' })).status).toBe(409);

		expect(await statusOn(employee.id, date)).toBe('WEEKLY OFF');
		// Reflected everywhere the day is shown, without writing an attendance row.
		const register = (await md.get(`/api/admin/attendance/register?date=${date}`)).body.rows.find((r: { employeeId: string }) => r.employeeId === employee.id);
		expect(register.status).toBe('WEEKLY_OFF');
		const history = (await emp.get(`/api/portal/attendance/history?from=${date}&to=${date}`)).body;
		expect(history.days[0]).toMatchObject({ date, status: 'WEEKLY_OFF' });
		const monthly = (await emp.get(`/api/portal/attendance/monthly?month=${date.slice(0, 7)}`)).body;
		expect(monthly.days.find((d: { date: string }) => d.date === date).status).toBe('WEEKLY_OFF');
		const detailed = (await md.get(`/api/admin/reports/attendance-detailed?date=${date}&employeeId=${employee.id}`)).body;
		expect(section(detailed, 'Employees who did not').rows[0]).toMatchObject({ checkin: 'Not checked in', reason: 'Week off' });
		expect(await prisma.attendanceDay.count({ where: { employeeId: employee.id } })).toBe(0);
		expect(await prisma.attendanceEvent.count({ where: { employeeId: employee.id } })).toBe(0);
		expect(await prisma.notification.count({ where: { employeeId: employee.id, title: 'Your week off request was approved' } })).toBe(1);
		expect(await prisma.auditLog.count({ where: { tenantId, action: 'request.approve', entityId: req.body.id } })).toBe(1);
	});

	it('rejection leaves the day absent, and a day with a check-in cannot become a week off', async () => {
		const { employee, emp } = await newEmployee();
		const date = recentWorkday(1);
		const req = await emp.post('/api/portal/requests/week-off', { date });
		const decided = await md.post(`/api/admin/requests/${req.body.id}/decision`, { action: 'REJECT', note: 'Short staffed' });
		expect(decided.body.status).toBe('REJECTED');
		expect(await statusOn(employee.id, date)).toBe('ABSENT');
		// A rejected request frees the week for another try.
		expect((await emp.post('/api/portal/requests/week-off', { date })).status).toBe(201);

		const worked = await newEmployee();
		const day = recentWorkday(2);
		await md.post('/api/admin/attendance/corrections', { employeeId: worked.employee.id, date: day, time: '09:30', type: 'IN', reason: 'Backfill for week off test' });
		const clash = await worked.emp.post('/api/portal/requests/week-off', { date: day });
		expect(clash.status).toBe(409);
		expect(clash.body.message).toMatch(/already checked in/);
		expect(await prisma.employeeRequest.count({ where: { employeeId: worked.employee.id } })).toBe(0);

		// If the employee works on an approved week off, the punch decides the day: one status, never two.
		const off = await newEmployee();
		const d = recentWorkday(3);
		const r = await off.emp.post('/api/portal/requests/week-off', { date: d });
		await md.post(`/api/admin/requests/${r.body.id}/decision`, { action: 'APPROVE' });
		expect(await statusOn(off.employee.id, d)).toBe('WEEKLY OFF');
		for (const [type, time] of [['IN', '09:30'], ['OUT', '18:30']] as const) await md.post('/api/admin/attendance/corrections', { employeeId: off.employee.id, date: d, time, type, reason: 'Came in on week off' });
		expect(await statusOn(off.employee.id, d)).toBe('PRESENT');
		expect(await prisma.attendanceDay.count({ where: { employeeId: off.employee.id, workDate: dateOnly(d) } })).toBe(1);
	});

	it('two submissions at once create a single request', async () => {
		const { employee, emp } = await newEmployee();
		const date = plus(monday(1), 3);
		const results = await Promise.all([1, 2, 3].map(() => emp.post('/api/portal/requests/week-off', { date })));
		expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
		expect(await prisma.employeeRequest.count({ where: { employeeId: employee.id, type: 'WEEK_OFF' } })).toBe(1);
	});

	it('is not charged as leave, sends no shift reminder, and respects the module switch and settings', async () => {
		const { employee, emp } = await newEmployee();
		// Approved week off on Tuesday of a future week; leave Monday-Wednesday then costs 2 days, not 3.
		const mon = monday(4);
		const tue = plus(mon, 1);
		const off = await emp.post('/api/portal/requests/week-off', { date: tue });
		const cl = (await emp.get('/api/portal/leave/balances')).body.find((b: { code: string }) => b.code === 'CL');
		const blocked = await emp.post('/api/portal/requests/leave', { leaveTypeId: cl.id, fromDate: mon, toDate: plus(mon, 2), reason: 'Trip' });
		expect(blocked.status).toBe(409); // week off still waiting for a decision
		await md.post(`/api/admin/requests/${off.body.id}/decision`, { action: 'APPROVE' });
		const leave = await emp.post('/api/portal/requests/leave', { leaveTypeId: cl.id, fromDate: mon, toDate: plus(mon, 2), reason: 'Trip' });
		expect(leave.status).toBe(201);
		expect(leave.body.days).toBe(2);
		await md.post(`/api/admin/requests/${leave.body.id}/decision`, { action: 'APPROVE' });

		// No WhatsApp reminder on the approved week off; the next working day still gets one.
		const scheduler = app.get(ReminderScheduler);
		await scheduler.run(DateTime.fromISO(`${tue}T09:27`, { zone: TZ }).toJSDate());
		expect(await prisma.outboundMessage.count({ where: { employeeId: employee.id, templateKey: 'SHIFT_REMINDER' } })).toBe(0);
		await scheduler.run(DateTime.fromISO(`${plus(mon, 3)}T09:27`, { zone: TZ }).toJSDate());
		expect(await prisma.outboundMessage.count({ where: { employeeId: employee.id, templateKey: 'SHIFT_REMINDER' } })).toBe(1);

		// Policy: two per week allowed, reason required, then the module switched off.
		const settings = (await md.get('/api/admin/settings')).body;
		expect(settings.modules.weekOff).toMatchObject({ enabled: true, maxPerWeek: 1, approvalSteps: ['ADMIN'] });
		settings.modules.weekOff.maxPerWeek = 2;
		settings.modules.weekOff.fields.reason.required = true;
		expect((await md.put('/api/admin/settings', settings)).status).toBe(200);
		const other = await newEmployee();
		const week = monday(5);
		expect((await other.emp.post('/api/portal/requests/week-off', { date: week })).status).toBe(400); // reason now required
		expect((await other.emp.post('/api/portal/requests/week-off', { date: week, reason: 'Festival at home' })).status).toBe(201);
		expect((await other.emp.post('/api/portal/requests/week-off', { date: plus(week, 1), reason: 'Travel back' })).status).toBe(201);
		expect((await other.emp.post('/api/portal/requests/week-off', { date: plus(week, 2), reason: 'One more' })).status).toBe(400);

		settings.modules.weekOff.enabled = false;
		await md.put('/api/admin/settings', settings);
		expect((await other.emp.post('/api/portal/requests/week-off', { date: monday(6), reason: 'x' })).status).toBe(403);
		expect((await other.emp.get('/api/portal/me')).body.modules.weekOff.enabled).toBe(false);
		const dash = (await md.get('/api/admin/dashboard')).body;
		expect(dash.totals.pendingWeekOff).toBe(await prisma.employeeRequest.count({ where: { tenantId, type: 'WEEK_OFF', status: 'PENDING' } }));
		expect(dash.totals.pendingWeekOff).toBeGreaterThanOrEqual(2);
	});
});
