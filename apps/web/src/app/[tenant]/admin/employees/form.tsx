'use client';

import { useApiData } from '@/components/ui';
import { api } from '@/lib/api';

export interface Reference {
	departments: { id: string; name: string }[];
	designations: { id: string; name: string }[];
	locations: { id: string; name: string; isActive: boolean }[];
	shifts: { id: string; name: string; startTime: string; endTime: string }[];
	leaveTypes: { id: string; name: string; code: string }[];
}

export interface EmployeeForm {
	aadhaarName: string;
	aadhaarNumber: string;
	firstName: string;
	lastName: string;
	dateOfBirth: string;
	gender: string;
	phone: string;
	email: string;
	addressLine: string;
	city: string;
	state: string;
	postalCode: string;
	departmentId: string;
	designationId: string;
	joiningDate: string;
	reportingManagerId: string;
	shiftId: string;
	officeLocationId: string;
	employmentType: string;
}

export const EMPTY_FORM: EmployeeForm = {
	aadhaarName: '', aadhaarNumber: '', firstName: '', lastName: '', dateOfBirth: '', gender: '', phone: '', email: '',
	addressLine: '', city: '', state: '', postalCode: '', departmentId: '', designationId: '', joiningDate: new Date().toISOString().slice(0, 10),
	reportingManagerId: '', shiftId: '', officeLocationId: '', employmentType: 'FULL_TIME',
};

/** Convert empty strings to null and drop the Aadhaar number when blank. */
export function toPayload(f: EmployeeForm) {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(f)) out[k] = v === '' ? null : v;
	if (!f.aadhaarNumber) delete out.aadhaarNumber;
	return out;
}

export function useReference() {
	const ref = useApiData(() => api<Reference>('/admin/org/reference'), []);
	const managers = useApiData(() => api<{ rows: { id: string; firstName: string; lastName: string | null; employeeCode: string }[]; documentTypes: string[] }>('/admin/employees/options'), []);
	return { ref, managers };
}
