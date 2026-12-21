/**
 * Catalogue of grantable permissions. Super Admin implicitly holds every permission;
 * Admins hold only what a Super Admin assigns to them (stored per user in UserPermission).
 */
export const PERMISSIONS = {
	'dashboard.view': 'View dashboard analytics',
	'employees.view': 'View employee directory and profiles',
	'employees.create': 'Onboard new employees',
	'employees.edit': 'Edit employee records and status',
	'employees.documents': 'Upload and download employee documents',
	'attendance.view': 'View attendance registers and punch logs',
	'attendance.correct': 'Add or void attendance punches (audited)',
	'requests.view': 'View employee requests',
	'requests.leave.approve': 'Approve or reject leave requests',
	'requests.permission.approve': 'Approve or reject permission requests',
	'requests.missed_punch.approve': 'Approve or reject missed punch requests',
	'requests.week_off.approve': 'Approve or reject week off requests',
	'reports.view': 'View reports',
	'reports.export': 'Export reports (Excel, PDF, CSV)',
	'org.manage': 'Manage departments, designations, shifts, holidays and leave types',
	'notifications.view': 'View message delivery logs and retry failed messages',
	'face.manage': 'Manage face enrolment for employees',
} as const;

export type Permission = keyof typeof PERMISSIONS;

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const isPermission = (p: string): p is Permission => p in PERMISSIONS;

export const approvePermissionFor = (type: 'LEAVE' | 'PERMISSION' | 'MISSED_PUNCH' | 'WEEK_OFF'): Permission =>
	type === 'LEAVE'
		? 'requests.leave.approve'
		: type === 'PERMISSION'
			? 'requests.permission.approve'
			: type === 'MISSED_PUNCH'
				? 'requests.missed_punch.approve'
				: 'requests.week_off.approve';
