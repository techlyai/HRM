import { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { NestExpressApplication } from '@nestjs/platform-express';

/** Shared HTTP setup for the server and the integration tests. */
export function configureApp(app: INestApplication) {
	app.setGlobalPrefix('api');
	// Punch selfies arrive as base64 JSON (well under 1 MB); keep every other body small.
	(app as NestExpressApplication).useBodyParser('json', { limit: '1mb' });
	app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
	app.use(cookieParser());
	const http = app.getHttpAdapter().getInstance();
	// Behind Traefik + the Next.js proxy in Docker, trust private-network hops so audit logs get the real client IP.
	http.set('trust proxy', process.env.TRUST_PROXY || 'loopback');
	http.disable('x-powered-by');
	return app;
}
