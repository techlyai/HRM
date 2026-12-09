// Tests run against the separate hrm_test database (created by docker/init-test-db.sql).
// Values from .env.test always win: process.loadEnvFile() does not override variables that are
// already set (e.g. from .env), which previously let tests run against the development database.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

try {
	Object.assign(process.env, parseEnv(readFileSync('.env.test', 'utf8')));
} catch {
	/* env may come from CI */
}
if (!/_test(\?|$)/.test(new URL(process.env.DATABASE_URL ?? 'postgresql://x/none').pathname + '')) {
	throw new Error(`Tests must use a *_test database, got DATABASE_URL=${process.env.DATABASE_URL}`);
}
process.env.NODE_ENV = 'test';
process.env.HRM_DISABLE_WORKER = '1';
process.env.STORAGE_LOCAL_DIR = './storage-test';
