'use client';

import { FileDown, Plus, Search, Users } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useAdmin } from '@/components/admin-context';
import { Card, Empty, ErrorNote, Loading, PageHeader, StatusBadge, useApiData } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate, initials, titleCase, clock12 } from '@/lib/format';
import { ExportModal } from './export-modal';

interface Row {
	id: string;
	employeeCode: string;
	firstName: string;
	lastName: string | null;
	phone: string;
	status: string;
	employmentType: string;
	joiningDate: string;
	department: { name: string } | null;
	designation: { name: string } | null;
	officeLocation: { name: string } | null;
	shift: { name: string; startTime: string; endTime: string } | null;
}

export default function EmployeesPage() {
	const { base, can } = useAdmin();
	const [q, setQ] = useState('');
	const [status, setStatus] = useState('');
	const [dept, setDept] = useState('');
	const [page, setPage] = useState(1);
	const [exporting, setExporting] = useState(false);
	// Same rule as the Reports page: downloading needs both report permissions.
	const canExport = can('reports.view') && can('reports.export');
	const ref = useApiData(() => api<{ departments: { id: string; name: string }[] }>('/admin/org/reference'), []);
	const { data, error, loading } = useApiData(
		() => api<{ total: number; page: number; pageSize: number; rows: Row[] }>(`/admin/employees?${new URLSearchParams({ search: q, status, departmentId: dept, page: String(page), pageSize: '25' })}`),
		[q, status, dept, page],
	);

	return (
		<>
			<PageHeader
				eyebrow="People"
				title="Employees"
				description="Everyone in your organisation, with their shift, location and status."
				actions={
					<>
						{canExport && (
							<button className="btn btn-secondary" onClick={() => setExporting(true)}>
								<FileDown className="size-4" /> Export
							</button>
						)}
						{can('employees.create') && (
							<Link href={`${base}/employees/new`} className="btn btn-primary">
								<Plus className="size-4" /> Onboard employee
							</Link>
						)}
					</>
				}
			/>
			{exporting && <ExportModal onClose={() => setExporting(false)} initial={{ departmentId: dept, status }} />}
			<Card>
				<div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3.5">
					<div className="relative min-w-[240px] flex-1">
						<Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
						<input className="input pl-9" placeholder="Search name, code, phone or email" value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} />
					</div>
					<select className="input w-auto" value={dept} onChange={(e) => (setDept(e.target.value), setPage(1))}>
						<option value="">All departments</option>
						{ref.data?.departments.map((d) => (
							<option key={d.id} value={d.id}>{d.name}</option>
						))}
					</select>
					<select className="input w-auto" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))}>
						<option value="">All statuses</option>
						<option value="ACTIVE">Active</option>
						<option value="ON_NOTICE">On notice</option>
						<option value="INACTIVE">Inactive</option>
					</select>
				</div>
				{error && <div className="p-5"><ErrorNote message={error} /></div>}
				{loading && !data ? (
					<Loading />
				) : !data?.rows.length ? (
					<Empty icon={<Users className="size-5" />} title={q || status || dept ? 'No matching employees' : 'No employees yet'} description={q ? 'Try a different search.' : 'Onboard your first employee to start tracking attendance.'} />
				) : (
					<>
						<div className="overflow-x-auto">
							<table className="table-pro">
								<thead>
									<tr>
										<th>Employee</th>
										<th>Department</th>
										<th>Location</th>
										<th>Shift</th>
										<th>Joined</th>
										<th>Status</th>
									</tr>
								</thead>
								<tbody>
									{data.rows.map((e) => {
										const name = [e.firstName, e.lastName].filter(Boolean).join(' ');
										return (
											<tr key={e.id} className="cursor-pointer" onClick={() => (window.location.href = `${base}/employees/${e.id}`)}>
												<td>
													<Link href={`${base}/employees/${e.id}`} className="flex items-center gap-3">
														<span className="grid size-9 place-items-center rounded-full bg-accent-soft text-[12px] font-semibold text-accent">{initials(name)}</span>
														<span>
															<span className="block font-medium">{name}</span>
															<span className="num block text-[12px] text-muted">{e.employeeCode} · {e.designation?.name ?? titleCase(e.employmentType)}</span>
														</span>
													</Link>
												</td>
												<td>{e.department?.name ?? <span className="text-muted">—</span>}</td>
												<td>{e.officeLocation?.name ?? <span className="text-out">Not assigned</span>}</td>
												<td className="num text-[13px]">{e.shift ? `${clock12(e.shift.startTime)} – ${clock12(e.shift.endTime)}` : '—'}</td>
												<td className="text-muted">{fmtDate(e.joiningDate)}</td>
												<td><StatusBadge status={e.status} /></td>
											</tr>
										);
									})}
								</tbody>
							</table>
						</div>
						<div className="flex items-center justify-between border-t border-line px-5 py-3 text-[12.5px] text-muted">
							<span>
								{(data.page - 1) * data.pageSize + 1}–{Math.min(data.total, data.page * data.pageSize)} of {data.total}
							</span>
							<div className="flex gap-2">
								<button className="btn btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
								<button className="btn btn-secondary btn-sm" disabled={page * data.pageSize >= data.total} onClick={() => setPage(page + 1)}>Next</button>
							</div>
						</div>
					</>
				)}
			</Card>
		</>
	);
}
