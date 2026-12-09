import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { config } from './config';

for (const f of ['.env']) {
	try {
		process.loadEnvFile(f);
	} catch {
		/* optional */
	}
}

async function bootstrap() {
	const cfg = config();
	const app = await NestFactory.create(AppModule, { rawBody: true });
	configureApp(app);
	app.enableShutdownHooks();
	await app.listen(cfg.PORT);
	Logger.log(`API listening on http://localhost:${cfg.PORT}/api (${cfg.NODE_ENV})`, 'Bootstrap');
}
bootstrap();
