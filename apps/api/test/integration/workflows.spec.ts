import { INestApplication } from '@nestjs/common';
import { DateTime } from 'luxon';
import { localDate } from '../../src/common/time';
import { FaceService } from '../../src/face/face.service';
import { WhatsAppDriver, EmailDriver, NotConfiguredError } from '../../src/notifications/drivers';
import { NotificationsService } from '../../src/notifications/notifications.service';
import { ReminderScheduler } from '../../src/notifications/reminder.scheduler';
import { PrismaService } from '../../src/prisma/prisma.service';
import { DEFAULT_SETTINGS } from '../../src/settings/settings.schema';
import { agent, Agent, createApp, createEmployee, employeeSession, punchBody, registerTenant, resetDb, setupOrg } from './helpers';

let app: INestApplication;
let prisma: PrismaService;
const TZ = 'Asia/Kolkata';
const today = () => localDate(new Date(), TZ);
const daysAgo = (n: number) => DateTime.fromISO(today()).minus({ days: n }).toISODate()!;

beforeAll(async () => {
	app = await createApp();
	prisma = app.get(PrismaService);
	await resetDb(app);
});
afterAll(async () => {
	await app.close();
});

async function managerWith(md: Agent, slug: string, email: string, permissions: string[], employeeId?: string) {
	const res = await md.post('/api/admin/admins', { name: 'Manager Person', email, permissions, employeeId });
	expect(res.status).toBe(201);
	const a = agent(app);
	await a.post('/api/public/login', { slug, email, password: res.body.temporaryPassword });
	return a;
}

/** Find a past date that is a working day for the default Mon-Sat shift. */
function recentWorkday(minBack = 1) {
	for (let i = minBack; i < minBack + 7; i++) {
		const d = daysAgo(i);
		if (DateTime.fromISO(d).weekday !== 7) return d;
	}
	throw new Error('no workday');
}

describe('Missed punch approvals', () => {
	let md: Agent;
	let slug: string;
	let org: Awaited<ReturnType<typeof setupOrg>>;

	beforeAll(async () => {
		const t = await registerTenant(app, 'mp-co');
		md = t.admin;
		slug = t.slug;
		org = await setupOrg(md);
	});

	it('creates an attendance punch only after approval, and recomputes the day', async () => {
		const { employee, temporaryPassword } = await createEmployee(md, org);
		const emp = await employeeSession(app, slug, employee.employeeCode, temporaryPassword);
		const date = recentWorkday(1);
		const inReq = await emp.post('/api/portal/requests/missed-punch', { date, punchType: 'IN', time: '09:25', reason: 'Phone battery died' });
		expect(inReq.status).toBe(201);
		const outReq = await emp.post('/api/portal/requests/missed-punch', { date, punchType: 'OUT', time: '18:40', reason: 'Forgot to punch out' });
		expect(outReq.status).toBe(201);
		expect(await prisma.attendanceEvent.count({ where: { employeeId: employee.id } })).toBe(0);

		const a1 = await md.post(`/api/admin/requests/${inReq.body.id}/decision`, { action: 'APPROVE', note: 'ok' });
		expect(a1.status).toBe(200);
		expect(a1.body.status).toBe('APPROVED');
		await md.post(`/api/admin/requests/${outReq.body.id}/decision`, { action: 'APPROVE' });
		const day = await prisma.attendanceDay.findFirstOrThrow({ where: { employeeId: employee.id } });
		expect(day.workedMinutes).toBe(9 * 60 + 15);
		expect(day.status).toBe('PRESENT');
		const events = await prisma.attendanceEvent.findMany({ where: { employeeId: employee.id } });
		expect(events.every((e) => e.source === 'MISSED_PUNCH' && e.accepted)).toBe(true);
		// Employee is told in-app and a WhatsApp decision message is queued
		expect(await prisma.notification.count({ where: { employeeId: employee.id, title: { contains: 'approved' } } })).toBe(2);
		expect(await prisma.outboundMessage.count({ where: { employeeId: employee.id, templateKey: 'REQUEST_DECISION', channel: 'WHATSAPP' } })).toBe(2);
		// Cannot decide twice
		expect((await md.post(`/api/admin/requests/${inReq.body.id}/decision`, { action: 'REJECT' })).status).toBe(409);
	});

	it('rejection adds no punch; limits, future dates and backdating are enforced', async () => {
		const { employee, temporaryPassword } = await createEmployee(md, org);
		const emp = await employeeSession(app, slug, employee.employeeCode, temporaryPassword);
		const date = recentWorkday(1);
		const r = await emp.post('/api/portal/requests/missed-punch', { date, punchType: 'IN', time: '09:30', reason: 'Network issue' });
		await md.post(`/api/admin/requests/${r.body.id}/decision`, { action: 'REJECT', note: 'No evidence' });
		expect(await prisma.attendanceEvent.count({ where: { employeeId: employee.id } })).toBe(0);
		expect((await emp.post('/api/portal/requests/missed-punch', { date: DateTime.fromISO(today()).plus({ days: 1 }).toISODate(), punchType: 'IN', time: '09:30', reason: 'x' })).status).toBe(400);
		expect((await emp.post('/api/portal/requests/missed-punch', { date: daysAgo(30), punchType: 'IN', time: '09:30', reason: 'x' })).status).toBe(400);
		expect((await emp.post('/api/portal/requests/missed-punch', { date, punchType: 'OUT', time: '18:30' })).status).toBe(400); // reason required
	});

	it('enforces approve permissions per request type and blocks self-approval', async () => {
		const { employee, temporaryPassword } = await createEmployee(md, org);
		const emp = await employeeSession(app, slug, employee.employeeCode, temporaryPassword);
		const r = await emp.post('/api/portal/requests/missed-punch', { date: recentWorkday(1), punchType: 'IN', time: '09:30', reason: 'Late bus' });
		const leaveOnly = await managerWith(md, slug, 'leave-approver@mp.test', ['requests.view', 'requests.leave.approve']);
		expect((await leaveOnly.post(`/api/admin/requests/${r.body.id}/decision`, { action: 'APPROVE' })).status).toBe(403);

		// A manager who is also this employee cannot approve their own request
		const self = await managerWith(md, slug, 'self@mp.test', ['requests.view', 'requests.missed_punch.approve'], employee.id);
		expect((await self.post(`/api/admin/requests/${r.body.id}/decision`, { action: 'APPROVE' })).status).toBe(403);
	});

	it('runs a two-step approval chain (Admin, then Super Admin)', async () => {
		const settings = (await md.get('/api/admin/settings')).body;
		settings.modules.missedPunch.approvalSteps = ['ADMIN', 'SUPER_ADMIN'];
		expect((await md.put('/api/admin/settings', settings)).status).toBe(200);
		const { employee, temporaryPassword } = await createEmployee(md, org);
		const emp = await employeeSession(app, slug, employee.employeeCode, temporaryPassword);
		const r = await emp.post('/api/portal/requests/missed-punch', { date: recentWorkday(1), punchType: 'IN', time: '09:30', reason: 'Two step' });
		const mgr = await managerWith(md, slug, 'mp-approver@mp.test', ['requests.view', 'requests.missed_punch.approve']);
		const step1 = await mgr.post(`/api/admin/requests/${r.body.id}/decision`, { action: 'APPROVE' });
		expect(step1.status).toBe(200);
		expect(step1.body.status).toBe('PENDING');
		expect(step1.body.currentStep).toBe(1);
		expect((await mgr.post(`/api/admin/requests/${r.body.id}/decision`, { action: 'APPROVE' })).status).toBe(403);
		const step2 = await md.post(`/api/admin/requests/${r.body.id}/decision`, { action: 'APPROVE' });
		expect(step2.body.status).toBe('APPROVED');
		expect(await prisma.attendanceEvent.count({ where: { employeeId: employee.id, source: 'MISSED_PUNCH' } })).toBe(1);
	});
});

describe('Leave & permission approvals', () => {
	let md: Agent;
	let slug: string;
	let org: Awaited<ReturnType<typeof setupOrg>>;

	beforeAll(async () => {
		const t = await registerTenant(app, 'leave-co');
		md = t.admin;
		slug = t.slug;
		org = await setupOrg(md);
	});

	it('checks balance, overlap and limits; approval shows as leave in attendance', async () => {
		const { employee, temporaryPassword } = await createEmployee(md, org);
		const emp = await employeeSession(app, slug, employee.employeeCode, temporaryPassword);
		const balances = (await emp.get('/api/portal/leave/balances')).body;
		const cl = balances.find((b: { code: string }) => b.code === 'CL');
		expect(cl.available).toBe(12);
		const start = DateTime.fromISO(today()).plus({ days: 10 });
		const from = (start.weekday === 7 ? start.plus({ days: 1 }) : start).toISODate()!;
		const res = await emp.post('/api/portal/requests/leave', { leaveTypeId: cl.id, fromDate: from, toDate: from, reason: 'Family function' });
		expect(res.status).toBe(201);
		expect(res.body.days).toBe(1);
		expect((await emp.post('/api/portal/requests/leave', { leaveTypeId: cl.id, fromDate: from, toDate: from, reason: 'again' })).status).toBe(409);
		const after = (await emp.get('/api/portal/leave/balances')).body.find((b: { code: string }) => b.code === 'CL');
		expect(after.pending).toBe(1);
		expect(after.available).toBe(11);
		expect((await emp.post('/api/portal/requests/leave', { leaveTypeId: cl.id, fromDate: from, toDate: DateTime.fromISO(from).plus({ days: 40 }).toISODate(), reason: 'long' })).status).toBe(400);

		const approver = await managerWith(md, slug, 'leave@leave.test', ['requests.view', 'requests.leave.approve']);
		const decided = await approver.post(`/api/admin/requests/${res.body.id}/decision`, { action: 'APPROVE' });
		expect(decided.body.status).toBe('APPROVED');
		const report = await md.get(`/api/admin/reports/employee?employeeId=${employee.id}&from=${from}&to=${from}`);
		expect(report.body.rows[0].status).toBe('ON LEAVE');
	});

	it('validates permission requests (window, max minutes, monthly limit)', async () => {
		const { employee, temporaryPassword } = await createEmployee(md, org);
		const emp = await employeeSession(app, slug, employee.employeeCode, temporaryPassword);
		const d = today();
		expect((await emp.post('/api/portal/requests/permission', { date: d, fromTime: '11:00', toTime: '10:00', reason: 'x' })).status).toBe(400);
		expect((await emp.post('/api/portal/requests/permission', { date: d, fromTime: '10:00', toTime: '14:00', reason: 'x' })).status).toBe(400);
		for (let i = 0; i < 3; i++) {
			expect((await emp.post('/api/portal/requests/permission', { date: d, fromTime: '10:00', toTime: '11:00', reason: `Bank ${i}` })).status).toBe(201);
		}
		expect((await emp.post('/api/portal/requests/permission', { date: d, fromTime: '10:00', toTime: '11:00', reason: 'Bank 4' })).status).toBe(400);
	});

	it('enforces module visibility and Super Admin form configuration on the server', async () => {
		const { employee, temporaryPassword } = await createEmployee(md, org);
		const emp = await employeeSession(app, slug, employee.employeeCode, temporaryPassword);
		const settings = (await md.get('/api/admin/settings')).body;
		settings.modules.permission.enabled = false;
		settings.modules.holidayCalendar.enabled = false;
		settings.modules.missedPunch.customFields = [{ key: 'evidence', label: 'Evidence', type: 'text', required: true }];
		await md.put('/api/admin/settings', settings);
		expect((await emp.post('/api/portal/requests/permission', { date: today(), fromTime: '10:00', toTime: '11:00', reason: 'x' })).status).toBe(403);
		expect((await emp.get('/api/portal/holidays')).status).toBe(403);
		const noEvidence = await emp.post('/api/portal/requests/missed-punch', { date: recentWorkday(1), punchType: 'IN', time: '09:30', reason: 'x' });
		expect(noEvidence.status).toBe(400);
		const withEvidence = await emp.post('/api/portal/requests/missed-punch', { date: recentWorkday(1), punchType: 'IN', time: '09:30', reason: 'x', extraFields: { evidence: 'CCTV gate log' } });
		expect(withEvidence.status).toBe(201);
		expect(withEvidence.body.extraFields).toEqual({ evidence: 'CCTV gate log' });
		const me = (await emp.get('/api/portal/me')).body;
		expect(me.modules.permission.enabled).toBe(false);
	});
});

describe('WhatsApp scheduling & notification failures', () => {
	let md: Agent;
	let tenantId: string;
	let org: Awaited<ReturnType<typeof setupOrg>>;

	beforeAll(async () => {
		const t = await registerTenant(app, 'wa-co');
		md = t.admin;
		tenantId = t.tenantId;
		org = await setupOrg(md);
	});

	/** Next Monday-Saturday date at least 2 days away, to control "now" precisely. */
	function futureWorkday() {
		let d = DateTime.fromISO(today()).plus({ days: 2 });
		while (d.weekday === 7) d = d.plus({ days: 1 });
		return d.toISODate()!;
	}

	it('queues the reminder 5 minutes before the shift, exactly once, with a one-time link', async () => {
		const { employee } = await createEmployee(md, org);
		const date = futureWorkday();
		const scheduler = app.get(ReminderScheduler);
		const shiftStart = DateTime.fromISO(`${date}T09:30`, { zone: TZ });
		await scheduler.run(shiftStart.minus({ minutes: 6 }).toJSDate());
		expect(await prisma.outboundMessage.count({ where: { employeeId: employee.id, templateKey: 'SHIFT_REMINDER' } })).toBe(0);
		await scheduler.run(shiftStart.minus({ minutes: 4, seconds: 30 }).toJSDate());
		await scheduler.run(shiftStart.minus({ minutes: 2 }).toJSDate());
		const msgs = await prisma.outboundMessage.findMany({ where: { employeeId: employee.id, templateKey: 'SHIFT_REMINDER' } });
		expect(msgs).toHaveLength(1);
		expect(msgs[0].dedupeKey).toBe(`reminder:IN:${employee.id}:${date}`);
		expect(msgs[0].body).toMatch(/\/wa-co\/attend\?t=[\w-]{40,}/);
		expect(msgs[0].recipient).toMatch(/^\+91\d{10}$/);
		// OUT reminder at shift end
		await scheduler.run(DateTime.fromISO(`${date}T18:31`, { zone: TZ }).toJSDate());
		expect(await prisma.outboundMessage.count({ where: { employeeId: employee.id, templateKey: 'OUT_REMINDER' } })).toBe(1);
	});

	it('skips holidays, approved leave, weekly offs and disabled WhatsApp', async () => {
		const { employee } = await createEmployee(md, org);
		const date = futureWorkday();
		await md.post('/api/admin/org/holidays', { name: 'Founders Day', date });
		const scheduler = app.get(ReminderScheduler);
		await scheduler.run(DateTime.fromISO(`${date}T09:27`, { zone: TZ }).toJSDate());
		expect(await prisma.outboundMessage.count({ where: { employeeId: employee.id, templateKey: 'SHIFT_REMINDER' } })).toBe(0);

		let sunday = DateTime.fromISO(today()).plus({ days: 1 });
		while (sunday.weekday !== 7) sunday = sunday.plus({ days: 1 });
		await scheduler.run(DateTime.fromISO(`${sunday.toISODate()}T09:27`, { zone: TZ }).toJSDate());
		expect(await prisma.outboundMessage.count({ where: { employeeId: employee.id, templateKey: 'SHIFT_REMINDER' } })).toBe(0);

		const settings = (await md.get('/api/admin/settings')).body;
		settings.whatsapp.enabled = false;
		await md.put('/api/admin/settings', settings);
		const other = futureWorkday();
		const d2 = DateTime.fromISO(other).plus({ days: 1 });
		await scheduler.run(DateTime.fromISO(`${(d2.weekday === 7 ? d2.plus({ days: 1 }) : d2).toISODate()}T09:27`, { zone: TZ }).toJSDate());
		expect(await prisma.outboundMessage.count({ where: { employeeId: employee.id, templateKey: 'SHIFT_REMINDER' } })).toBe(0);
		settings.whatsapp.enabled = true;
		await md.put('/api/admin/settings', settings);
	});

	it('retries failed sends with backoff, then marks FAILED and alerts the Super Admin (never silent)', async () => {
		const notifications = app.get(NotificationsService);
		const wa = app.get(WhatsAppDriver);
		await prisma.outboundMessage.updateMany({ where: { status: { in: ['QUEUED', 'SENDING'] } }, data: { status: 'SENT' } });
		const spy = jest.spyOn(wa, 'send').mockRejectedValue(new Error('WhatsApp API 500: upstream timeout'));
		const msg = await notifications.enqueue(tenantId, 'WHATSAPP', 'ATTENDANCE_LINK', '+919800000001', { name: 'Ravi', link: 'x' });
		await notifications.processDue();
		let row = await prisma.outboundMessage.findUniqueOrThrow({ where: { id: msg!.id } });
		expect(row.status).toBe('QUEUED');
		expect(row.attempts).toBe(1);
		expect(row.lastError).toMatch(/upstream timeout/);
		expect(row.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 20_000);
		for (let i = 0; i < 3; i++) {
			await prisma.outboundMessage.update({ where: { id: msg!.id }, data: { nextAttemptAt: new Date() } });
			await notifications.processDue();
		}
		row = await prisma.outboundMessage.findUniqueOrThrow({ where: { id: msg!.id } });
		expect(row.status).toBe('FAILED');
		expect(row.attempts).toBe(4);
		const alert = await prisma.notification.findFirst({ where: { tenantId, title: 'WhatsApp delivery failed' } });
		expect(alert?.body).toMatch(/upstream timeout/);
		// Admin can retry from the delivery log
		spy.mockResolvedValue({ provider: 'whatsapp-cloud', providerMessageId: 'wamid.TEST1' });
		expect((await md.post(`/api/admin/messages/${msg!.id}/retry`)).status).toBe(200);
		await notifications.processDue();
		row = await prisma.outboundMessage.findUniqueOrThrow({ where: { id: msg!.id } });
		expect(row.status).toBe('SENT');
		spy.mockRestore();
	});

	it('fails immediately when a channel is not configured', async () => {
		const notifications = app.get(NotificationsService);
		const email = app.get(EmailDriver);
		const spy = jest.spyOn(email, 'send').mockRejectedValue(new NotConfiguredError('SMTP is not configured'));
		const msg = await notifications.enqueue(tenantId, 'EMAIL', 'WELCOME', 'x@y.test', { name: 'X' });
		await notifications.processDue();
		const row = await prisma.outboundMessage.findUniqueOrThrow({ where: { id: msg!.id } });
		expect(row.status).toBe('FAILED');
		expect(row.attempts).toBe(1);
		spy.mockRestore();
	});

	it('applies signed delivery receipts from the WhatsApp webhook', async () => {
		const notifications = app.get(NotificationsService);
		await prisma.outboundMessage.updateMany({ where: { providerMessageId: 'wamid.TEST1' }, data: { status: 'SENT' } });
		const res = await agent(app).raw.post('/api/public/webhooks/whatsapp').send({
			entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.TEST1', status: 'delivered' }] } }] }],
		});
		expect(res.status).toBe(200);
		expect(res.body.updated).toBe(1);
		const row = await prisma.outboundMessage.findUniqueOrThrow({ where: { providerMessageId: 'wamid.TEST1' } });
		expect(row.status).toBe('DELIVERED');
		expect(await notifications.verifySignature(Buffer.from('{}'), 'sha256=bad')).toBe(true); // no secret configured in test env
	});
});

describe('WhatsApp connection from the admin UI', () => {
	let md: Agent;
	let tenantId: string;
	let org: Awaited<ReturnType<typeof setupOrg>>;

	beforeAll(async () => {
		const t = await registerTenant(app, 'wa-ui-co');
		md = t.admin;
		tenantId = t.tenantId;
		org = await setupOrg(md);
	});

	it('saves keys encrypted, never returns or audits the secrets, and uses them for sending', async () => {
		const before = await md.get('/api/admin/integrations/whatsapp');
		expect(before.status).toBe(200);
		expect(before.body.connected).toBe(false);
		expect(before.body.templates.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(['attendance_link', 'attendance_reminder']));
		// Meta rejects bodies ending in a variable; every default body ends in text.
		for (const t of before.body.templates) expect(t.body.trim()).not.toMatch(/\}\}$/);

		const token = 'EAAGtesttoken_1234567890_abcdWXYZ';
		const res = await md.put('/api/admin/integrations/whatsapp', { enabled: true, phoneNumberId: '123456789012345', businessAccountId: '998877665544', token, appSecret: 'app-secret-1', publicUrl: 'https://hr.example.com/' });
		expect(res.status).toBe(200);
		expect(res.body.connected).toBe(true);
		expect(res.body.source).toBe('settings');
		expect(res.body.tokenHint).toBe('••••WXYZ');
		expect(res.body.effectivePublicUrl).toBe('https://hr.example.com');
		expect(res.body.publicUrlReachable).toBe(true);
		expect(res.body.verifyToken).toBeTruthy();
		expect(JSON.stringify(res.body)).not.toContain(token);
		expect(JSON.stringify(res.body)).not.toContain('app-secret-1');

		const row = await prisma.integration.findFirstOrThrow({ where: { tenantId, kind: 'whatsapp' } });
		expect(row.secretsEncrypted).not.toContain(token);
		const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId, action: 'integration.whatsapp.update' } });
		expect(JSON.stringify(audit)).not.toContain(token);

		// Blank secret on a later save keeps the stored token.
		const again = await md.put('/api/admin/integrations/whatsapp', { enabled: true, phoneNumberId: '123456789012345', token: '', appSecret: '' });
		expect(again.body.tokenHint).toBe('••••WXYZ');

		// The driver now calls Meta with the saved credentials.
		const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ messages: [{ id: 'wamid.UI1' }] }), { status: 200 }));
		const test = await md.post('/api/admin/integrations/whatsapp/test', { to: '+919800000001', template: 'hello_world' });
		expect(test.body).toMatchObject({ ok: true, messageId: 'wamid.UI1' });
		const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
		expect(url).toContain('/123456789012345/messages');
		expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${token}`);
		fetchSpy.mockRestore();

		// Meta errors come back in plain words.
		const failSpy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: { message: 'Invalid OAuth access token', code: 190 } }), { status: 401 }));
		const bad = await md.post('/api/admin/integrations/whatsapp/verify');
		expect(bad.body.ok).toBe(false);
		expect(bad.body.error).toMatch(/permanent System User token/);
		failSpy.mockRestore();

		// Webhook handshake accepts the generated verify token.
		const hs = await agent(app).raw.get(`/api/public/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(res.body.verifyToken)}&hub.challenge=42`);
		expect(hs.status).toBe(200);
		expect(hs.text).toBe('42');
		// With an app secret saved, unsigned receipts are refused.
		expect((await agent(app).raw.post('/api/public/webhooks/whatsapp').send({ entry: [] })).status).toBe(403);

		expect((await md.del('/api/admin/integrations/whatsapp')).status).toBe(200);
		expect((await md.get('/api/admin/integrations/whatsapp')).body.connected).toBe(false);
	});

	it('sends through MSG91 when that provider is chosen', async () => {
		const save = await md.put('/api/admin/integrations/whatsapp', { enabled: true, provider: 'msg91', authKey: 'msg91-auth-key-123456', integratedNumber: '+91 98765 43210' });
		expect(save.body.message ?? save.status).toBe(200);
		expect(save.body).toMatchObject({ connected: true, provider: 'msg91', integratedNumber: '919876543210', authKeyHint: '••••3456' });
		expect(JSON.stringify(save.body)).not.toContain('msg91-auth-key-123456');
		const spy = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ status: 'success', hasError: false, request_id: 'req-77' }), { status: 200 }));
		const res = await md.post('/api/admin/integrations/whatsapp/test', { to: '+919800000001', template: 'ATTENDANCE_LINK' });
		expect(res.body).toMatchObject({ ok: true, messageId: 'req-77', template: 'attendance_link' });
		const [url, init] = spy.mock.calls[0] as [string, RequestInit];
		expect(url).toContain('msg91.com');
		expect((init.headers as Record<string, string>).authkey).toBe('msg91-auth-key-123456');
		const body = JSON.parse(String(init.body));
		expect(body.integrated_number).toBe('919876543210');
		const t = body.payload.template;
		expect(t.name).toBe('attendance_link');
		expect(t.to_and_components[0].to).toEqual(['919800000001']);
		expect(Object.keys(t.to_and_components[0].components)).toEqual(['body_1', 'body_2', 'body_3', 'body_4']);
		spy.mockResolvedValue(new Response(JSON.stringify({ hasError: true, errors: 'Invalid authkey' }), { status: 401 }));
		const bad = await md.post('/api/admin/integrations/whatsapp/test', { to: '+919800000001', template: 'ATTENDANCE_LINK' });
		expect(bad.body.ok).toBe(false);
		expect(bad.body.error).toMatch(/auth key/);
		spy.mockRestore();
		expect((await md.post('/api/admin/integrations/whatsapp/test', { to: '+919800000001', template: 'hello_world' })).status).toBe(400);
		await md.del('/api/admin/integrations/whatsapp');
	});

	it('bulk-sends one-time attendance links to employees who have not checked in', async () => {
		const a = await createEmployee(md, org);
		const b = await createEmployee(md, org);
		const res = await md.post('/api/admin/employees/send-attendance-links', { scope: 'selected', employeeIds: [a.employee.id, b.employee.id], validMinutes: 30 });
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({ matched: 2, queued: 2 });
		const msgs = await prisma.outboundMessage.findMany({ where: { tenantId, templateKey: 'ATTENDANCE_LINK' } });
		expect(msgs).toHaveLength(2);
		for (const m of msgs) expect(m.body).toMatch(/\/attend\?t=/);
		expect(await prisma.attendanceToken.count({ where: { tenantId } })).toBe(2);
		const audit = await prisma.auditLog.findFirst({ where: { tenantId, action: 'attendance.links.bulk_send' } });
		expect(audit).toBeTruthy();
		expect((await md.post('/api/admin/employees/send-attendance-links', { scope: 'selected', employeeIds: [] })).status).toBe(400);
		const scoped = await md.post('/api/admin/employees/send-attendance-links', { scope: 'not_checked_in' });
		expect(scoped.status).toBe(200);
		expect(scoped.body.matched).toBeLessThanOrEqual(2);
	});
});

describe('Face verification', () => {
	const vec = (seed: number, jitter = 0) => Array.from({ length: 128 }, (_, i) => Math.sin(seed * 31 + i) * 0.1 + jitter * Math.cos(i * 7 + jitter * 100));
	function framesFor(steps: string[], seed: number, staticPhoto = false) {
		const start = Date.now();
		return steps.map((step, i) => ({
			step,
			descriptor: staticPhoto ? vec(seed) : vec(seed, 0.01 * (i + 1)),
			yaw: step === 'TURN_LEFT' ? -0.3 : step === 'TURN_RIGHT' ? 0.3 : 0,
			ear: step === 'BLINK' ? 0.12 : 0.3,
			capturedAt: start + i * 900,
		}));
	}

	it('enrols with consent, verifies the right person, fails a different face or a photo, logs everything', async () => {
		const { admin: md, slug } = await registerTenant(app, 'face-co');
		const org = await setupOrg(md);
		const settings = (await md.get('/api/admin/settings')).body;
		settings.face = { ...DEFAULT_SETTINGS.face, enabled: true, requiredForPunch: true };
		await md.put('/api/admin/settings', settings);
		const { employee, temporaryPassword } = await createEmployee(md, org);
		const emp = await employeeSession(app, slug, employee.employeeCode, temporaryPassword);

		let ch = (await emp.post('/api/portal/face/challenge')).body;
		expect((await emp.post('/api/portal/face/enroll', { challengeId: ch.challengeId, frames: framesFor(ch.steps, 1) })).status).toBe(400); // no consent
		ch = (await emp.post('/api/portal/face/challenge')).body;
		const enrol = await emp.post('/api/portal/face/enroll', { consent: true, challengeId: ch.challengeId, frames: framesFor(ch.steps, 1) });
		expect(enrol.status).toBe(200);
		const profile = await prisma.faceProfile.findUniqueOrThrow({ where: { employeeId: employee.id } });
		expect(profile.templateEncrypted.startsWith('v1.')).toBe(true);

		// Face required: punch without verification is rejected
		const noFace = await emp.post('/api/portal/attendance/punch', punchBody('IN'));
		expect(noFace.body.accepted).toBe(false);
		expect(noFace.body.reason).toMatch(/Face verification is required/);

		// Different person
		ch = (await emp.post('/api/portal/face/challenge')).body;
		const wrong = await emp.post('/api/portal/face/verify', { challengeId: ch.challengeId, frames: framesFor(ch.steps, 7) });
		expect(wrong.body.success).toBe(false);
		// Static photo
		ch = (await emp.post('/api/portal/face/challenge')).body;
		const photo = await emp.post('/api/portal/face/verify', { challengeId: ch.challengeId, frames: framesFor(ch.steps, 1, true) });
		expect(photo.body.success).toBe(false);
		expect(photo.body.reason).toMatch(/identical/);
		// Replay of a used challenge
		const replay = await emp.post('/api/portal/face/verify', { challengeId: ch.challengeId, frames: framesFor(ch.steps, 1) });
		expect(replay.body.success).toBe(false);

		// Right person -> single-use ticket -> punch accepted
		ch = (await emp.post('/api/portal/face/challenge')).body;
		const ok = await emp.post('/api/portal/face/verify', { challengeId: ch.challengeId, frames: framesFor(ch.steps, 1) });
		expect(ok.body.success).toBe(true);
		const punch = await emp.post('/api/portal/attendance/punch', { ...punchBody('IN'), faceTicket: ok.body.ticket });
		expect(punch.body.accepted).toBe(true);
		expect(punch.body.flags).toContain('FACE_VERIFIED');
		expect(app.get(FaceService).consumeTicket(employee.id, ok.body.ticket)).toBe(false);

		const logs = await prisma.faceVerificationLog.findMany({ where: { employeeId: employee.id } });
		expect(logs.filter((l) => !l.success).length).toBeGreaterThanOrEqual(3);

		// Withdrawal deletes the template; retention purge removes expired ones
		expect((await emp.post('/api/portal/face/withdraw')).status).toBe(200);
		expect(await prisma.faceProfile.count({ where: { employeeId: employee.id } })).toBe(0);
	});

	it('purges templates past their retention date', async () => {
		const emp = await prisma.employee.findFirstOrThrow();
		await prisma.faceProfile.create({ data: { tenantId: emp.tenantId, employeeId: emp.id, templateEncrypted: 'v1.x.y.z', provider: 'test', retentionUntil: new Date(Date.now() - 1000) } });
		expect(await app.get(FaceService).purgeExpired()).toBe(1);
		expect(await prisma.faceProfile.count({ where: { employeeId: emp.id } })).toBe(0);
	});
});

describe('Report accuracy', () => {
	it('computes daily, monthly, department, late, hours and exports from known data', async () => {
		const { admin: md, tenantId } = await registerTenant(app, 'report-co');
		const org = await setupOrg(md);
		const sales = (await md.post('/api/admin/org/departments', { name: 'Sales' })).body.id;
		const a = await createEmployee(md, org, { firstName: 'Anita' });
		const b = await createEmployee(md, org, { firstName: 'Bala', departmentId: sales });

		// A fully controlled past week (Mon..Sat), safely in the past.
		const monday = DateTime.fromISO(today()).minus({ weeks: 2 }).startOf('week');
		const d = (i: number) => monday.plus({ days: i }).toISODate()!;
		const add = (employeeId: string, date: string, type: 'IN' | 'OUT', time: string) =>
			md.post('/api/admin/attendance/corrections', { employeeId, date, time, type, reason: 'Backfill for report test' });

		// Anita: Mon on time 9:30-18:30 (9h), Tue late 10:00-18:30 (8.5h), Wed absent, Thu holiday, Fri leave, Sat 9:35-12:35 (3h, short)
		await add(a.employee.id, d(0), 'IN', '09:30');
		await add(a.employee.id, d(0), 'OUT', '18:30');
		await add(a.employee.id, d(1), 'IN', '10:00');
		await add(a.employee.id, d(1), 'OUT', '18:30');
		await add(a.employee.id, d(5), 'IN', '09:35');
		await add(a.employee.id, d(5), 'OUT', '12:35');
		await md.post('/api/admin/org/holidays', { name: 'Test Holiday', date: d(3) });
		const cl = await prisma.leaveType.findFirstOrThrow({ where: { tenantId, code: 'CL' } });
		await prisma.employeeRequest.create({
			data: { tenantId, employeeId: a.employee.id, type: 'LEAVE', status: 'APPROVED', leaveTypeId: cl.id, fromDate: new Date(`${d(4)}T00:00:00Z`), toDate: new Date(`${d(4)}T00:00:00Z`), days: 1 },
		});
		// Bala: present every workday 09:30-18:30 except holiday
		for (const i of [0, 1, 2, 4, 5]) {
			await add(b.employee.id, d(i), 'IN', '09:30');
			await add(b.employee.id, d(i), 'OUT', '18:30');
		}

		const weekly = (await md.get(`/api/admin/reports/weekly?from=${d(0)}&to=${d(6)}`)).body;
		const anita = weekly.rows.find((r: { name: string }) => r.name.startsWith('Anita'));
		expect(anita).toMatchObject({ workdays: 4, present: 2, incomplete: 1, absent: 1, late: 1, leave: 1, worked: '20h 30m', attendance: '75%' });
		const bala = weekly.rows.find((r: { name: string }) => r.name.startsWith('Bala'));
		expect(bala).toMatchObject({ workdays: 5, present: 5, absent: 0, late: 0, worked: '45h 00m', attendance: '100%' });

		const daily = (await md.get(`/api/admin/reports/daily?date=${d(1)}`)).body;
		const anitaDay = daily.rows.find((r: { name: string }) => r.name.startsWith('Anita'));
		expect(anitaDay).toMatchObject({ in: '10:00 AM', out: '6:30 PM', worked: '8h 30m', late: '30m', status: 'PRESENT' });
		expect((await md.get(`/api/admin/reports/daily?date=${d(3)}`)).body.rows[0].status).toBe('HOLIDAY');

		const late = (await md.get(`/api/admin/reports/late?from=${d(0)}&to=${d(6)}`)).body;
		expect(late.rows).toHaveLength(1);
		expect(late.rows[0]).toMatchObject({ date: d(1), late: '30m' });

		const dept = (await md.get(`/api/admin/reports/department?from=${d(0)}&to=${d(6)}`)).body;
		expect(dept.rows.find((r: { group: string }) => r.group === 'Sales')).toMatchObject({ employees: 1, present: 5, attendance: '100%' });
		expect(dept.rows.find((r: { group: string }) => r.group === 'Operations')).toMatchObject({ employees: 1, workdays: 4, present: 3, absent: 1 });

		const leave = (await md.get(`/api/admin/reports/leave?from=${d(0)}&to=${d(6)}`)).body;
		expect(leave.rows).toHaveLength(1);

		for (const [format, type] of [['csv', 'text/csv'], ['xlsx', 'spreadsheetml'], ['pdf', 'application/pdf']]) {
			const res = await md.get(`/api/admin/reports/weekly?from=${d(0)}&to=${d(6)}&format=${format}`).buffer(true);
			expect(res.status).toBe(200);
			expect(res.headers['content-type']).toContain(type);
			expect(res.headers['content-disposition']).toMatch(/attachment/);
		}
		const csv = await md.get(`/api/admin/reports/weekly?from=${d(0)}&to=${d(6)}&format=csv`);
		expect(csv.text).toContain('Anita');

		// Exports need reports.export, not just reports.view
		const res = await md.post('/api/admin/admins', { name: 'Report Viewer', email: 'rv@report.test', permissions: ['reports.view'] });
		const rv = agent(app);
		await rv.post('/api/public/login', { slug: 'report-co', email: 'rv@report.test', password: res.body.temporaryPassword });
		expect((await rv.get(`/api/admin/reports/weekly?from=${d(0)}&to=${d(6)}`)).status).toBe(200);
		expect((await rv.get(`/api/admin/reports/weekly?from=${d(0)}&to=${d(6)}&format=csv`)).status).toBe(403);
	});

	it('dashboard counts match live punches', async () => {
		const { admin: md, slug } = await registerTenant(app, 'dash-co');
		const org = await setupOrg(md);
		const e1 = await createEmployee(md, org);
		await createEmployee(md, org);
		const emp = await employeeSession(app, slug, e1.employee.employeeCode, e1.temporaryPassword);
		await emp.post('/api/portal/attendance/punch', punchBody('IN'));
		const dash = (await md.get('/api/admin/dashboard')).body;
		expect(dash.totals.totalEmployees).toBe(2);
		expect(dash.totals.checkedIn).toBe(1);
		expect(dash.recent[0].accepted).toBe(true);
	});
});
