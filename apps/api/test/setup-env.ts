// Tests run against the separate hrm_test database (created by docker/init-test-db.sql).
try {
	process.loadEnvFile('.env.test');
} catch {
	/* env may come from CI */
}
process.env.NODE_ENV = 'test';
process.env.HRM_DISABLE_WORKER = '1';
process.env.STORAGE_LOCAL_DIR = './storage-test';
