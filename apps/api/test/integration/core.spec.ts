import { INestApplication } from '@nestjs/common';
import { AttendanceLinkService } from '../../src/attendance/link.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import {
	agent,
	Agent,
	createApp,
	createEmployee,
	employeeSession,
	OFFICE,
	punchBody,
	registerTenant,
	resetDb,
	setupOrg,
} from './helpers';

let app: INestApplication;
let prisma: PrismaService;

beforeAll(async () => {
	app = await createApp();
	prisma = app.get(PrismaService);
	await resetDb(app);
});
afterAll(async () => {
	await app.close();
});

describe('Company setup & data isolation', () => {
	it('sets the company up once, then refuses further setup and there is no public registration', async () => {
		await resetDb(app);
		const before = await agent(app).get('/api/public/setup');
		expect(before.body).toEqual({ configured: false, company: null });
		const md = agent(app);
		const body = { companyName: 'Acme Industries', timezone: 'Asia/Kolkata', adminName: 'Managing Director', email: 'md@acme.test', password: 'Str0ngPassw0rd!' };
		const first = await md.post('/api/public/setup', body);
		expect(first.status).toBe(201);
		expect(first.body.tenant.slug).toBe('acme-industries');
		const me = await md.get('/api/admin/me');
		expect(me.body.isSuper).toBe(true);
		const again = await agent(app).post('/api/public/setup', { ...body, email: 'intruder@x.test' });
		expect(again.status).toBe(409);
		expect((await agent(app).get('/api/public/setup')).body.configured).toBe(true);
		expect((await agent(app).post('/api/public/register', body)).status).toBe(404);
		// Sign-in needs only email + password
		const login = await agent(app).post('/api/public/login', { email: 'md@acme.test', password: 'Str0ngPassw0rd!' });
		expect(login.status).toBe(200);
		expect(login.body.tenant.slug).toBe('acme-industries');
	});

	it('serialises concurrent setup attempts so only one succeeds', async () => {
		await resetDb(app);
		const mk = (i: number) =>
			agent(app).post('/api/public/setup', { companyName: `Race ${i} Co`, timezone: 'UTC', adminName: 'Owner Name', email: `o${i}@race.test`, password: 'Str0ngPassw0rd!' });
		const results = await Promise.all([mk(1), mk(2), mk(3)]);
		expect(results.filter((r) => r.status === 201)).toHaveLength(1);
		expect(results.filter((r) => r.status === 409)).toHaveLength(2);
	});

	it("never lets one business read another business's data", async () => {
		const a = await registerTenant(app, 'tenant-a');
		const b = await registerTenant(app, 'tenant-b');
		const org = await setupOrg(a.admin);
		const { employee } = await createEmployee(a.admin, org);
		expect((await a.admin.get(`/api/admin/employees/${employee.id}`)).status).toBe(200);
		expect((await b.admin.get(`/api/admin/employees/${employee.id}`)).status).toBe(404);
		const list = await b.admin.get('/api/admin/employees');
		expect(list.body.total).toBe(0);
		// Tenant B cannot assign tenant A's location to its own employee
		const bOrg = await setupOrg(b.admin);
		const cross = await b.admin.post('/api/admin/employees', {
			aadhaarName: 'Xavier Test', firstName: 'Xavier', phone: '9111111111', joiningDate: '2024-01-01', officeLocationId: org.locationId, shiftId: bOrg.shiftId,
		});
		expect(cross.status).toBe(400);
	});

	it('logs in with the workspace + email and rejects wrong credentials', async () => {
		await registerTenant(app, 'login-co');
		const ok = await agent(app).post('/api/public/login', { slug: 'login-co', email: 'md@login-co.test', password: 'Str0ngPassw0rd!' });
		expect(ok.status).toBe(200);
		const wrongTenant = await agent(app).post('/api/public/login', { slug: 'acme', email: 'md@login-co.test', password: 'Str0ngPassw0rd!' });
		expect(wrongTenant.status).toBe(401);
		const wrongPw = await agent(app).post('/api/public/login', { slug: 'login-co', email: 'md@login-co.test', password: 'nope' });
		expect(wrongPw.status).toBe(401);
	});
});

describe('Security & data access restrictions', () => {
	it('protects every admin API and requires the CSRF client header', async () => {
		const anon = agent(app);
		for (const url of ['/api/admin/employees', '/api/admin/dashboard', '/api/admin/audit', '/api/admin/settings', '/api/admin/reports/daily']) {
			expect((await anon.get(url)).status).toBe(401);
		}
		const { admin } = await registerTenant(app, 'csrf-co');
		const noHeader = await admin.raw.post('/api/admin/org/departments').send({ name: 'X' });
		expect(noHeader.status).toBe(403);
	});

	it('keeps attendance history and the audit log append-only at the database level', async () => {
		const { admin, slug } = await registerTenant(app, 'immutable-co');
		const org = await setupOrg(admin);
		const { employee, temporaryPassword } = await createEmployee(admin, org);
		const emp = await employeeSession(app, slug, employee.employeeCode, temporaryPassword);
		await emp.post('/api/portal/attendance/punch', punchBody('IN'));
		const ev = await prisma.attendanceEvent.findFirstOrThrow({ where: { employeeId: employee.id } });
		await expect(prisma.attendanceEvent.update({ where: { id: ev.id }, data: { accepted: false } })).rejects.toThrow(/append-only/);
		await expect(prisma.attendanceEvent.delete({ where: { id: ev.id } })).rejects.toThrow(/append-only/);
		const log = await prisma.auditLog.findFirstOrThrow();
		await expect(prisma.auditLog.delete({ where: { id: log.id } })).rejects.toThrow(/append-only/);
	});

	it('rejects disguised uploads and tampered document links', async () => {
		const { admin } = await registerTenant(app, 'docs-co');
		const org = await setupOrg(admin);
		const { employee } = await createEmployee(admin, org);
		const fake = await admin.raw
			.post(`/api/admin/employees/${employee.id}/documents`)
			.set('X-HRM-Client', '1')
			.field('docType', 'PAN')
			.attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'pan.pdf', contentType: 'application/pdf' });
		expect(fake.status).toBe(400);
		const real = await admin.raw
			.post(`/api/admin/employees/${employee.id}/documents`)
			.set('X-HRM-Client', '1')
			.field('docType', 'PAN')
			.attach('file', Buffer.from('%PDF-1.4\n%test\n'), { filename: 'pan.pdf', contentType: 'application/pdf' });
		expect(real.status).toBe(201);
		const link = await admin.get(`/api/admin/employees/${employee.id}/documents/${real.body.id}/url`);
		expect(link.body.url).toMatch(/^\/api\/public\/files\?/);
		const okDownload = await agent(app).get(link.body.url);
		expect(okDownload.status).toBe(200);
		expect(okDownload.headers['content-disposition']).toMatch(/attachment/);
		const tampered = await agent(app).get(link.body.url.replace(/sig=[^&]+/, 'sig=AAAA'));
		expect(tampered.status).toBe(403);
		expect(await prisma.auditLog.count({ where: { action: 'employee.document.access' } })).toBeGreaterThan(0);
	});
});

describe('Role & permission validation', () => {
	let md: Agent;
	let org: Awaited<ReturnType<typeof setupOrg>>;

	beforeAll(async () => {
		const t = await registerTenant(app, 'rbac-co');
		md = t.admin;
		org = await setupOrg(md);
	});

	async function adminWith(permissions: string[], email: string) {
		const res = await md.post('/api/admin/admins', { name: 'Manager One', email, permissions });
		expect(res.status).toBe(201);
		const a = agent(app);
		const login = await a.post('/api/public/login', { slug: 'rbac-co', email, password: res.body.temporaryPassword });
		expect(login.status).toBe(200);
		return { a, id: res.body.id as string };
	}

	it('gives a Manager only the permissions explicitly assigned', async () => {
		const { a } = await adminWith(['employees.view'], 'viewer@rbac.test');
		expect((await a.get('/api/admin/employees')).status).toBe(200);
		expect((await a.post('/api/admin/employees', { aadhaarName: 'Xavier Test', firstName: 'Xavier', phone: '9222222222', joiningDate: '2024-01-01' })).status).toBe(403);
		expect((await a.get('/api/admin/reports/daily')).status).toBe(403);
		expect((await a.get('/api/admin/dashboard')).status).toBe(403);
	});

	it('keeps Super Admin-only areas closed to every Manager', async () => {
		const { a } = await adminWith(['employees.view', 'employees.create', 'org.manage', 'reports.view', 'reports.export'], 'power@rbac.test');
		expect((await a.get('/api/admin/admins')).status).toBe(403);
		expect((await a.get('/api/admin/audit')).status).toBe(403);
		expect((await a.put('/api/admin/settings', {})).status).toBe(403);
		expect((await a.post('/api/admin/org/locations', { name: 'X', latitude: 1, longitude: 1, radiusMeters: 100, maxAccuracyMeters: 50 })).status).toBe(403);
		expect((await a.post('/api/admin/admins', { name: 'Esc Alate', email: 'e@x.test', permissions: [] })).status).toBe(403);
	});

	it('lets a permitted Manager onboard, and applies permission changes and revocation immediately', async () => {
		const { a, id } = await adminWith(['employees.create', 'employees.view'], 'hr@rbac.test');
		const ok = await a.post('/api/admin/employees', {
			aadhaarName: 'New Hire', firstName: 'New', phone: '9333333333', joiningDate: '2024-01-01', shiftId: org.shiftId, officeLocationId: org.locationId,
		});
		expect(ok.status).toBe(201);
		await md.put(`/api/admin/admins/${id}/permissions`, { permissions: ['employees.view'] });
		expect((await a.post('/api/admin/employees', { aadhaarName: 'Xavier Test', firstName: 'Xavier', phone: '9444444444', joiningDate: '2024-01-01' })).status).toBe(403);
		await md.patch(`/api/admin/admins/${id}`, { isActive: false });
		expect((await a.get('/api/admin/employees')).status).toBe(401);
		const audit = await md.get('/api/admin/audit');
		const actions = audit.body.map((x: { action: string }) => x.action);
		expect(actions).toEqual(expect.arrayContaining(['admin.create', 'admin.permissions.set', 'admin.revoke', 'employee.create']));
	});

	it('lets the MD correct their own name, audited', async () => {
		const before = (await md.get('/api/admin/me')).body.user.name;
		expect((await md.patch('/api/admin/me', { name: 'Tharik Ali' })).status).toBe(200);
		expect((await md.get('/api/admin/me')).body.user.name).toBe('Tharik Ali');
		expect((await md.patch('/api/admin/me', { name: 'A' })).status).toBe(400);
		const audit = (await md.get('/api/admin/audit')).body.find((x: { action: string }) => x.action === 'admin.profile.update');
		expect(audit).toBeTruthy();
		await md.patch('/api/admin/me', { name: before });
	});

	it('rejects unknown permission names (no hardcoded or invented permissions)', async () => {
		const res = await md.post('/api/admin/admins', { name: 'Bad Perm', email: 'bad@rbac.test', permissions: ['everything'] });
		expect(res.status).toBe(400);
	});
});

describe('Employee onboarding & unique codes', () => {
	let md: Agent;
	let org: Awaited<ReturnType<typeof setupOrg>>;
	let tenantId: string;

	beforeAll(async () => {
		const t = await registerTenant(app, 'onboard-co');
		md = t.admin;
		tenantId = t.tenantId;
		org = await setupOrg(md);
	});

	it('creates an employee with an auto code, encrypted Aadhaar and a portal login', async () => {
		const res = await createEmployee(md, org, { aadhaarNumber: '2341 2341 2346', email: 'asha@onboard.test' });
		expect(res.employee.employeeCode).toBe('EMP0001');
		expect(res.temporaryPassword).toHaveLength(10);
		const row = await prisma.employee.findUniqueOrThrow({ where: { id: res.employee.id } });
		expect(row.aadhaarLast4).toBe('2346');
		expect(row.aadhaarEncrypted).not.toContain('234123412346');
		expect(JSON.stringify(res)).not.toContain('234123412346');
		expect(await prisma.outboundMessage.count({ where: { employeeId: res.employee.id, templateKey: 'WELCOME' } })).toBe(2);
		const login = await agent(app).post('/api/public/portal/login', { slug: 'onboard-co', employeeCode: 'EMP0001', password: res.temporaryPassword });
		expect(login.status).toBe(200);
	});

	it('validates Aadhaar and blocks duplicate identity and phone numbers', async () => {
		expect((await md.post('/api/admin/employees', { aadhaarName: 'Xavier Test', firstName: 'Xavier', phone: '9555555555', joiningDate: '2024-01-01', aadhaarNumber: '234123412347' })).status).toBe(400);
		const dupAadhaar = await md.post('/api/admin/employees', { aadhaarName: 'Xavier Test', firstName: 'Xavier', phone: '9555555556', joiningDate: '2024-01-01', aadhaarNumber: '234123412346' });
		expect(dupAadhaar.status).toBe(409);
		await createEmployee(md, org, { phone: '9666666666' });
		expect((await md.post('/api/admin/employees', { aadhaarName: 'Xavier Test', firstName: 'Xavier', phone: '+91 96666 66666', joiningDate: '2024-01-01' })).status).toBe(409);
	});

	it('produces unique, gap-free codes under concurrent onboarding', async () => {
		const before = (await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } })).employeeCodeSeq;
		const results = await Promise.all(Array.from({ length: 12 }, () => createEmployee(md, org)));
		const codes = results.map((r) => r.employee.employeeCode);
		expect(new Set(codes).size).toBe(12);
		const nums = codes.map((c) => Number(c.slice(3))).sort((x, y) => x - y);
		expect(nums[0]).toBe(before + 1);
		expect(nums[11]).toBe(before + 12);
	});

	it('never recycles a code after an employee is deactivated', async () => {
		const a = await createEmployee(md, org);
		await md.patch(`/api/admin/employees/${a.employee.id}`, { status: 'INACTIVE' });
		const b = await createEmployee(md, org);
		expect(Number(b.employee.employeeCode.slice(3))).toBe(Number(a.employee.employeeCode.slice(3)) + 1);
		// The deactivated employee keeps their code and record
		const row = await prisma.employee.findUniqueOrThrow({ where: { id: a.employee.id } });
		expect(row.employeeCode).toBe(a.employee.employeeCode);
		expect(row.status).toBe('INACTIVE');
	});

	it('enforces code uniqueness in the database itself', async () => {
		const existing = await prisma.employee.findFirstOrThrow({ where: { tenantId } });
		await expect(
			prisma.employee.create({
				data: { tenantId, employeeCode: existing.employeeCode, aadhaarName: 'Dup', firstName: 'Dup', phone: '+919777777777', joiningDate: new Date(), createdById: 'x' },
			}),
		).rejects.toThrow(/Unique constraint/);
	});
});

describe('GPS attendance engine', () => {
	let md: Agent;
	let slug: string;
	let org: Awaited<ReturnType<typeof setupOrg>>;

	beforeAll(async () => {
		const t = await registerTenant(app, 'punch-co');
		md = t.admin;
		slug = t.slug;
		org = await setupOrg(md);
	});

	async function newEmployeeSession() {
		const { employee, temporaryPassword } = await createEmployee(md, org);
		return { emp: await employeeSession(app, slug, employee.employeeCode, temporaryPassword), employee };
	}

	it('rejects a punch outside the geofence with the required message, and records the attempt', async () => {
		const { emp, employee } = await newEmployeeSession();
		const res = await emp.post('/api/portal/attendance/punch', punchBody('IN', { latitude: OFFICE.latitude + 0.01 }));
		expect(res.status).toBe(200);
		expect(res.body.accepted).toBe(false);
		expect(res.body.reason).toBe('You are outside your assigned office location. Please reach your office location to mark attendance.');
		const ev = await prisma.attendanceEvent.findFirstOrThrow({ where: { employeeId: employee.id } });
		expect(ev.accepted).toBe(false);
		expect(ev.riskFlags).toContain('OUTSIDE_GEOFENCE');
		expect((await emp.get('/api/portal/attendance/today')).body.canPunchIn).toBe(true);
	});

	it('requires a selfie by default, stores it with the punch, and shows it to admins only', async () => {
		const { emp, employee } = await newEmployeeSession();
		const none = await emp.post('/api/portal/attendance/punch', punchBody('IN', { photo: null }));
		expect(none.status).toBe(400);
		expect(none.body.message).toMatch(/photo/i);
		expect((await emp.post('/api/portal/attendance/punch', punchBody('IN', { photo: 'data:image/png;base64,iVBORw0KGgo=' }))).status).toBe(400);
		const ok = await emp.post('/api/portal/attendance/punch', punchBody('IN'));
		expect(ok.body.accepted).toBe(true);
		const ev = await prisma.attendanceEvent.findUniqueOrThrow({ where: { id: ok.body.eventId } });
		expect(ev.photoKey).toMatch(/\/punch\/.+\.jpg$/);
		const img = await md.get(`/api/admin/attendance/events/${ev.id}/photo`);
		expect(img.status).toBe(200);
		expect(img.headers['content-type']).toBe('image/jpeg');
		expect((await emp.get(`/api/admin/attendance/events/${ev.id}/photo`)).status).toBe(401);
		expect(employee.id).toBeTruthy();
	});

	it('uses the company\'s only office when an employee has none assigned (single-office company)', async () => {
		const { emp, employee } = await newEmployeeSession();
		await prisma.employee.update({ where: { id: employee.id }, data: { officeLocationId: null } });
		// punch-co has exactly one office (setupOrg), so it is used automatically
		const res = await emp.post('/api/portal/attendance/punch', punchBody('IN'));
		expect(res.body.accepted).toBe(true);
	});

	it('accepts IN inside the fence, blocks duplicate IN, accepts OUT with duration, blocks duplicate OUT', async () => {
		const { emp } = await newEmployeeSession();
		const inRes = await emp.post('/api/portal/attendance/punch', punchBody('IN'));
		expect(inRes.body.accepted).toBe(true);
		expect(inRes.body.confidence).toBeGreaterThan(0);
		const dupIn = await emp.post('/api/portal/attendance/punch', punchBody('IN'));
		expect(dupIn.body.accepted).toBe(false);
		expect(dupIn.body.reason).toMatch(/already punched IN/);
		const out = await emp.post('/api/portal/attendance/punch', punchBody('OUT'));
		expect(out.body.accepted).toBe(true);
		expect(out.body.workedMinutes).toBeGreaterThanOrEqual(0);
		const dupOut = await emp.post('/api/portal/attendance/punch', punchBody('OUT'));
		expect(dupOut.body.accepted).toBe(false);
		expect(dupOut.body.reason).toMatch(/already punched OUT/);
	});

	it('rejects OUT without an IN, and poor-accuracy readings', async () => {
		const { emp } = await newEmployeeSession();
		const out = await emp.post('/api/portal/attendance/punch', punchBody('OUT'));
		expect(out.body.accepted).toBe(false);
		expect(out.body.reason).toMatch(/No IN punch/);
		const fuzzy = await emp.post('/api/portal/attendance/punch', punchBody('IN', { accuracy: 900 }));
		expect(fuzzy.body.accepted).toBe(false);
		expect(fuzzy.body.reason).toMatch(/not precise enough/);
	});

	it('rejects replayed submissions (same nonce)', async () => {
		const { emp } = await newEmployeeSession();
		const body = punchBody('IN');
		expect((await emp.post('/api/portal/attendance/punch', body)).status).toBe(200);
		expect((await emp.post('/api/portal/attendance/punch', body)).status).toBe(409);
	});

	it('accepts exactly one of many concurrent IN submissions', async () => {
		const { emp, employee } = await newEmployeeSession();
		const results = await Promise.all(Array.from({ length: 8 }, () => emp.post('/api/portal/attendance/punch', punchBody('IN'))));
		expect(results.every((r) => r.status === 200)).toBe(true);
		expect(results.filter((r) => r.body.accepted).length).toBe(1);
		expect(await prisma.attendanceEvent.count({ where: { employeeId: employee.id, accepted: true } })).toBe(1);
		expect(await prisma.attendanceEvent.count({ where: { employeeId: employee.id } })).toBe(8);
	});

	it('rejects employees without an assigned office location when the company has several offices', async () => {
		await md.post('/api/admin/org/locations', { name: 'Branch', address: 'Far away', latitude: OFFICE.latitude + 1, longitude: OFFICE.longitude + 1, radiusMeters: 150, maxAccuracyMeters: 100 });
		const { employee, temporaryPassword } = await createEmployee(md, org, { officeLocationId: null });
		const emp = await employeeSession(app, slug, employee.employeeCode, temporaryPassword);
		const res = await emp.post('/api/portal/attendance/punch', punchBody('IN'));
		expect(res.body.accepted).toBe(false);
		expect(res.body.reason).toMatch(/No active office location/);
	});

	it('stops unauthorized attendance modification: only attendance.correct can add or void punches, always audited', async () => {
		const { emp, employee } = await newEmployeeSession();
		await emp.post('/api/portal/attendance/punch', punchBody('IN'));
		const ev = await prisma.attendanceEvent.findFirstOrThrow({ where: { employeeId: employee.id, accepted: true } });
		const viewer = await md.post('/api/admin/admins', { name: 'Att Viewer', email: 'attv@punch.test', permissions: ['attendance.view'] });
		const v = agent(app);
		await v.post('/api/public/login', { slug, email: 'attv@punch.test', password: viewer.body.temporaryPassword });
		expect((await v.post(`/api/admin/attendance/events/${ev.id}/void`, { reason: 'mistake entry' })).status).toBe(403);
		const voided = await md.post(`/api/admin/attendance/events/${ev.id}/void`, { reason: 'Punched by mistake' });
		expect(voided.status).toBe(200);
		expect(voided.body.day.firstIn).toBeNull();
		expect(await prisma.attendanceEvent.count({ where: { employeeId: employee.id } })).toBe(2); // original kept
		expect(await prisma.auditLog.count({ where: { action: 'attendance.punch.void', entityId: ev.id } })).toBe(1);
	});
});

describe('WhatsApp attendance link', () => {
	it('verifies the employee code once, then refuses replay; wrong codes lock the link', async () => {
		const { admin, slug, tenantId } = await registerTenant(app, 'link-co');
		const org = await setupOrg(admin);
		const { employee } = await createEmployee(admin, org);
		const links = app.get(AttendanceLinkService);
		const link = await links.create({ id: tenantId, slug }, employee.id, 30);
		expect(link.url).toContain(`/${slug}/attend?t=`);

		const e = agent(app);
		const wrong = await e.post('/api/public/attend/verify', { slug, token: link.token, employeeCode: 'EMP9999' });
		expect(wrong.status).toBe(401);
		expect(wrong.body.reason).toBe('wrong_code');
		const ok = await e.post('/api/public/attend/verify', { slug, token: link.token, employeeCode: employee.employeeCode.toLowerCase() });
		expect(ok.status).toBe(200);
		expect((await e.get('/api/portal/me')).body.employee.employeeCode).toBe(employee.employeeCode);
		const replay = await agent(app).post('/api/public/attend/verify', { slug, token: link.token, employeeCode: employee.employeeCode });
		expect(replay.body.reason).toBe('used');

		const link2 = await links.create({ id: tenantId, slug }, employee.id, 30);
		for (let i = 0; i < 5; i++) await agent(app).post('/api/public/attend/verify', { slug, token: link2.token, employeeCode: 'BAD00' });
		const locked = await agent(app).post('/api/public/attend/verify', { slug, token: link2.token, employeeCode: employee.employeeCode });
		expect(locked.body.reason).toBe('locked');

		const expired = await links.create({ id: tenantId, slug }, employee.id, 30);
		await prisma.attendanceToken.updateMany({ where: { usedAt: null, failedTries: 0 }, data: { expiresAt: new Date(Date.now() - 1000) } });
		expect((await agent(app).post('/api/public/attend/verify', { slug, token: expired.token, employeeCode: employee.employeeCode })).body.reason).toBe('expired');
	});

	it('the database only stores a hash of the token', async () => {
		const tokens = await prisma.attendanceToken.findMany();
		expect(tokens.every((t) => /^[a-f0-9]{64}$/.test(t.tokenHash))).toBe(true);
	});
});

describe('Attendance register date ranges', () => {
	it('returns day-wise rows and a per-employee summary for a range, and validates the range', async () => {
		const { admin } = await registerTenant(app, 'range-co');
		const org = await setupOrg(admin);
		await createEmployee(admin, org, { joiningDate: '2024-01-01' });
		await createEmployee(admin, org, { joiningDate: '2024-01-01', phone: '9555555551' });
		const res = await admin.get('/api/admin/attendance/register?from=2025-03-01&to=2025-03-31');
		expect(res.status).toBe(200);
		expect(res.body.rows).toHaveLength(2 * 31);
		expect(res.body.summary).toHaveLength(2);
		const s = res.body.summary[0];
		expect(s.workdays).toBeGreaterThan(20); // Mon-Sat shift, past month: all absent
		expect(s.absent).toBe(s.workdays);
		expect((await admin.get('/api/admin/attendance/register?from=2025-03-10&to=2025-03-01')).status).toBe(400);
		expect((await admin.get('/api/admin/attendance/register?from=2025-01-01&to=2025-06-30')).status).toBe(400);
		expect((await admin.get('/api/admin/attendance/events?from=2025-03-01&to=2025-03-31')).status).toBe(200);
		// Legacy single-date query still works
		const one = await admin.get('/api/admin/attendance/register?date=2025-03-03');
		expect(one.body.rows).toHaveLength(2);
	});
});
