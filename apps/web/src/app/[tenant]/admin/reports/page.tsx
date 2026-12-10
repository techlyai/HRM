'use client';

import { AlarmClock, Building2, CalendarDays, CalendarRange, CalendarSearch, FileClock, FileDown, FileSpreadsheet, FileText, Hourglass, MapPin, PlaneTakeoff, Printer, Timer, UserRound } from 'lucide-react';
import { useState } from 'react';
import { useAdmin } from '@/components/admin-context';
import { Button, Card, cx, Empty, ErrorNote, Field, Loading, PageHeader, StatusBadge, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { todayIso } from '@/lib/format';

interface Report {
	title: string;
	subtitle: string;
	columns: { key: string; label: string; align?: 'left' | 'right' }[];
	rows: Record<string, string | number>[];
}

const TYPES = [
	{ key: 'daily', label: 'Daily', desc: 'One day, every employee', group: 'Attendance', icon: CalendarDays, mode: 'date' },
	{ key: 'weekly', label: 'Weekly', desc: 'Totals per employee', group: 'Attendance', icon: CalendarRange, mode: 'range' },
	{ key: 'monthly', label: 'Monthly', desc: 'Full month summary', group: 'Attendance', icon: CalendarSearch, mode: 'month' },
	{ key: 'employee', label: 'Employee-wise', desc: 'One person, day by day', group: 'Breakdowns', icon: UserRound, mode: 'range', employee: true },
	{ key: 'department', label: 'Department-wise', desc: 'Compare departments', group: 'Breakdowns', icon: Building2, mode: 'range' },
	{ key: 'location', label: 'Location-wise', desc: 'Compare offices', group: 'Breakdowns', icon: MapPin, mode: 'range' },
	{ key: 'late', label: 'Late attendance', desc: 'Who came in late', group: 'Insights', icon: AlarmClock, mode: 'range' },
	{ key: 'hours', label: 'Working hours', desc: 'Hours worked per person', group: 'Insights', icon: Hourglass, mode: 'range' },
	{ key: 'leave', label: 'Leave', desc: 'Leave requests', group: 'Requests', icon: PlaneTakeoff, mode: 'range' },
	{ key: 'permission', label: 'Permission', desc: 'Short permissions', group: 'Requests', icon: Timer, mode: 'range' },
	{ key: 'missed-punch', label: 'Missed punch', desc: 'Missed punch requests', group: 'Requests', icon: FileClock, mode: 'range' },
] as const;
const GROUPS = ['Attendance', 'Breakdowns', 'Insights', 'Requests'] as const;

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
type Period = 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth' | 'last30' | 'custom';
const PERIODS: { key: Period; label: string }[] = [
	{ key: 'thisWeek', label: 'This week' },
	{ key: 'lastWeek', label: 'Last week' },
	{ key: 'thisMonth', label: 'This month' },
	{ key: 'lastMonth', label: 'Last month' },
	{ key: 'last30', label: 'Last 30 days' },
	{ key: 'custom', label: 'Custom' },
];
function periodRange(k: Exclude<Period, 'custom'>) {
	const t = new Date();
	const today = iso(t);
	const mon = new Date(t);
	mon.setDate(t.getDate() - ((t.getDay() + 6) % 7));
	if (k === 'thisWeek') return { from: iso(mon), to: today };
	if (k === 'lastWeek') {
		const a = new Date(mon);
		a.setDate(mon.getDate() - 7);
		const b = new Date(mon);
		b.setDate(mon.getDate() - 1);
		return { from: iso(a), to: iso(b) };
	}
	if (k === 'thisMonth') return { from: iso(new Date(t.getFullYear(), t.getMonth(), 1)), to: today };
	if (k === 'lastMonth') return { from: iso(new Date(t.getFullYear(), t.getMonth() - 1, 1)), to: iso(new Date(t.getFullYear(), t.getMonth(), 0)) };
	const a = new Date(t);
	a.setDate(t.getDate() - 29);
	return { from: iso(a), to: today };
}

export default function ReportsPage() {
	const { can } = useAdmin();
	const toast = useToast();
	const [type, setType] = useState<(typeof TYPES)[number]['key']>('daily');
	const [date, setDate] = useState(todayIso());
	const [month, setMonth] = useState(todayIso().slice(0, 7));
	const [period, setPeriod] = useState<Period>('thisWeek');
	const [from, setFrom] = useState(() => periodRange('thisWeek').from);
	const [to, setTo] = useState(todayIso());
	const pickPeriod = (k: Period) => {
		setPeriod(k);
		if (k !== 'custom') {
			const r = periodRange(k);
			setFrom(r.from);
			setTo(r.to);
		}
	};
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

	const statusCounts = data?.columns.some((c) => c.key === 'status')
		? Object.entries(data.rows.reduce<Record<string, number>>((m, r) => ((m[String(r.status)] = (m[String(r.status)] ?? 0) + 1), m), {})).sort((x, y) => y[1] - x[1])
		: [];
	const exportable = can('reports.export') && data && data.rows.length > 0;

	return (
		<>
			<PageHeader eyebrow="Insights" title="Reports" description="Accurate to the punch. Every number is computed from the attendance ledger, holidays, shifts and approved leave." />
			<div className="grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
				<nav className="no-print -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 lg:mx-0 lg:block lg:space-y-5 lg:overflow-visible lg:px-0">
					{GROUPS.map((g) => (
						<div key={g} className="contents lg:block">
							<div className="eyebrow mb-1.5 hidden px-2 lg:block">{g}</div>
							<div className="contents lg:block lg:space-y-0.5">
								{TYPES.filter((t) => t.group === g).map((t) => (
									<button
										key={t.key}
										onClick={() => setType(t.key)}
										className={cx(
											'flex shrink-0 items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition lg:w-full',
											type === t.key ? 'bg-surface shadow-sm ring-1 ring-line' : 'hover:bg-surface/70',
										)}
									>
										<span className={cx('grid size-8 shrink-0 place-items-center rounded-lg transition', type === t.key ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-ink-2')}>
											<t.icon className="size-4" strokeWidth={1.8} />
										</span>
										<span className="min-w-0">
											<span className={cx('block text-[13px] whitespace-nowrap', type === t.key ? 'font-semibold text-ink' : 'font-medium text-ink-2')}>{t.label}</span>
											<span className="hidden truncate text-[11.5px] text-muted lg:block">{t.desc}</span>
										</span>
									</button>
								))}
							</div>
						</div>
					))}
				</nav>

				<div className="min-w-0 space-y-4">
					<Card className="no-print p-4">
						<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
							{def.mode === 'date' && <Field label="Date"><input className="input" type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
							{def.mode === 'month' && <Field label="Month"><input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></Field>}
							{def.mode === 'range' && (
								<>
									<Field label="Period">
										<select className="input font-medium" value={period} onChange={(e) => pickPeriod(e.target.value as Period)}>
											{PERIODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
										</select>
									</Field>
									<Field label="From"><input className="input" type="date" value={from} onChange={(e) => (setPeriod('custom'), setFrom(e.target.value))} /></Field>
									<Field label="To"><input className="input" type="date" value={to} onChange={(e) => (setPeriod('custom'), setTo(e.target.value))} /></Field>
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
									<option value="">All departments</option>
									{ref.data?.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
								</select>
							</Field>
							<Field label="Location">
								<select className="input" value={officeLocationId} onChange={(e) => setLocationId(e.target.value)}>
									<option value="">All locations</option>
									{ref.data?.locations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
								</select>
							</Field>
						</div>
					</Card>

					<Card className="overflow-hidden">
						{!ready ? (
							<Empty icon={<UserRound className="size-5" />} title="Choose an employee" description="This report shows one employee day by day." />
						) : error ? (
							<div className="p-5"><ErrorNote message={error} /></div>
						) : loading && !data ? (
							<Loading />
						) : data ? (
							<>
								<div className="flex flex-wrap items-start gap-4 border-b border-line px-5 py-4">
									<div className="flex min-w-0 flex-1 items-start gap-3">
										<span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent"><def.icon className="size-5" strokeWidth={1.8} /></span>
										<div className="min-w-0">
											<h2 className="text-[16px] font-semibold tracking-[-0.01em]">{data.title}</h2>
											<p className="text-[12.5px] text-muted">{data.subtitle}</p>
										</div>
									</div>
									{exportable && (
										<div className="no-print flex flex-wrap items-center gap-1 rounded-xl bg-surface-2 p-1">
											<ExportBtn onClick={() => download('xlsx')} busy={exporting === 'xlsx'} icon={<FileSpreadsheet className="size-4 text-in" />} label="Excel" />
											<ExportBtn onClick={() => download('pdf')} busy={exporting === 'pdf'} icon={<FileText className="size-4 text-out" />} label="PDF" />
											<ExportBtn onClick={() => download('csv')} busy={exporting === 'csv'} icon={<FileDown className="size-4 text-info" />} label="CSV" />
											<ExportBtn onClick={() => window.print()} icon={<Printer className="size-4 text-ink-2" />} label="Print" />
										</div>
									)}
								</div>
								{data.rows.length > 0 && (
									<div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2/40 px-5 py-2.5 text-[12px]">
										<span className="rounded-full bg-surface px-2.5 py-1 font-medium ring-1 ring-line"><span className="num">{data.rows.length}</span> row{data.rows.length === 1 ? '' : 's'}</span>
										{statusCounts.map(([st, n]) => (
											<span key={st} className="flex items-center gap-1.5">
												<StatusBadge status={st.replace(/ /g, '_')} />
												<span className="num text-muted">{n}</span>
											</span>
										))}
									</div>
								)}
								{data.rows.length === 0 ? (
									<Empty icon={<CalendarSearch className="size-5" />} title="No records for this period" description="Try a wider date range or clear the filters." />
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
															<td key={c.key} className={cx(c.align === 'right' && 'num text-right', ['in', 'out', 'worked', 'late', 'avg', 'code', 'date'].includes(c.key) && 'num whitespace-nowrap', c.key === 'name' && 'font-medium', c.key === 'reason' ? 'min-w-56' : 'whitespace-nowrap')}>
																<Cell k={c.key} v={r[c.key]} />
															</td>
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

function ExportBtn({ onClick, busy, icon, label }: { onClick: () => void; busy?: boolean; icon: React.ReactNode; label: string }) {
	return (
		<Button variant="ghost" className="h-8 rounded-lg px-2.5 text-[12.5px] hover:bg-surface" onClick={onClick} loading={busy}>
			{icon} {label}
		</Button>
	);
}

/** Status cells become badges; percentage cells get a bar. */
function Cell({ k, v }: { k: string; v: string | number | undefined }) {
	if (v == null || v === '') return <span className="text-muted">—</span>;
	if (k === 'status') return <StatusBadge status={String(v).replace(/ /g, '_')} />;
	const pct = typeof v === 'string' && /^\d+(\.\d+)?%$/.test(v) ? parseFloat(v) : null;
	if (pct != null)
		return (
			<span className="inline-flex items-center justify-end gap-2">
				<span className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-2"><span className={cx('block h-full rounded-full', pct >= 90 ? 'bg-in' : pct >= 75 ? 'bg-warn' : 'bg-out')} style={{ width: `${Math.min(100, pct)}%` }} /></span>
				<span className="num">{v}</span>
			</span>
		);
	return <>{v}</>;
}
