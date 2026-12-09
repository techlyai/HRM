import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AttendanceLinkService } from '../attendance/link.service';
import { Admin, AdminAccess, AdminSession, ReqCtx, RequestContext } from '../common/auth';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { MAX_DOCUMENT_BYTES } from '../storage/storage.service';
import { DOCUMENT_TYPES, EmployeesService } from './employees.service';

@Controller('admin/employees')
export class EmployeesController {
	constructor(
		private readonly employees: EmployeesService,
		private readonly prisma: PrismaService,
		private readonly links: AttendanceLinkService,
		private readonly notifications: NotificationsService,
	) {}

	@AdminAccess('employees.view')
	@Get()
	list(@Admin() a: AdminSession, @Query() q: Record<string, string>) {
		return this.employees.list(a.tenantId, q);
	}

	@AdminAccess('employees.view')
	@Get('options')
	async options(@Admin() a: AdminSession) {
		const rows = await this.prisma.employee.findMany({
			where: { tenantId: a.tenantId, status: { not: 'INACTIVE' } },
			select: { id: true, firstName: true, lastName: true, employeeCode: true },
			orderBy: { firstName: 'asc' },
		});
		return { rows, documentTypes: DOCUMENT_TYPES };
	}

	@AdminAccess('employees.create')
	@Post()
	create(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Body() body: unknown) {
		return this.employees.create(a, ctx, body);
	}

	@AdminAccess('employees.view')
	@Get(':id')
	get(@Admin() a: AdminSession, @Param('id', ParseUUIDPipe) id: string) {
		return this.employees.get(a.tenantId, id);
	}

	@AdminAccess('employees.edit')
	@Patch(':id')
	update(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
		return this.employees.update(a, ctx, id, body);
	}

	@AdminAccess('employees.edit')
	@HttpCode(200)
	@Post(':id/reset-portal-password')
	reset(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
		return this.employees.resetPortalPassword(a, ctx, id);
	}

	@AdminAccess('attendance.view')
	@HttpCode(200)
	@Post(':id/send-attendance-link')
	async sendLink(@Admin() a: AdminSession, @Param('id', ParseUUIDPipe) id: string) {
		const emp = await this.prisma.employee.findFirst({ where: { id, tenantId: a.tenantId, status: { not: 'INACTIVE' } } });
		if (!emp) throw new NotFoundException('Employee not found');
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: a.tenantId } });
		const ttl = 30;
		const link = await this.links.create(tenant, emp.id, ttl);
		const msg = await this.notifications.enqueue(tenant.id, 'WHATSAPP', 'ATTENDANCE_LINK', emp.phone, {
			name: emp.firstName,
			company: tenant.name,
			valid_minutes: ttl,
			link: link.url,
		}, { employeeId: emp.id });
		return { queued: !!msg, messageId: msg?.id ?? null };
	}

	@AdminAccess('employees.documents')
	@Post(':id/documents')
	@UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1 } }))
	upload(
		@Admin() a: AdminSession,
		@ReqCtx() ctx: RequestContext,
		@Param('id', ParseUUIDPipe) id: string,
		@Body('docType') docType: string,
		@UploadedFile() file: Express.Multer.File,
	) {
		return this.employees.uploadDocument(a, ctx, id, docType, file);
	}

	@AdminAccess('employees.documents')
	@Get(':id/documents/:docId/url')
	docUrl(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Param('docId', ParseUUIDPipe) docId: string) {
		return this.employees.documentUrl(a, ctx, id, docId);
	}

	/** Stores OCR text extracted client-side (optional feature; the admin reviews it before using it). */
	@AdminAccess('employees.documents')
	@HttpCode(200)
	@Post(':id/documents/:docId/ocr')
	async ocr(@Admin() a: AdminSession, @Param('docId', ParseUUIDPipe) docId: string, @Body('text') text: string) {
		await this.employees.saveOcr(a.tenantId, docId, String(text ?? ''));
		return { ok: true };
	}
}
