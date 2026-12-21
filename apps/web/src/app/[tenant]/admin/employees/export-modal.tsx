'use client';

import { CalendarCheck, FileDown, MapPinned, Users } from 'lucide-react';
import { useState } from 'react';
import { Button, cx, ErrorNote, Field, Modal, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { fmtDate, todayIso } from '@/lib/format';

const KINDS = [
	{ key: 'employee-details', label: 'Employee details', desc: 'ID, contact, shop / branch, designation and status', icon: Users, dated: false },
	{ key: 'attendance', label: 'Attendance (normal)', desc: 'Check-in, check-out, hours and status for each day', icon: CalendarCheck, dated: true },
	{ key: 'attendance-detailed', label: 'Attendance (enhanced)', desc: 'Who checked in, where and when, and who did not', icon: MapPinned, dated: true },
] as const;
type Kind = (typeof KINDS)[number]['key'];
type Period = 'day' | 'week' | 'month' | 'custom';
const PERIODS: { key: Period; label: string }[] = [
	{ key: 'day', label: 'Daily' },
	{ key: 'week', label: 'Weekly' },
	{ key: 'month', label: 'Monthly' },
	{ key: 'custom', label: 'Custom' },
];
const MAX_DAYS = 93;

const shift = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Monday to Sunday week containing the date. */
function weekOf(iso: string) {
	const dow = (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
	const from = shift(iso, -dow);
	return { from, to: shift(from, 6) };
}

/** PDF exports for the employee section: employee details and two attendance reports. */
export function ExportModal({ onClose, initial }: { onClose: () => void; initial?: { departmentId?: string; status?: string } }) {
	const toast = useToast();
	const ref = useApiData(() => api<{ departments: { id: string; name: string }[]; locations: { id: string; name: string }[] }>('/admin/org/reference'), []);
	const [kind, setKind] = useState<Kind>('employee-details');
	const [period, setPeriod] = useState<Period>('day');
	const [date, setDate] = useState(todayIso());
	const [month, setMonth] = useState(todayIso().slice(0, 7));
	const [from, setFrom] = useState(shift(todayIso(), -6));
	const [to, setTo] = useState(todayIso());
	const [officeLocationId, setLocationId] = useState('');
	const [departmentId, setDepartmentId] = useState(initial?.departmentId ?? '');
	const [status, setStatus] = useState(initial?.status ?? '');
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState<string | null>(null);
	const def = KINDS.find((k) => k.key === kind)!;

	const range = period === 'day' ? { from: date, to: date } : period === 'week' ? weekOf(date) : period === 'custom' ? { from, to } : null;
	const problem = !def.dated
		? null
		: period === 'month'
			? /^\d{4}-\d{2}$/.test(month)
				? null
				: 'Choose a month.'
			: !range?.from || !range.to
				? 'Choose the dates.'
				: range.to < range.from
					? 'The end date is before the start date.'
					: (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000 + 1 > MAX_DAYS
						? `Choose a range of at most ${MAX_DAYS} days.`
						: null;

	async function download() {
		setBusy(true);
		setErr(null);
		const params = new URLSearchParams({
			format: 'pdf',
			...(def.dated ? (period === 'month' ? { month } : { from: range!.from, to: range!.to }) : status ? { status } : {}),
			...(officeLocationId ? { officeLocationId } : {}),
			...(departmentId ? { departmentId } : {}),
		});
		try {
			const res = await fetch(`/api/admin/reports/${kind}?${params}`, { credentials: 'same-origin' });
			if (!res.ok) {
				const m = (await res.json().catch(() => null))?.message;
				throw new Error(Array.isArray(m) ? m.join('. ') : (m ?? `Export failed (${res.status})`));
			}
			const blob = await res.blob();
			const name = res.headers.get('content-disposition')?.match(/filename="(.+)"/)?.[1] ?? `${kind}.pdf`;
			const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
			a.click();
			URL.revokeObjectURL(a.href);
			toast('ok', `${def.label} report downloaded`);
			onClose();
		} catch (e) {
			setErr(errorText(e));
		} finally {
			setBusy(false);
		}
	}

	return (
		<Modal
			open
			onClose={onClose}
			title="Export reports"
			description="Download a PDF of employee details or attendance."
			footer={
				<>
					<Button variant="secondary" onClick={onClose}>Cancel</Button>
					<Button onClick={download} loading={busy} disabled={!!problem}><FileDown className="size-4" /> Download PDF</Button>
				</>
			}
		>
			<div className="space-y-5">
				<div className="space-y-2" role="radiogroup" aria-label="Report">
					{KINDS.map((k) => (
						<button
							key={k.key}
							type="button"
							role="radio"
							aria-checked={kind === k.key}
							onClick={() => (setKind(k.key), setErr(null))}
							className={cx('flex w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition', kind === k.key ? 'border-accent bg-accent-soft/60' : 'border-line hover:bg-surface-2/60')}
						>
							<span className={cx('grid size-9 shrink-0 place-items-center rounded-lg', kind === k.key ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-ink-2')}><k.icon className="size-4" strokeWidth={1.8} /></span>
							<span className="min-w-0">
								<span className="block text-[14px] font-semibold">{k.label}</span>
								<span className="block text-[12.5px] text-muted">{k.desc}</span>
							</span>
						</button>
					))}
				</div>

				{def.dated && (
					<div className="space-y-3">
						<div>
							<div className="label">Period</div>
							<div className="grid grid-cols-4 gap-1 rounded-lg border border-line bg-surface-2 p-0.5">
								{PERIODS.map((p) => (
									<button key={p.key} type="button" onClick={() => setPeriod(p.key)} className={cx('rounded-md py-1.5 text-[12.5px] font-medium transition', period === p.key ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}>
										{p.label}
									</button>
								))}
							</div>
						</div>
						{period === 'day' && <Field label="Date"><input className="input" type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
						{period === 'week' && (
							<Field label="Any day in the week" hint={range?.from ? `${fmtDate(range.from)} – ${fmtDate(range.to)} (Monday to Sunday)` : undefined}>
								<input className="input" type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
							</Field>
						)}
						{period === 'month' && <Field label="Month"><input className="input" type="month" max={todayIso().slice(0, 7)} value={month} onChange={(e) => setMonth(e.target.value)} /></Field>}
						{period === 'custom' && (
							<div className="grid grid-cols-2 gap-3">
								<Field label="From"><input className="input" type="date" max={todayIso()} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
								<Field label="To"><input className="input" type="date" min={from} max={todayIso()} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
							</div>
						)}
					</div>
				)}

				<div className="grid gap-3 sm:grid-cols-2">
					<Field label="Shop / branch">
						<select className="input" value={officeLocationId} onChange={(e) => setLocationId(e.target.value)}>
							<option value="">All shops / branches</option>
							{ref.data?.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
						</select>
					</Field>
					<Field label="Department">
						<select className="input" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
							<option value="">All departments</option>
							{ref.data?.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
						</select>
					</Field>
					{!def.dated && (
						<Field label="Employment status">
							<select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
								<option value="">All statuses</option>
								<option value="ACTIVE">Active</option>
								<option value="ON_NOTICE">On notice</option>
								<option value="INACTIVE">Inactive</option>
							</select>
						</Field>
					)}
				</div>

				{def.dated && <p className="text-[12px] text-muted">The report shows when it was generated, the selected period, and totals for employees, checked in and not checked in.</p>}
				{(err || problem) && <ErrorNote message={err ?? problem!} />}
			</div>
		</Modal>
	);
}
