import { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';

/** Shared HTTP setup for the server and the integration tests. */
export function configureApp(app: INestApplication) {
	app.setGlobalPrefix('api');
	app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
	app.use(cookieParser());
	const http = app.getHttpAdapter().getInstance();
	http.set('trust proxy', 'loopback');
	http.disable('x-powered-by');
	return app;
}
