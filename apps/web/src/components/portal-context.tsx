'use client';

import { createContext, useContext } from 'react';

export interface CustomField {
	key: string;
	label: string;
	type: 'text' | 'textarea' | 'number' | 'date' | 'select';
	required: boolean;
	options?: string[];
}
interface ReqModule {
	enabled: boolean;
	fields: { reason: { enabled: boolean; required: boolean; label: string } };
	customFields: CustomField[];
}
export interface PortalMe {
	via: 'link' | 'password';
	tenant: { name: string; slug: string; timezone: string };
	employee: {
		id: string;
		employeeCode: string;
		name: string;
		aadhaarName: string;
		phone: string;
		email: string | null;
		department: string | null;
		designation: string | null;
		joiningDate: string;
		employmentType: string;
		reportingManager: string | null;
		shift: { name: string; startTime: string; endTime: string; graceMinutes: number; workDays: number[] } | null;
		officeLocation: { name: string; address: string | null; radiusMeters: number } | null;
		hasPassword: boolean;
		faceEnrolled: boolean;
		faceConsentAt: string | null;
	};
	modules: {
		leave: ReqModule & { allowHalfDay: boolean; maxDaysPerRequest: number };
		permission: ReqModule & { maxMinutesPerRequest: number };
		missedPunch: ReqModule & { maxBackdateDays: number };
		weekOff: ReqModule & { maxPerWeek: number; minNoticeDays: number; maxBackdateDays: number };
		attendanceHistory: { enabled: boolean };
		monthlyAttendance: { enabled: boolean };
		shiftDetails: { enabled: boolean };
		holidayCalendar: { enabled: boolean };
		profile: { enabled: boolean };
		notifications: { enabled: boolean };
	};
	face: { enabled: boolean; requiredForPunch: boolean };
	selfieRequired: boolean;
	unreadNotifications: number;
}

export const PortalCtx = createContext<{ me: PortalMe; reload: () => void; base: string } | null>(null);
export function usePortal() {
	const c = useContext(PortalCtx);
	if (!c) throw new Error('usePortal outside portal');
	return c;
}
