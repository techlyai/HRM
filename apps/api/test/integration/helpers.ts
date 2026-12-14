import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { TenantService } from '../../src/auth/tenant.service';
import { configureApp } from '../../src/bootstrap';
import { PrismaService } from '../../src/prisma/prisma.service';

export async function createApp() {
	const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
	const app = moduleRef.createNestApplication({ rawBody: true, logger: ['error'] });
	configureApp(app);
	await app.init();
	return app;
}

export async function resetDb(app: INestApplication) {
	const prisma = app.get(PrismaService);
	// Hard stop: never truncate anything but a *_test database.
	const [{ db }] = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
	if (!db.endsWith('_test')) throw new Error(`Refusing to reset database "${db}": tests must run against a *_test database`);
	const tables = await prisma.$queryRaw<{ tablename: string }[]>`
		SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
	await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`);
}

/** A supertest agent that keeps cookies and sends the client header required on mutations. */
export function agent(app: INestApplication) {
	const a = request.agent(app.getHttpServer());
	return {
		raw: a,
		get: (url: string) => a.get(url),
		post: (url: string, body?: object) => a.post(url).set('X-HRM-Client', '1').send(body ?? {}),
		put: (url: string, body?: object) => a.put(url).set('X-HRM-Client', '1').send(body ?? {}),
		patch: (url: string, body?: object) => a.patch(url).set('X-HRM-Client', '1').send(body ?? {}),
		del: (url: string) => a.delete(url).set('X-HRM-Client', '1'),
	};
}
export type Agent = ReturnType<typeof agent>;

export const PASSWORD = 'Str0ngPassw0rd!';

/** Creates a data-isolated company directly (there is no public registration) and signs its MD in. */
export async function registerTenant(app: INestApplication, slug: string) {
	await app.get(TenantService).createIsolated({
		companyName: `${slug} Pvt Ltd`,
		slug,
		timezone: 'Asia/Kolkata',
		employeeCodePrefix: 'EMP',
		adminName: 'Managing Director',
		email: `md@${slug}.test`,
		password: PASSWORD,
	});
	const admin = agent(app);
	const res = await admin.post('/api/public/login', { slug, email: `md@${slug}.test`, password: PASSWORD });
	if (res.status !== 200) throw new Error(`login failed ${res.status} ${JSON.stringify(res.body)}`);
	const me = await admin.get('/api/admin/me');
	return { admin, tenantId: me.body.tenant.id as string, slug };
}

/** Office at a fixed point in Bengaluru with a 150 m fence. */
export const OFFICE = { latitude: 12.9716, longitude: 77.5946 };

export async function setupOrg(admin: Agent) {
	const loc = await admin.post('/api/admin/org/locations', {
		name: 'HQ',
		address: 'MG Road',
		...OFFICE,
		radiusMeters: 150,
		maxAccuracyMeters: 100,
	});
	const dept = await admin.post('/api/admin/org/departments', { name: 'Operations' });
	const ref = await admin.get('/api/admin/org/reference');
	return { locationId: loc.body.id as string, departmentId: dept.body.id as string, shiftId: ref.body.shifts[0].id as string };
}

let phoneSeq = 9000000000;
export function nextPhone() {
	phoneSeq += 1;
	return String(phoneSeq);
}

export async function createEmployee(admin: Agent, org: { locationId: string; departmentId: string; shiftId: string }, extra: object = {}) {
	const res = await admin.post('/api/admin/employees', {
		aadhaarName: 'Test Person',
		firstName: 'Test',
		lastName: 'Person',
		phone: nextPhone(),
		email: null,
		joiningDate: '2024-01-01',
		departmentId: org.departmentId,
		shiftId: org.shiftId,
		officeLocationId: org.locationId,
		employmentType: 'FULL_TIME',
		...extra,
	});
	if (res.status !== 201) throw new Error(`create employee failed ${res.status} ${JSON.stringify(res.body)}`);
	return res.body as { employee: { id: string; employeeCode: string }; temporaryPassword: string };
}

export async function employeeSession(app: INestApplication, slug: string, code: string, password: string) {
	const emp = agent(app);
	const res = await emp.post('/api/public/portal/login', { slug, employeeCode: code, password });
	if (res.status !== 200) throw new Error(`employee login failed ${res.status}`);
	return emp;
}

let nonceSeq = 0;
/** Smallest valid JPEG (1x1 px), sent as the punch selfie. */
export const TEST_PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

export function punchBody(type: 'IN' | 'OUT', over: Partial<{ latitude: number; longitude: number; accuracy: number; nonce: string; deviceId: string; positionTimestamp: number; photo: string | null }> = {}) {
	nonceSeq++;
	return {
		type,
		latitude: OFFICE.latitude + 0.0002,
		longitude: OFFICE.longitude + 0.0001,
		accuracy: 18.4 + (nonceSeq % 7),
		positionTimestamp: Date.now(),
		deviceId: 'device-test-1',
		nonce: crypto.randomUUID(),
		photo: TEST_PHOTO,
		...over,
	};
}
