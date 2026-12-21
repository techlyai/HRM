import { z } from 'zod';

/**
 * Tenant-level configuration controlled by the Super Admin.
 * Stored as JSON on Tenant.settings, always read through `resolveSettings` so missing keys get defaults.
 */

export const APPROVAL_STEPS = ['REPORTING_MANAGER', 'ADMIN', 'SUPER_ADMIN'] as const;
export type ApprovalStep = (typeof APPROVAL_STEPS)[number];

const field = z.object({ enabled: z.boolean(), required: z.boolean(), label: z.string().min(1).max(60) });

const customField = z.object({
	key: z
		.string()
		.regex(/^[a-z][a-z0-9_]{1,30}$/, 'Use lowercase letters, digits and underscores'),
	label: z.string().min(1).max(60),
	type: z.enum(['text', 'textarea', 'number', 'date', 'select']),
	required: z.boolean(),
	options: z.array(z.string().max(60)).max(30).optional(),
});

const steps = z.array(z.enum(APPROVAL_STEPS)).min(1).max(3);

const requestModuleBase = {
	enabled: z.boolean(),
	approvalSteps: steps,
	fields: z.object({ reason: field }),
	customFields: z.array(customField).max(10),
};

export const settingsSchema = z.object({
	modules: z.object({
		leave: z.object({
			...requestModuleBase,
			maxDaysPerRequest: z.number().min(0.5).max(365),
			minNoticeDays: z.number().int().min(0).max(90),
			maxBackdateDays: z.number().int().min(0).max(90),
			allowHalfDay: z.boolean(),
		}),
		permission: z.object({
			...requestModuleBase,
			maxMinutesPerRequest: z.number().int().min(15).max(600),
			maxPerMonth: z.number().int().min(0).max(31),
			maxBackdateDays: z.number().int().min(0).max(31),
		}),
		missedPunch: z.object({
			...requestModuleBase,
			maxPerMonth: z.number().int().min(0).max(31),
			maxBackdateDays: z.number().int().min(0).max(31),
		}),
		// An employee asks for one extra day off in a week; once approved the day counts as a weekly off.
		weekOff: z.object({
			...requestModuleBase,
			maxPerWeek: z.number().int().min(1).max(7),
			minNoticeDays: z.number().int().min(0).max(30),
			maxBackdateDays: z.number().int().min(0).max(31),
		}),
		attendanceHistory: z.object({ enabled: z.boolean() }),
		monthlyAttendance: z.object({ enabled: z.boolean() }),
		shiftDetails: z.object({ enabled: z.boolean() }),
		holidayCalendar: z.object({ enabled: z.boolean() }),
		profile: z.object({ enabled: z.boolean() }),
		notifications: z.object({ enabled: z.boolean() }),
	}),
	geofence: z.object({
		// Additional slack on top of each location's radius (always 0 by default: outside = rejected)
		toleranceMeters: z.number().int().min(0).max(200),
		// A reading older than this (device timestamp vs server) is rejected as stale
		maxPositionAgeSeconds: z.number().int().min(10).max(600),
		// Punches scoring below this confidence are rejected
		minConfidence: z.number().int().min(0).max(100),
		// Flags a jump faster than this between consecutive punches
		maxTravelSpeedKmh: z.number().int().min(50).max(2000),
		// Reject if the device id differs from the employee's last accepted punch
		blockNewDevice: z.boolean(),
	}),
	attendance: z.object({
		// Worked minutes needed for a day to count as PRESENT (less = INCOMPLETE)
		minWorkMinutesForPresent: z.number().int().min(0).max(720),
		// Employees take a selfie with every IN/OUT; admins see it in the punch log
		selfieRequired: z.boolean(),
	}),
	whatsapp: z.object({
		enabled: z.boolean(),
		minutesBeforeShift: z.number().int().min(1).max(120),
		sendOutReminder: z.boolean(),
		linkTtlMinutes: z.number().int().min(5).max(24 * 60),
	}),
	email: z.object({ enabled: z.boolean() }),
	face: z.object({
		enabled: z.boolean(),
		requiredForPunch: z.boolean(),
		matchThreshold: z.number().min(0.3).max(0.7),
		retentionDays: z.number().int().min(30).max(3650),
	}),
});

export type TenantSettings = z.infer<typeof settingsSchema>;

const reasonField = (required: boolean) => ({ reason: { enabled: true, required, label: 'Reason' } });

export const DEFAULT_SETTINGS: TenantSettings = {
	modules: {
		leave: {
			enabled: true,
			approvalSteps: ['ADMIN'],
			fields: reasonField(true),
			customFields: [],
			maxDaysPerRequest: 15,
			minNoticeDays: 0,
			maxBackdateDays: 7,
			allowHalfDay: true,
		},
		permission: {
			enabled: true,
			approvalSteps: ['ADMIN'],
			fields: reasonField(true),
			customFields: [],
			maxMinutesPerRequest: 120,
			maxPerMonth: 3,
			maxBackdateDays: 3,
		},
		missedPunch: {
			enabled: true,
			approvalSteps: ['ADMIN'],
			fields: reasonField(true),
			customFields: [],
			maxPerMonth: 3,
			maxBackdateDays: 7,
		},
		weekOff: {
			enabled: true,
			approvalSteps: ['ADMIN'],
			fields: reasonField(false),
			customFields: [],
			maxPerWeek: 1,
			minNoticeDays: 0,
			maxBackdateDays: 7,
		},
		attendanceHistory: { enabled: true },
		monthlyAttendance: { enabled: true },
		shiftDetails: { enabled: true },
		holidayCalendar: { enabled: true },
		profile: { enabled: true },
		notifications: { enabled: true },
	},
	geofence: {
		toleranceMeters: 0,
		maxPositionAgeSeconds: 120,
		minConfidence: 40,
		maxTravelSpeedKmh: 250,
		blockNewDevice: false,
	},
	attendance: { minWorkMinutesForPresent: 240, selfieRequired: true },
	whatsapp: { enabled: true, minutesBeforeShift: 5, sendOutReminder: true, linkTtlMinutes: 240 },
	email: { enabled: true },
	face: { enabled: false, requiredForPunch: false, matchThreshold: 0.5, retentionDays: 365 },
};

function isObj(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Deep-merge stored values over defaults (arrays replace). */
export function deepMerge<T>(base: T, patch: unknown): T {
	if (!isObj(base) || !isObj(patch)) return (patch === undefined ? base : (patch as T));
	const out: Record<string, unknown> = { ...base };
	for (const [k, v] of Object.entries(patch)) {
		if (!(k in out)) continue; // drop unknown keys
		out[k] = isObj(out[k]) && isObj(v) ? deepMerge(out[k], v) : v;
	}
	return out as T;
}

export function resolveSettings(stored: unknown): TenantSettings {
	const merged = deepMerge(DEFAULT_SETTINGS, stored ?? {});
	const parsed = settingsSchema.safeParse(merged);
	return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export type RequestModuleKey = 'leave' | 'permission' | 'missedPunch' | 'weekOff';
export const moduleKeyFor = (type: 'LEAVE' | 'PERMISSION' | 'MISSED_PUNCH' | 'WEEK_OFF'): RequestModuleKey =>
	type === 'LEAVE' ? 'leave' : type === 'PERMISSION' ? 'permission' : type === 'MISSED_PUNCH' ? 'missedPunch' : 'weekOff';
