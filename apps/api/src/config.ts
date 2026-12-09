import { z } from 'zod';

const schema = z.object({
	NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
	PORT: z.coerce.number().default(4000),
	APP_PUBLIC_URL: z.string().url().default('http://localhost:3000'),
	DATABASE_URL: z.string().min(1),
	JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
	DATA_ENCRYPTION_KEY: z
		.string()
		.refine((v) => Buffer.from(v, 'base64').length === 32, 'DATA_ENCRYPTION_KEY must be 32 bytes, base64'),
	STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
	STORAGE_LOCAL_DIR: z.string().default('./storage'),
	S3_BUCKET: z.string().optional(),
	S3_REGION: z.string().optional(),
	S3_ACCESS_KEY_ID: z.string().optional(),
	S3_SECRET_ACCESS_KEY: z.string().optional(),
	SMTP_HOST: z.string().optional(),
	SMTP_PORT: z.coerce.number().optional(),
	SMTP_USER: z.string().optional(),
	SMTP_PASS: z.string().optional(),
	SMTP_FROM: z.string().default('HRM Portal <no-reply@hrm.local>'),
	WHATSAPP_TOKEN: z.string().optional(),
	WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
	WHATSAPP_APP_SECRET: z.string().optional(),
	WHATSAPP_VERIFY_TOKEN: z.string().optional(),
	WHATSAPP_API_VERSION: z.string().default('v21.0'),
});

export type AppConfig = z.infer<typeof schema>;

let cached: AppConfig | null = null;

export function config(): AppConfig {
	if (cached) return cached;
	const clean = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
	const parsed = schema.safeParse(clean);
	if (!parsed.success) {
		const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
		throw new Error(`Invalid environment configuration:\n${issues}`);
	}
	if (parsed.data.NODE_ENV === 'production' && parsed.data.STORAGE_DRIVER === 's3' && !parsed.data.S3_BUCKET) {
		throw new Error('S3_BUCKET is required when STORAGE_DRIVER=s3');
	}
	cached = parsed.data;
	return cached;
}

export function resetConfigCache() {
	cached = null;
}
