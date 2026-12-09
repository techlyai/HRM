'use client';

import { FileDown, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { useState } from 'react';
import { useAdmin } from '@/components/admin-context';
import { Button, Card, cx, Empty, ErrorNote, Field, Loading, PageHeader, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { todayIso } from '@/lib/format';

interface Report {
	title: string;
	subtitle: string;
	columns: { key: string; label: string; align?: 'left' | 'right' }[];
	rows: Record<string, string | number>[];
}

const TYPES = [
	{ key: 'daily', label: 'Daily', mode: 'date' },
	{ key: 'weekly', label: 'Weekly', mode: 'range' },
	{ key: 'monthly', label: 'Monthly', mode: 'month' },
	{ key: 'employee', label: 'Employee-wise', mode: 'range', employee: true },
	{ key: 'department', label: 'Department-wise', mode: 'range' },
	{ key: 'location', label: 'Location-wise', mode: 'range' },
	{ key: 'late', label: 'Late attendance', mode: 'range' },
	{ key: 'hours', label: 'Working hours', mode: 'range' },
	{ key: 'leave', label: 'Leave', mode: 'range' },
	{ key: 'permission', label: 'Permission', mode: 'range' },
	{ key: 'missed-punch', label: 'Missed punch', mode: 'range' },
] as const;

const weekStart = () => {
	const d = new Date();
	d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
	return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

export default function ReportsPage() {
	const { can } = useAdmin();
	const toast = useToast();
	const [type, setType] = useState<(typeof TYPES)[number]['key']>('daily');
	const [date, setDate] = useState(todayIso());
	const [month, setMonth] = useState(todayIso().slice(0, 7));
	const [from, setFrom] = useState(weekStart());
	const [to, setTo] = useState(todayIso());
	const [employeeId, setEmployeeId] = useState('');
	const [departmentId, setDepartmentId] = useState('');
	const [officeLocationId, setLocationId] = useState('');
	const [exporting, setExporting] = useState<string | null>(null);
	const def = TYPES.find((t) => t.key === type)!;
	const ref = useApiData(() => api<{ departments: { id: string; name: string }[]; locations: { id: string; name: string }[] }>('/admin/org/reference'), []);
	const emps = useApiData(() => api<{ rows: { id: string; firstName: string; lastName: string | null; employeeCode: string }[] }>('/admin/employees/options').catch(() => ({ rows: [] })), []);

	const params = new URLSearchParams({
		...(def.mode === 'date' ? { date } : def.mode === 'month' ? { month } : { from, to }),
		...(employeeId ? { employeeId } : {}),
		...(departmentId ? { departmentId } : {}),
		...(officeLocationId ? { officeLocationId } : {}),
	});
	const ready = !('employee' in def) || !!employeeId;
	const { data, error, loading } = useApiData(() => (ready ? api<Report>(`/admin/reports/${type}?${params}`) : Promise.resolve(null)), [type, params.toString()]);

	async function download(format: 'xlsx' | 'pdf' | 'csv') {
		setExporting(format);
		try {
			const res = await fetch(`/api/admin/reports/${type}?${params}&format=${format}`, { credentials: 'same-origin' });
			if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.message ?? `Export failed (${res.status})`);
			const blob = await res.blob();
			const name = res.headers.get('content-disposition')?.match(/filename="(.+)"/)?.[1] ?? `report.${format}`;
			const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
			a.click();
			URL.revokeObjectURL(a.href);
		} catch (e) {
			toast('err', errorText(e));
		} finally {
			setExporting(null);
		}
	}

	return (
		<>
			<PageHeader
				eyebrow="Insights"
				title="Reports"
				description="Accurate to the punch. Every number is computed from the attendance ledger, holidays, shifts and approved leave."
				actions={
					can('reports.export') && data && (
						<>
							<Button variant="secondary" onClick={() => download('xlsx')} loading={exporting === 'xlsx'}><FileSpreadsheet className="size-4" /> Excel</Button>
							<Button variant="secondary" onClick={() => download('pdf')} loading={exporting === 'pdf'}><FileText className="size-4" /> PDF</Button>
							<Button variant="secondary" onClick={() => download('csv')} loading={exporting === 'csv'}><FileDown className="size-4" /> CSV</Button>
							<Button variant="secondary" onClick={() => window.print()}><Printer className="size-4" /> Print</Button>
						</>
					)
				}
			/>
			<div className="grid gap-6 lg:grid-cols-[220px_1fr]">
				<nav className="no-print flex gap-1 overflow-x-auto lg:flex-col">
					{TYPES.map((t) => (
						<button key={t.key} onClick={() => setType(t.key)} className={cx('rounded-lg px-3 py-2 text-left text-[13.5px] whitespace-nowrap transition', type === t.key ? 'bg-surface font-medium shadow-sm ring-1 ring-line' : 'text-ink-2 hover:bg-surface/70')}>
							{t.label}
						</button>
					))}
				</nav>
				<div className="min-w-0">
					<Card className="no-print mb-4 p-4">
						<div className="flex flex-wrap items-end gap-3">
							{def.mode === 'date' && <Field label="Date"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
							{def.mode === 'month' && <Field label="Month"><input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></Field>}
							{def.mode === 'range' && (
								<>
									<Field label="From"><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
									<Field label="To"><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
								</>
							)}
							<Field label="Employee">
								<select className="input" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
									<option value="">{'employee' in def ? 'Select employee' : 'All employees'}</option>
									{emps.data?.rows.map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName ?? ''} · {e.employeeCode}</option>)}
								</select>
							</Field>
							<Field label="Department">
								<select className="input" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
									<option value="">All</option>
									{ref.data?.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
								</select>
							</Field>
							<Field label="Location">
								<select className="input" value={officeLocationId} onChange={(e) => setLocationId(e.target.value)}>
									<option value="">All</option>
									{ref.data?.locations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
								</select>
							</Field>
						</div>
					</Card>
					<Card className="overflow-hidden">
						{!ready ? (
							<Empty title="Choose an employee" description="This report shows one employee day by day." />
						) : error ? (
							<div className="p-5"><ErrorNote message={error} /></div>
						) : loading && !data ? (
							<Loading />
						) : data ? (
							<>
								<div className="border-b border-line px-5 py-4">
									<h2 className="text-[16px] font-semibold tracking-[-0.01em]">{data.title}</h2>
									<p className="text-[12.5px] text-muted">{data.subtitle} · {data.rows.length} row{data.rows.length === 1 ? '' : 's'}</p>
								</div>
								{data.rows.length === 0 ? (
									<Empty title="No records for this period" />
								) : (
									<div className="print-full max-h-[68vh] overflow-auto">
										<table className="table-pro">
											<thead>
												<tr>{data.columns.map((c) => <th key={c.key} className={cx(c.align === 'right' && 'text-right')}>{c.label}</th>)}</tr>
											</thead>
											<tbody>
												{data.rows.map((r, i) => (
													<tr key={i}>
														{data.columns.map((c) => (
															<td key={c.key} className={cx(c.align === 'right' && 'num text-right', ['in', 'out', 'worked', 'late', 'avg'].includes(c.key) && 'num')}>{r[c.key]}</td>
														))}
													</tr>
												))}
											</tbody>
										</table>
									</div>
								)}
							</>
						) : null}
					</Card>
				</div>
			</div>
		</>
	);
}
