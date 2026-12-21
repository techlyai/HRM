import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Employee, EmployeeRequest, Prisma, RequestType, Shift } from '@prisma/client';
import { DateTime } from 'luxon';
import { z } from 'zod';
import { AttendanceService } from '../attendance/attendance.service';
import { CalendarService } from '../attendance/calendar.service';
import { AuditService } from '../common/audit.service';
import type { AdminSession, RequestContext } from '../common/auth';
import { approvePermissionFor } from '../common/permissions';
import { dateOnly, hhmmToMinutes, isoOf, isoWeekday, localDate, localDateTime } from '../common/time';
import { parse, zDate, zTime } from '../common/validation';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ApprovalStep, moduleKeyFor, resolveSettings, TenantSettings } from '../settings/settings.schema';

const TYPE_LABEL: Record<RequestType, string> = { LEAVE: 'leave', PERMISSION: 'permission', MISSED_PUNCH: 'missed punch', WEEK_OFF: 'week off' };

const common = { reason: z.string().trim().max(1000).optional().nullable(), extraFields: z.record(z.string(), z.unknown()).optional() };
const leaveSchema = z.object({ leaveTypeId: z.string().uuid(), fromDate: zDate, toDate: zDate, halfDay: z.boolean().optional(), ...common });
const permissionSchema = z.object({ date: zDate, fromTime: zTime, toTime: zTime, ...common });
const missedPunchSchema = z.object({ date: zDate, punchType: z.enum(['IN', 'OUT']), time: zTime, ...common });
const weekOffSchema = z.object({ date: zDate, ...common });
/** Week off requests can be raised at most this many days ahead. */
const WEEK_OFF_MAX_AHEAD_DAYS = 60;

type ModuleCfg = TenantSettings['modules']['leave'] | TenantSettings['modules']['permission'] | TenantSettings['modules']['missedPunch'] | TenantSettings['modules']['weekOff'];

/** Validate admin-configured fields: the reason field and up to 10 custom fields. */
export function validateFormFields(cfg: ModuleCfg, reason: string | null | undefined, extra: Record<string, unknown> = {}) {
	const errors: string[] = [];
	const r = cfg.fields.reason;
	const cleanReason = r.enabled ? (reason ?? '').trim() || null : null;
	if (r.enabled && r.required && !cleanReason) errors.push(`${r.label} is required`);
	const out: Record<string, string | number> = {};
	for (const f of cfg.customFields) {
		const v = extra[f.key];
		const empty = v === undefined || v === null || v === '';
		if (empty) {
			if (f.required) errors.push(`${f.label} is required`);
			continue;
		}
		if (f.type === 'number') {
			const n = Number(v);
			if (!Number.isFinite(n)) errors.push(`${f.label} must be a number`);
			else out[f.key] = n;
		} else if (f.type === 'date') {
			if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) errors.push(`${f.label} must be a date`);
			else out[f.key] = v;
		} else if (f.type === 'select') {
			if (typeof v !== 'string' || !(f.options ?? []).includes(v)) errors.push(`${f.label} has an invalid choice`);
			else out[f.key] = v;
		} else {
			out[f.key] = String(v).slice(0, f.type === 'textarea' ? 2000 : 200);
		}
	}
	if (errors.length) throw new BadRequestException(errors);
	return { reason: cleanReason, extraFields: out };
}

@Injectable()
export class RequestsService {
	constructor(
		private readonly prisma: PrismaService,
		private readonly calendar: CalendarService,
		private readonly attendance: AttendanceService,
		private readonly notifications: NotificationsService,
		private readonly audit: AuditService,
	) {}

	private async context(employee: Employee) {
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: employee.tenantId } });
		const emp = await this.prisma.employee.findUniqueOrThrow({ where: { id: employee.id }, include: { shift: true } });
		return { tenant, settings: resolveSettings(tenant.settings), emp, today: localDate(new Date(), tenant.timezone) };
	}

	private static monthRange(iso: string) {
		const d = DateTime.fromISO(iso);
		return { from: d.startOf('month').toISODate()!, to: d.endOf('month').toISODate()! };
	}

	/** Monday to Sunday week containing the date. */
	private static weekRange(iso: string) {
		const d = DateTime.fromISO(iso).startOf('week');
		return { from: d.toISODate()!, to: d.plus({ days: 6 }).toISODate()! };
	}

	private static addDays(iso: string, n: number) {
		return DateTime.fromISO(iso).plus({ days: n }).toISODate()!;
	}

	async submit(employee: Employee, type: RequestType, body: unknown) {
		const { tenant, settings, emp, today } = await this.context(employee);
		const cfg = settings.modules[moduleKeyFor(type)];
		if (!cfg.enabled) throw new ForbiddenException(`${TYPE_LABEL[type]} requests are turned off`);

		let data: Prisma.EmployeeRequestUncheckedCreateInput;
		// Checks that must hold at the moment of insert; run inside the transaction under the employee lock.
		let guard: ((tx: Prisma.TransactionClient) => Promise<void>) | null = null;
		if (type === 'LEAVE') {
			const input = parse(leaveSchema, body);
			const leaveCfg = settings.modules.leave;
			const fields = validateFormFields(leaveCfg, input.reason, input.extraFields);
			if (input.toDate < input.fromDate) throw new BadRequestException('End date must be on or after the start date');
			if (input.fromDate < RequestsService.addDays(today, -leaveCfg.maxBackdateDays)) {
				throw new BadRequestException(`Leave can be applied at most ${leaveCfg.maxBackdateDays} day(s) in the past`);
			}
			if (input.fromDate >= today && input.fromDate < RequestsService.addDays(today, leaveCfg.minNoticeDays)) {
				throw new BadRequestException(`Leave needs at least ${leaveCfg.minNoticeDays} day(s) notice`);
			}
			const lt = await this.prisma.leaveType.findFirst({ where: { id: input.leaveTypeId, tenantId: tenant.id, isActive: true } });
			if (!lt) throw new BadRequestException('Leave type not found');
			const halfDay = !!input.halfDay;
			if (halfDay && (!leaveCfg.allowHalfDay || input.fromDate !== input.toDate)) {
				throw new BadRequestException('Half-day leave must be a single day and allowed by policy');
			}
			const holidays = await this.calendar.holidays(tenant.id, input.fromDate, input.toDate);
			const workDays = emp.shift?.workDays ?? [1, 2, 3, 4, 5, 6];
			// Week offs inside the period: an approved one is a non-working day (not charged); a pending one must be settled first.
			const weekOffs = await this.prisma.employeeRequest.findMany({
				where: { employeeId: emp.id, type: 'WEEK_OFF', status: { in: ['PENDING', 'APPROVED'] }, fromDate: { gte: dateOnly(input.fromDate), lte: dateOnly(input.toDate) } },
				select: { status: true, fromDate: true },
			});
			const pendingOff = weekOffs.find((w) => w.status === 'PENDING');
			if (pendingOff) throw new ConflictException(`You have a week off request waiting for approval on ${isoOf(pendingOff.fromDate)}. Cancel it or wait for the decision before applying leave for that date`);
			const offDays = weekOffs.filter((w) => {
				const iso = isoOf(w.fromDate);
				return workDays.includes(isoWeekday(iso)) && !holidays.has(iso);
			}).length;
			const full = CalendarService.workingDays(input.fromDate, input.toDate, workDays, holidays) - offDays;
			const days = halfDay ? Math.min(0.5, full) : full;
			if (days <= 0) throw new BadRequestException('The selected dates have no working days');
			if (days > leaveCfg.maxDaysPerRequest) throw new BadRequestException(`A single request can be at most ${leaveCfg.maxDaysPerRequest} day(s)`);
			const overlap = await this.prisma.employeeRequest.findFirst({
				where: {
					employeeId: emp.id,
					type: 'LEAVE',
					status: { in: ['PENDING', 'APPROVED'] },
					fromDate: { lte: dateOnly(input.toDate) },
					toDate: { gte: dateOnly(input.fromDate) },
				},
			});
			if (overlap) throw new ConflictException('You already have leave applied for these dates');
			const balance = await this.balanceFor(emp.id, lt, Number(input.fromDate.slice(0, 4)));
			if (days > balance.available) throw new BadRequestException(`Not enough ${lt.name} balance (available ${balance.available})`);
			data = {
				tenantId: tenant.id,
				employeeId: emp.id,
				type,
				leaveTypeId: lt.id,
				fromDate: dateOnly(input.fromDate),
				toDate: dateOnly(input.toDate),
				days,
				...fields,
			};
		} else if (type === 'PERMISSION') {
			const input = parse(permissionSchema, body);
			const pCfg = settings.modules.permission;
			const fields = validateFormFields(pCfg, input.reason, input.extraFields);
			const minutes = hhmmToMinutes(input.toTime) - hhmmToMinutes(input.fromTime);
			if (minutes <= 0) throw new BadRequestException('End time must be after start time');
			if (minutes > pCfg.maxMinutesPerRequest) throw new BadRequestException(`A permission can be at most ${pCfg.maxMinutesPerRequest} minutes`);
			if (input.date < RequestsService.addDays(today, -pCfg.maxBackdateDays)) {
				throw new BadRequestException(`Permission can be requested at most ${pCfg.maxBackdateDays} day(s) in the past`);
			}
			if (input.date > RequestsService.addDays(today, 60)) throw new BadRequestException('Permission can be requested at most 60 days ahead');
			const month = RequestsService.monthRange(input.date);
			const used = await this.prisma.employeeRequest.count({
				where: { employeeId: emp.id, type, status: { in: ['PENDING', 'APPROVED'] }, fromDate: { gte: dateOnly(month.from), lte: dateOnly(month.to) } },
			});
			if (used >= pCfg.maxPerMonth) throw new BadRequestException(`Monthly limit of ${pCfg.maxPerMonth} permission request(s) reached`);
			data = {
				tenantId: tenant.id,
				employeeId: emp.id,
				type,
				fromDate: dateOnly(input.date),
				toDate: dateOnly(input.date),
				fromTime: input.fromTime,
				toTime: input.toTime,
				minutes,
				...fields,
			};
		} else if (type === 'WEEK_OFF') {
			const input = parse(weekOffSchema, body);
			const wCfg = settings.modules.weekOff;
			const fields = validateFormFields(wCfg, input.reason, input.extraFields);
			const date = input.date;
			if (date < isoOf(emp.joiningDate)) throw new BadRequestException('This date is before your joining date');
			if (date < RequestsService.addDays(today, -wCfg.maxBackdateDays)) {
				throw new BadRequestException(wCfg.maxBackdateDays ? `A week off can be requested at most ${wCfg.maxBackdateDays} day(s) in the past` : 'A week off cannot be requested for a past date');
			}
			if (date >= today && date < RequestsService.addDays(today, wCfg.minNoticeDays)) {
				throw new BadRequestException(`A week off needs at least ${wCfg.minNoticeDays} day(s) notice`);
			}
			if (date > RequestsService.addDays(today, WEEK_OFF_MAX_AHEAD_DAYS)) throw new BadRequestException(`A week off can be requested at most ${WEEK_OFF_MAX_AHEAD_DAYS} days ahead`);
			const workDays = emp.shift?.workDays ?? [1, 2, 3, 4, 5, 6];
			if (!workDays.includes(isoWeekday(date))) throw new BadRequestException('This day is already your weekly off');
			const holidays = await this.calendar.holidays(tenant.id, date, date);
			if (holidays.has(date)) throw new BadRequestException(`This day is already a holiday (${holidays.get(date)})`);
			const week = RequestsService.weekRange(date);
			guard = async (tx) => {
				const day = await tx.attendanceDay.findUnique({ where: { employeeId_workDate: { employeeId: emp.id, workDate: dateOnly(date) } } });
				if (day?.firstIn) throw new ConflictException('You have already checked in on this date, so it cannot be a week off');
				const sameWeek = await tx.employeeRequest.findMany({
					where: { employeeId: emp.id, type: 'WEEK_OFF', status: { in: ['PENDING', 'APPROVED'] }, fromDate: { gte: dateOnly(week.from), lte: dateOnly(week.to) } },
					select: { fromDate: true },
				});
				if (sameWeek.some((r) => isoOf(r.fromDate) === date)) throw new ConflictException('You already have a week off request for this date');
				if (sameWeek.length >= wCfg.maxPerWeek) throw new BadRequestException(`You can take ${wCfg.maxPerWeek} week off day(s) in a week (Monday to Sunday)`);
				const leave = await tx.employeeRequest.findFirst({
					where: { employeeId: emp.id, type: 'LEAVE', status: { in: ['PENDING', 'APPROVED'] }, fromDate: { lte: dateOnly(date) }, toDate: { gte: dateOnly(date) } },
				});
				if (leave) throw new ConflictException('You already have leave applied for this date');
			};
			data = {
				tenantId: tenant.id,
				employeeId: emp.id,
				type,
				fromDate: dateOnly(date),
				toDate: dateOnly(date),
				days: 1,
				...fields,
			};
		} else {
			const input = parse(missedPunchSchema, body);
			const mCfg = settings.modules.missedPunch;
			const fields = validateFormFields(mCfg, input.reason, input.extraFields);
			if (input.date > today) throw new BadRequestException('A missed punch cannot be in the future');
			if (input.date < RequestsService.addDays(today, -mCfg.maxBackdateDays)) {
				throw new BadRequestException(`Missed punches can be raised at most ${mCfg.maxBackdateDays} day(s) back`);
			}
			if (localDateTime(input.date, input.time, tenant.timezone) > new Date()) throw new BadRequestException('A missed punch cannot be in the future');
			const month = RequestsService.monthRange(input.date);
			const used = await this.prisma.employeeRequest.count({
				where: { employeeId: emp.id, type, status: { in: ['PENDING', 'APPROVED'] }, fromDate: { gte: dateOnly(month.from), lte: dateOnly(month.to) } },
			});
			if (used >= mCfg.maxPerMonth) throw new BadRequestException(`Monthly limit of ${mCfg.maxPerMonth} missed punch request(s) reached`);
			const dup = await this.prisma.employeeRequest.findFirst({
				where: { employeeId: emp.id, type, status: 'PENDING', fromDate: dateOnly(input.date), punchType: input.punchType },
			});
			if (dup) throw new ConflictException('A pending request for this punch already exists');
			data = {
				tenantId: tenant.id,
				employeeId: emp.id,
				type,
				fromDate: dateOnly(input.date),
				toDate: dateOnly(input.date),
				fromTime: input.time,
				punchType: input.punchType,
				...fields,
			};
		}

		const req = await this.prisma.$transaction(async (tx) => {
			if (guard) {
				// Same lock as punches: a week off and a check-in for one day cannot both slip through.
				await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${emp.id}))::text`;
				await guard(tx);
			}
			const r = await tx.employeeRequest.create({ data });
			await tx.requestAction.create({ data: { requestId: r.id, step: 0, action: 'SUBMITTED', note: null } });
			return r;
		});
		await this.notifyApprovers(req, emp, cfg.approvalSteps);
		return req;
	}

	async balanceFor(employeeId: string, lt: { id: string; annualQuota: number }, year: number) {
		const rows = await this.prisma.employeeRequest.findMany({
			where: {
				employeeId,
				type: 'LEAVE',
				leaveTypeId: lt.id,
				status: { in: ['PENDING', 'APPROVED'] },
				fromDate: { gte: dateOnly(`${year}-01-01`), lte: dateOnly(`${year}-12-31`) },
			},
			select: { status: true, days: true },
		});
		const used = rows.filter((r) => r.status === 'APPROVED').reduce((s, r) => s + (r.days ?? 0), 0);
		const pending = rows.filter((r) => r.status === 'PENDING').reduce((s, r) => s + (r.days ?? 0), 0);
		return { quota: lt.annualQuota, used, pending, available: Math.max(0, lt.annualQuota - used - pending) };
	}

	async balances(employee: Employee) {
		const types = await this.prisma.leaveType.findMany({ where: { tenantId: employee.tenantId, isActive: true }, orderBy: { name: 'asc' } });
		const year = new Date().getUTCFullYear();
		return Promise.all(types.map(async (t) => ({ id: t.id, name: t.name, code: t.code, paid: t.paid, ...(await this.balanceFor(employee.id, t, year)) })));
	}

	listMine(employee: Employee, type?: RequestType) {
		return this.prisma.employeeRequest.findMany({
			where: { employeeId: employee.id, ...(type ? { type } : {}) },
			include: { leaveType: true, actions: { orderBy: { createdAt: 'asc' } } },
			orderBy: { createdAt: 'desc' },
			take: 100,
		});
	}

	async cancel(employee: Employee, id: string) {
		const r = await this.prisma.employeeRequest.updateMany({
			where: { id, employeeId: employee.id, status: 'PENDING' },
			data: { status: 'CANCELLED' },
		});
		if (r.count !== 1) throw new NotFoundException('Pending request not found');
		await this.prisma.requestAction.create({ data: { requestId: id, step: 0, action: 'CANCELLED' } });
		return { ok: true };
	}

	// ---------------- Approvals ----------------

	private stepsFor(settings: TenantSettings, type: RequestType): ApprovalStep[] {
		return settings.modules[moduleKeyFor(type)].approvalSteps;
	}

	/** Can this admin act on the request at its current step? */
	async canAct(admin: AdminSession, req: EmployeeRequest & { employee: Employee }, steps: ApprovalStep[]): Promise<boolean> {
		if (req.status !== 'PENDING') return false;
		if (admin.user.employeeId && admin.user.employeeId === req.employeeId) return false; // no self-approval
		if (admin.isSuper) return true;
		if (!admin.permissions.has(approvePermissionFor(req.type))) return false;
		const step = steps[Math.min(req.currentStep, steps.length - 1)];
		if (step === 'SUPER_ADMIN') return false;
		if (step === 'ADMIN') return true;
		// REPORTING_MANAGER: the admin linked to the employee's manager. Falls back to any permitted admin
		// when the manager has no active admin login (otherwise the request could never be decided).
		const managerId = req.employee.reportingManagerId;
		if (managerId && admin.user.employeeId === managerId) return true;
		if (!managerId) return true;
		const managerHasLogin = await this.prisma.user.count({ where: { tenantId: admin.tenantId, employeeId: managerId, isActive: true, role: { not: 'EMPLOYEE' } } });
		return managerHasLogin === 0;
	}

	async adminList(admin: AdminSession, q: { status?: string; type?: string; employeeId?: string; mine?: string }) {
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: admin.tenantId } });
		const settings = resolveSettings(tenant.settings);
		const rows = await this.prisma.employeeRequest.findMany({
			where: {
				tenantId: admin.tenantId,
				...(q.status ? { status: q.status as EmployeeRequest['status'] } : {}),
				...(q.type ? { type: q.type as RequestType } : {}),
				...(q.employeeId ? { employeeId: q.employeeId } : {}),
			},
			include: {
				employee: { include: { department: true } },
				leaveType: true,
				actions: { orderBy: { createdAt: 'asc' } },
			},
			orderBy: { createdAt: 'desc' },
			take: 300,
		});
		const withFlags = await Promise.all(
			rows.map(async (r) => {
				const steps = this.stepsFor(settings, r.type);
				return { ...r, steps, canAct: await this.canAct(admin, r, steps) };
			}),
		);
		return q.mine === '1' ? withFlags.filter((r) => r.canAct) : withFlags;
	}

	async decide(admin: AdminSession, ctx: RequestContext, id: string, body: unknown) {
		const input = parse(z.object({ action: z.enum(['APPROVE', 'REJECT']), note: z.string().trim().max(500).optional() }), body);
		const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: admin.tenantId } });
		const settings = resolveSettings(tenant.settings);

		const result = await this.prisma.$transaction(async (tx) => {
			// Lock the request row so two approvers cannot decide it twice.
			await tx.$queryRaw`SELECT id FROM "EmployeeRequest" WHERE id = ${id} AND "tenantId" = ${admin.tenantId} FOR UPDATE`;
			const req = await tx.employeeRequest.findFirst({ where: { id, tenantId: admin.tenantId }, include: { employee: true } });
			if (!req) throw new NotFoundException('Request not found');
			if (req.status !== 'PENDING') throw new ConflictException(`This request is already ${req.status.toLowerCase()}`);
			const steps = this.stepsFor(settings, req.type);
			if (!(await this.canAct(admin, req, steps))) throw new ForbiddenException('You cannot act on this request at its current approval step');

			const step = Math.min(req.currentStep, steps.length - 1);
			await tx.requestAction.create({
				data: { requestId: id, step, action: input.action === 'APPROVE' ? 'APPROVED' : 'REJECTED', actorUserId: admin.user.id, note: input.note ?? null },
			});
			let final: 'APPROVED' | 'REJECTED' | null = null;
			let updated: EmployeeRequest;
			if (input.action === 'REJECT') {
				final = 'REJECTED';
				updated = await tx.employeeRequest.update({ where: { id }, data: { status: 'REJECTED' } });
			} else if (step + 1 < steps.length && !admin.isSuper) {
				updated = await tx.employeeRequest.update({ where: { id }, data: { currentStep: step + 1 } });
			} else {
				// Last step reached (a Super Admin approval completes the chain).
				final = 'APPROVED';
				updated = await tx.employeeRequest.update({ where: { id }, data: { status: 'APPROVED', currentStep: step } });
				if (req.type === 'MISSED_PUNCH') {
					const dateIso = isoOf(req.fromDate);
					const effective = localDateTime(dateIso, req.fromTime!, tenant.timezone);
					await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${req.employeeId}))::text`;
					await this.attendance.insertApproved(tx, req.employee, req.punchType!, dateIso, effective, 'MISSED_PUNCH', {
						actorUserId: admin.user.id,
						note: req.reason,
						requestId: req.id,
					});
					await this.attendance.recomputeDay(tx, tenant.id, req.employeeId, dateIso, settings);
				}
			}
			await this.audit.admin(
				admin,
				ctx,
				{ action: `request.${input.action.toLowerCase()}`, entity: 'EmployeeRequest', entityId: id, before: { status: req.status, step }, after: { status: updated.status, step: updated.currentStep, note: input.note } },
				tx,
			);
			return { req, updated, final, steps };
		});

		const { req, updated, final, steps } = result;
		if (final) await this.notifyDecision(tenant, req.employee, updated, final, input.note);
		else await this.notifyApprovers(updated, req.employee, steps);
		return updated;
	}

	private period(r: EmployeeRequest) {
		const from = isoOf(r.fromDate);
		const to = isoOf(r.toDate);
		if (r.type === 'PERMISSION') return `${from} ${r.fromTime}-${r.toTime}`;
		if (r.type === 'MISSED_PUNCH') return `${from} ${r.punchType} ${r.fromTime}`;
		return from === to ? from : `${from} to ${to}`;
	}

	private async notifyDecision(tenant: { id: string; name: string }, emp: Employee, r: EmployeeRequest, decision: 'APPROVED' | 'REJECTED', note?: string) {
		const vars = {
			name: emp.firstName,
			company: tenant.name,
			request_type: TYPE_LABEL[r.type],
			period: this.period(r),
			decision: decision.toLowerCase(),
			note: note ? `Note: ${note}` : '',
		};
		await this.notifications.notifyEmployee(tenant.id, emp.id, `Your ${vars.request_type} request was ${vars.decision}`, `${vars.period}${note ? ` · ${note}` : ''}`);
		await this.notifications.enqueue(tenant.id, 'WHATSAPP', 'REQUEST_DECISION', emp.phone, vars, { employeeId: emp.id, dedupeKey: `decision:wa:${r.id}` });
		await this.notifications.enqueue(tenant.id, 'EMAIL', 'REQUEST_DECISION', emp.email, vars, { employeeId: emp.id, dedupeKey: `decision:email:${r.id}` });
	}

	private async notifyApprovers(r: EmployeeRequest, emp: Employee, steps: ApprovalStep[]) {
		const step = steps[Math.min(r.currentStep, steps.length - 1)];
		const perm = approvePermissionFor(r.type);
		const users = await this.prisma.user.findMany({
			where: {
				tenantId: r.tenantId,
				isActive: true,
				OR: [{ role: 'SUPER_ADMIN' }, ...(step !== 'SUPER_ADMIN' ? [{ role: 'ADMIN' as const, permissions: { some: { permission: perm } } }] : [])],
			},
			select: { id: true, employeeId: true, role: true },
		});
		const targets = users.filter((u) => {
			if (u.employeeId === emp.id) return false;
			if (step === 'REPORTING_MANAGER' && u.role === 'ADMIN' && emp.reportingManagerId) {
				const managerHasLogin = users.some((x) => x.employeeId === emp.reportingManagerId);
				return !managerHasLogin || u.employeeId === emp.reportingManagerId;
			}
			return true;
		});
		await this.notifications.notifyUsers(
			r.tenantId,
			targets.map((u) => u.id),
			`New ${TYPE_LABEL[r.type]} request`,
			`${emp.firstName} ${emp.lastName ?? ''} (${emp.employeeCode}) · ${this.period(r)}`,
			'/admin/requests',
		);
	}
}

export type { Shift };
