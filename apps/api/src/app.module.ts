import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminsController } from './admins/admins.controller';
import { AttendanceAdminController } from './attendance/attendance.admin.controller';
import { AttendanceService } from './attendance/attendance.service';
import { CalendarService } from './attendance/calendar.service';
import { AttendanceLinkService } from './attendance/link.service';
import { AuthController } from './auth/auth.controller';
import { TenantService } from './auth/tenant.service';
import { AuditCoreModule } from './common/audit.service';
import { AccessGuard, SessionService } from './common/auth';
import { CsrfMiddleware } from './common/csrf.middleware';
import { config } from './config';
import { DashboardController } from './dashboard/dashboard.controller';
import { EmployeesController } from './employees/employees.controller';
import { EmployeesService } from './employees/employees.service';
import { FaceService } from './face/face.service';
import { HealthController } from './health.controller';
import { EmailDriver, WhatsAppDriver } from './notifications/drivers';
import { NotificationsService } from './notifications/notifications.service';
import { ReminderScheduler } from './notifications/reminder.scheduler';
import { WhatsAppWebhookController } from './notifications/webhook.controller';
import { WhatsAppConfigService } from './notifications/whatsapp-config.service';
import { OrgController } from './org/org.controller';
import { PortalController } from './portal/portal.controller';
import { PrismaModule } from './prisma/prisma.service';
import { ReportsController } from './reports/reports.controller';
import { ReportsService } from './reports/reports.service';
import { RequestsAdminController } from './requests/requests.controller';
import { RequestsService } from './requests/requests.service';
import { IntegrationsController } from './settings/integrations.controller';
import { SettingsController } from './settings/settings.controller';
import { SettingsService } from './settings/settings.service';
import { FilesController } from './storage/files.controller';
import { StorageService } from './storage/storage.service';

@Module({
	imports: [
		PrismaModule,
		AuditCoreModule,
		JwtModule.registerAsync({ useFactory: () => ({ secret: config().JWT_SECRET, signOptions: { algorithm: 'HS256' }, verifyOptions: { algorithms: ['HS256'] } }) }),
		ScheduleModule.forRoot(),
		ThrottlerModule.forRoot({ throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }], skipIf: () => process.env.NODE_ENV === 'test' }),
	],
	controllers: [
		HealthController,
		AuthController,
		AdminsController,
		OrgController,
		EmployeesController,
		AttendanceAdminController,
		RequestsAdminController,
		PortalController,
		DashboardController,
		ReportsController,
		SettingsController,
		IntegrationsController,
		WhatsAppWebhookController,
		FilesController,
	],
	providers: [
		SessionService,
		TenantService,
		SettingsService,
		StorageService,
		EmployeesService,
		CalendarService,
		AttendanceService,
		AttendanceLinkService,
		RequestsService,
		WhatsAppConfigService,
		WhatsAppDriver,
		EmailDriver,
		NotificationsService,
		ReminderScheduler,
		FaceService,
		ReportsService,
		{ provide: APP_GUARD, useClass: ThrottlerGuard },
		{ provide: APP_GUARD, useClass: AccessGuard },
	],
})
export class AppModule implements NestModule {
	configure(consumer: MiddlewareConsumer) {
		consumer.apply(CsrfMiddleware).forRoutes('{*path}');
	}
}
