import { Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AuditService } from '../common/audit.service';
import { Admin, AdminAccess, AdminSession, ReqCtx, RequestContext, SuperAdminOnly } from '../common/auth';
import { dateOnly } from '../common/time';
import { parse, zDate, zTime } from '../common/validation';
import { PrismaService } from '../prisma/prisma.service';

const name = z.object({ name: z.string().trim().min(1).max(80) });

const locationSchema = z.object({
	name: z.string().trim().min(1).max(80),
	address: z.string().trim().max(250).nullish(),
	latitude: z.number().min(-90).max(90),
	longitude: z.number().min(-180).max(180),
	radiusMeters: z.number().int().min(20).max(5000),
	maxAccuracyMeters: z.number().int().min(5).max(500),
	trustedIps: z.string().trim().max(500).nullish(),
	isActive: z.boolean().default(true),
});

const shiftSchema = z.object({
	name: z.string().trim().min(1).max(60),
	startTime: zTime,
	endTime: zTime,
	graceMinutes: z.number().int().min(0).max(240),
	workDays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
});

const holidaySchema = z.object({ name: z.string().trim().min(1).max(80), date: zDate, optional: z.boolean().default(false) });

const leaveTypeSchema = z.object({
	name: z.string().trim().min(1).max(60),
	code: z.string().trim().toUpperCase().regex(/^[A-Z]{1,6}$/),
	annualQuota: z.number().min(0).max(365),
	paid: z.boolean(),
	isActive: z.boolean().default(true),
});

function conflict(e: unknown, what: string): never {
	if (e instanceof Prisma.PrismaClientKnownRequestError) {
		if (e.code === 'P2002') throw new ConflictException(`A ${what} with this name already exists`);
		if (e.code === 'P2003') throw new ConflictException(`This ${what} is in use and cannot be deleted`);
	}
	throw e;
}

/** Reference data. Reading is open to any admin (needed by forms); writing needs org.manage, locations need Super Admin. */
@Controller('admin/org')
export class OrgController {
	constructor(
		private readonly prisma: PrismaService,
		private readonly audit: AuditService,
	) {}

	@AdminAccess()
	@Get('reference')
	async reference(@Admin() a: AdminSession) {
		const t = a.tenantId;
		const [departments, designations, locations, shifts, leaveTypes] = await Promise.all([
			this.prisma.department.findMany({ where: { tenantId: t }, orderBy: { name: 'asc' }, include: { _count: { select: { employees: true } } } }),
			this.prisma.designation.findMany({ where: { tenantId: t }, orderBy: { name: 'asc' }, include: { _count: { select: { employees: true } } } }),
			this.prisma.officeLocation.findMany({ where: { tenantId: t }, orderBy: { name: 'asc' }, include: { _count: { select: { employees: true } } } }),
			this.prisma.shift.findMany({ where: { tenantId: t }, orderBy: { startTime: 'asc' }, include: { _count: { select: { employees: true } } } }),
			this.prisma.leaveType.findMany({ where: { tenantId: t }, orderBy: { name: 'asc' } }),
		]);
		return { departments, designations, locations, shifts, leaveTypes };
	}

	// ----- Departments & designations -----
	private simpleModel(kind: 'departments' | 'designations') {
		return (kind === 'departments' ? this.prisma.department : this.prisma.designation) as typeof this.prisma.department;
	}

	private async createSimple(a: AdminSession, ctx: RequestContext, kind: 'departments' | 'designations', body: unknown) {
		const input = parse(name, body);
		try {
			const row = await this.simpleModel(kind).create({ data: { tenantId: a.tenantId, name: input.name } });
			await this.audit.admin(a, ctx, { action: `${kind}.create`, entity: kind, entityId: row.id, after: row });
			return row;
		} catch (e) {
			conflict(e, kind === 'departments' ? 'department' : 'designation');
		}
	}

	private async renameSimple(a: AdminSession, ctx: RequestContext, kind: 'departments' | 'designations', id: string, body: unknown) {
		const input = parse(name, body);
		const model = this.simpleModel(kind);
		const before = await model.findFirst({ where: { id, tenantId: a.tenantId } });
		if (!before) throw new NotFoundException();
		try {
			const row = await model.update({ where: { id }, data: { name: input.name } });
			await this.audit.admin(a, ctx, { action: `${kind}.update`, entity: kind, entityId: id, before, after: row });
			return row;
		} catch (e) {
			conflict(e, kind === 'departments' ? 'department' : 'designation');
		}
	}

	private async deleteSimple(a: AdminSession, ctx: RequestContext, kind: 'departments' | 'designations', id: string) {
		const model = this.simpleModel(kind);
		const before = await model.findFirst({ where: { id, tenantId: a.tenantId } });
		if (!before) throw new NotFoundException();
		try {
			await model.delete({ where: { id } });
		} catch (e) {
			conflict(e, kind === 'departments' ? 'department' : 'designation');
		}
		await this.audit.admin(a, ctx, { action: `${kind}.delete`, entity: kind, entityId: id, before });
		return { ok: true };
	}

	@AdminAccess('org.manage')
	@Post('departments')
	createDepartment(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Body() body: unknown) {
		return this.createSimple(a, ctx, 'departments', body);
	}
	@AdminAccess('org.manage')
	@Patch('departments/:id')
	renameDepartment(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
		return this.renameSimple(a, ctx, 'departments', id, body);
	}
	@AdminAccess('org.manage')
	@Delete('departments/:id')
	deleteDepartment(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
		return this.deleteSimple(a, ctx, 'departments', id);
	}
	@AdminAccess('org.manage')
	@Post('designations')
	createDesignation(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Body() body: unknown) {
		return this.createSimple(a, ctx, 'designations', body);
	}
	@AdminAccess('org.manage')
	@Patch('designations/:id')
	renameDesignation(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
		return this.renameSimple(a, ctx, 'designations', id, body);
	}
	@AdminAccess('org.manage')
	@Delete('designations/:id')
	deleteDesignation(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
		return this.deleteSimple(a, ctx, 'designations', id);
	}

	// ----- Office locations (geofences): Super Admin only -----
	@SuperAdminOnly()
	@Post('locations')
	async createLocation(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Body() body: unknown) {
		const input = parse(locationSchema, body);
		try {
			const row = await this.prisma.officeLocation.create({ data: { ...input, tenantId: a.tenantId } });
			await this.audit.admin(a, ctx, { action: 'location.create', entity: 'OfficeLocation', entityId: row.id, after: row });
			return row;
		} catch (e) {
			conflict(e, 'location');
		}
	}

	@SuperAdminOnly()
	@Patch('locations/:id')
	async updateLocation(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
		const input = parse(locationSchema.partial(), body);
		const before = await this.prisma.officeLocation.findFirst({ where: { id, tenantId: a.tenantId } });
		if (!before) throw new NotFoundException();
		try {
			const row = await this.prisma.officeLocation.update({ where: { id }, data: input });
			await this.audit.admin(a, ctx, { action: 'location.update', entity: 'OfficeLocation', entityId: id, before, after: row });
			return row;
		} catch (e) {
			conflict(e, 'location');
		}
	}

	// ----- Shifts -----
	@AdminAccess('org.manage')
	@Post('shifts')
	async createShift(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Body() body: unknown) {
		const input = parse(shiftSchema, body);
		try {
			const row = await this.prisma.shift.create({ data: { ...input, workDays: [...new Set(input.workDays)].sort(), tenantId: a.tenantId } });
			await this.audit.admin(a, ctx, { action: 'shift.create', entity: 'Shift', entityId: row.id, after: row });
			return row;
		} catch (e) {
			conflict(e, 'shift');
		}
	}

	@AdminAccess('org.manage')
	@Patch('shifts/:id')
	async updateShift(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
		const input = parse(shiftSchema.partial(), body);
		const before = await this.prisma.shift.findFirst({ where: { id, tenantId: a.tenantId } });
		if (!before) throw new NotFoundException();
		try {
			const row = await this.prisma.shift.update({
				where: { id },
				data: { ...input, ...(input.workDays ? { workDays: [...new Set(input.workDays)].sort() } : {}) },
			});
			await this.audit.admin(a, ctx, { action: 'shift.update', entity: 'Shift', entityId: id, before, after: row });
			return row;
		} catch (e) {
			conflict(e, 'shift');
		}
	}

	@AdminAccess('org.manage')
	@Delete('shifts/:id')
	async deleteShift(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
		const before = await this.prisma.shift.findFirst({ where: { id, tenantId: a.tenantId } });
		if (!before) throw new NotFoundException();
		try {
			await this.prisma.shift.delete({ where: { id } });
		} catch (e) {
			conflict(e, 'shift');
		}
		await this.audit.admin(a, ctx, { action: 'shift.delete', entity: 'Shift', entityId: id, before });
		return { ok: true };
	}

	// ----- Holidays -----
	@AdminAccess()
	@Get('holidays')
	holidays(@Admin() a: AdminSession, @Query('year') year?: string) {
		const y = Number(year) || new Date().getUTCFullYear();
		return this.prisma.holiday.findMany({
			where: { tenantId: a.tenantId, date: { gte: dateOnly(`${y}-01-01`), lte: dateOnly(`${y}-12-31`) } },
			orderBy: { date: 'asc' },
		});
	}

	@AdminAccess('org.manage')
	@Post('holidays')
	async createHoliday(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Body() body: unknown) {
		const input = parse(holidaySchema, body);
		try {
			const row = await this.prisma.holiday.create({ data: { ...input, date: dateOnly(input.date), tenantId: a.tenantId } });
			await this.audit.admin(a, ctx, { action: 'holiday.create', entity: 'Holiday', entityId: row.id, after: row });
			return row;
		} catch (e) {
			conflict(e, 'holiday');
		}
	}

	@AdminAccess('org.manage')
	@Delete('holidays/:id')
	@HttpCode(200)
	async deleteHoliday(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
		const before = await this.prisma.holiday.findFirst({ where: { id, tenantId: a.tenantId } });
		if (!before) throw new NotFoundException();
		await this.prisma.holiday.delete({ where: { id } });
		await this.audit.admin(a, ctx, { action: 'holiday.delete', entity: 'Holiday', entityId: id, before });
		return { ok: true };
	}

	// ----- Leave types -----
	@AdminAccess('org.manage')
	@Post('leave-types')
	async createLeaveType(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Body() body: unknown) {
		const input = parse(leaveTypeSchema, body);
		try {
			const row = await this.prisma.leaveType.create({ data: { ...input, tenantId: a.tenantId } });
			await this.audit.admin(a, ctx, { action: 'leave_type.create', entity: 'LeaveType', entityId: row.id, after: row });
			return row;
		} catch (e) {
			conflict(e, 'leave type');
		}
	}

	@AdminAccess('org.manage')
	@Patch('leave-types/:id')
	async updateLeaveType(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
		const input = parse(leaveTypeSchema.partial(), body);
		const before = await this.prisma.leaveType.findFirst({ where: { id, tenantId: a.tenantId } });
		if (!before) throw new NotFoundException();
		try {
			const row = await this.prisma.leaveType.update({ where: { id }, data: input });
			await this.audit.admin(a, ctx, { action: 'leave_type.update', entity: 'LeaveType', entityId: id, before, after: row });
			return row;
		} catch (e) {
			conflict(e, 'leave type');
		}
	}
}
