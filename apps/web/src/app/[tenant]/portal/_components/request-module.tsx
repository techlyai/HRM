'use client';

import { Inbox, Plus } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { usePortal } from '@/components/portal-context';
import { Button, cx, Empty, ErrorNote, Field, Loading, StatusBadge, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { fmtDate, fmtDateTime, todayIso } from '@/lib/format';
import { useDynamicFields } from './dynamic-fields';

export type Kind = 'leave' | 'permission' | 'missed-punch' | 'week-off';
interface Req {
	id: string;
	status: string;
	fromDate: string;
	toDate: string;
	fromTime: string | null;
	toTime: string | null;
	punchType: string | null;
	days: number | null;
	minutes: number | null;
	reason: string | null;
	createdAt: string;
	leaveType: { name: string; code: string } | null;
	actions: { action: string; note: string | null; createdAt: string }[];
}
interface Balance {
	id: string;
	name: string;
	code: string;
	paid: boolean;
	quota: number;
	used: number;
	pending: number;
	available: number;
}

function summary(kind: Kind, r: Req) {
	const d = r.fromDate.slice(0, 10);
	if (kind === 'permission') return `${fmtDate(d)} · ${r.fromTime}–${r.toTime}`;
	if (kind === 'missed-punch') return `${fmtDate(d)} · ${r.punchType} at ${r.fromTime}`;
	if (kind === 'week-off') return `${fmtDate(d, { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' })} · Week off`;
	const t = r.toDate.slice(0, 10);
	return `${r.leaveType?.code ?? ''} · ${fmtDate(d)}${t !== d ? ` – ${fmtDate(t)}` : ''} · ${r.days} day${r.days === 1 ? '' : 's'}`;
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const NEW_LABEL: Record<Kind, string> = { leave: 'Apply for leave', permission: 'Request permission', 'missed-punch': 'Report a missed punch', 'week-off': 'Request a week off' };
const STATUS_EDGE: Record<string, string> = { PENDING: 'border-l-warn', APPROVED: 'border-l-in', REJECTED: 'border-l-out', CANCELLED: 'border-l-line-strong' };

export function RequestModule({ kind }: { kind: Kind }) {
	const { me } = usePortal();
	const toast = useToast();
	const cfg = kind === 'leave' ? me.modules.leave : kind === 'permission' ? me.modules.permission : kind === 'week-off' ? me.modules.weekOff : me.modules.missedPunch;
	const list = useApiData(() => api<Req[]>(`/portal/requests/${kind}`), [kind]);
	const balances = useApiData(() => (kind === 'leave' ? api<Balance[]>('/portal/leave/balances') : Promise.resolve(null)), [kind]);
	const wantsNew = useSearchParams().get('new') === '1';
	const [open, setOpen] = useState(wantsNew);
	useEffect(() => {
		if (wantsNew) setOpen(true);
	}, [wantsNew]);
	const dyn = useDynamicFields(cfg);
	const [f, setF] = useState({ leaveTypeId: '', fromDate: todayIso(), toDate: todayIso(), halfDay: false, date: todayIso(), fromTime: '10:00', toTime: '11:00', punchType: 'IN', time: me.employee.shift?.startTime ?? '09:30' });
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setErr(null);
		const body =
			kind === 'leave'
				? { leaveTypeId: f.leaveTypeId, fromDate: f.fromDate, toDate: f.halfDay ? f.fromDate : f.toDate, halfDay: f.halfDay }
				: kind === 'permission'
					? { date: f.date, fromTime: f.fromTime, toTime: f.toTime }
					: kind === 'week-off'
						? { date: f.date }
						: { date: f.date, punchType: f.punchType, time: f.time };
		try {
			await api(`/portal/requests/${kind}`, { body: { ...body, ...dyn.payload() } });
			toast('ok', 'Request submitted for approval');
			setOpen(false);
			dyn.reset();
			list.reload();
			balances.reload();
		} catch (x) {
			setErr(errorText(x));
		} finally {
			setBusy(false);
		}
	}
	async function cancel(id: string) {
		if (!confirm('Cancel this request?')) return;
		try {
			await api(`/portal/requests/${id}/cancel`, { method: 'POST' });
			list.reload();
			balances.reload();
		} catch (x) {
			toast('err', errorText(x));
		}
	}

	return (
		<div className="space-y-5">
			{balances.data && balances.data.length > 0 && (
				<div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-4">
					{balances.data.map((b) => (
						<div key={b.id} className="card min-w-[150px] shrink-0 p-4">
							<div className="flex items-center justify-between gap-2">
								<span className="truncate text-[12.5px] text-ink-2">{b.name}</span>
								<span className="num rounded-md bg-surface-2 px-1.5 text-[10.5px] text-muted">{b.code}</span>
							</div>
							{b.paid ? (
								<>
									<div className="num mt-2 text-[26px] leading-none font-semibold">
										{b.available}
										<span className="text-[13px] font-normal text-muted"> / {b.quota}</span>
									</div>
									<div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
										<div className="h-full rounded-full bg-accent" style={{ width: `${b.quota ? Math.round((b.available / b.quota) * 100) : 0}%` }} />
									</div>
									<div className="mt-1.5 text-[11px] text-muted">{b.used} used{b.pending ? ` · ${b.pending} pending` : ''}</div>
								</>
							) : (
								<>
									<div className="mt-2 text-[18px] leading-[26px] font-semibold text-ink-2">Unpaid</div>
									<div className="mt-2.5 text-[11px] text-muted">Salary is deducted · {b.used} used</div>
								</>
							)}
						</div>
					))}
				</div>
			)}

			<div className="grid gap-5 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)] lg:items-start">
			<div className="lg:sticky lg:top-20">
			{!open && (
				<Button className="h-12 w-full lg:hidden" onClick={() => setOpen(true)}><Plus className="size-4" /> {NEW_LABEL[kind]}</Button>
			)}
				<form onSubmit={submit} className={cx('card space-y-4 p-5', !open && 'hidden lg:block')}>
					<div className="flex items-center gap-3 border-b border-line pb-4">
						<span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent"><Plus className="size-4" /></span>
						<div>
							<div className="text-[15px] font-semibold">{NEW_LABEL[kind]}</div>
							<div className="text-[12px] text-muted">Goes to your manager for approval</div>
						</div>
					</div>
					{kind === 'leave' && (
						<>
							<Field label="Leave type *">
								<select className="input" required value={f.leaveTypeId} onChange={(e) => setF({ ...f, leaveTypeId: e.target.value })}>
									<option value="">Select</option>
									{balances.data?.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.available} available)</option>)}
								</select>
							</Field>
							{me.modules.leave.allowHalfDay && (
								<label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={f.halfDay} onChange={(e) => setF({ ...f, halfDay: e.target.checked })} /> Half day</label>
							)}
							<div className="grid grid-cols-2 gap-3">
								<Field label={f.halfDay ? 'Date *' : 'From *'}><input className="input" type="date" required value={f.fromDate} onChange={(e) => setF({ ...f, fromDate: e.target.value, toDate: e.target.value > f.toDate ? e.target.value : f.toDate })} /></Field>
								{!f.halfDay && <Field label="To *"><input className="input" type="date" required min={f.fromDate} value={f.toDate} onChange={(e) => setF({ ...f, toDate: e.target.value })} /></Field>}
							</div>
						</>
					)}
					{kind === 'permission' && (
						<>
							<Field label="Date *"><input className="input" type="date" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
							<div className="grid grid-cols-2 gap-3">
								<Field label="From *"><input className="input" type="time" required value={f.fromTime} onChange={(e) => setF({ ...f, fromTime: e.target.value })} /></Field>
								<Field label="To *"><input className="input" type="time" required value={f.toTime} onChange={(e) => setF({ ...f, toTime: e.target.value })} /></Field>
							</div>
							<p className="text-[12px] text-muted">Up to {me.modules.permission.maxMinutesPerRequest} minutes per request.</p>
						</>
					)}
					{kind === 'missed-punch' && (
						<>
							<Field label="Date *"><input className="input" type="date" required max={todayIso()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
							<div className="grid grid-cols-2 gap-3">
								<Field label="Punch *">
									<select className="input" value={f.punchType} onChange={(e) => setF({ ...f, punchType: e.target.value })}><option value="IN">IN</option><option value="OUT">OUT</option></select>
								</Field>
								<Field label="Actual time *"><input className="input" type="time" required value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></Field>
							</div>
							<p className="text-[12px] text-muted">Allowed up to {me.modules.missedPunch.maxBackdateDays} days back. Once approved, it is added to your attendance.</p>
						</>
					)}
					{kind === 'week-off' && (
						<>
							<Field label="Week off date *">
								<input className="input" type="date" required min={addDays(todayIso(), -me.modules.weekOff.maxBackdateDays)} max={addDays(todayIso(), 60)} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
							</Field>
							<p className="text-[12px] text-muted">
								{me.modules.weekOff.maxPerWeek === 1 ? 'One week off' : `Up to ${me.modules.weekOff.maxPerWeek} week offs`} in a week (Monday to Sunday). Once approved, the day shows as Week off in your attendance instead of Absent.
							</p>
						</>
					)}
					{dyn.fields}
					{err && <ErrorNote message={err} />}
					<div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
						<Button type="button" variant="secondary" className="h-11 lg:hidden" onClick={() => setOpen(false)}>Cancel</Button>
						<Button type="submit" className="h-11" loading={busy}>Submit request</Button>
					</div>
				</form>
			</div>

			<div>
				<div className="mb-3 flex items-baseline justify-between">
					<h2 className="text-[15px] font-semibold">Your requests</h2>
					{list.data && list.data.length > 0 && <span className="text-[12px] text-muted">{list.data.filter((r) => r.status === 'PENDING').length} pending</span>}
				</div>
				{list.error && <ErrorNote message={list.error} />}
				{!list.data ? (
					<Loading />
				) : list.data.length === 0 ? (
					<div className="card"><Empty icon={<Inbox className="size-5" />} title="No requests yet" description="Requests you raise appear here with their approval status." /></div>
				) : (
					<div className="card divide-y divide-line">
						{list.data.map((r) => {
							const last = [...r.actions].reverse().find((a) => a.action !== 'SUBMITTED');
							return (
								<div key={r.id} className={cx('border-l-[3px] px-4 py-3.5', STATUS_EDGE[r.status] ?? 'border-l-transparent')}>
									<div className="flex items-center justify-between gap-2">
										<span className="text-[14px] font-medium">{summary(kind, r)}</span>
										<StatusBadge status={r.status} />
									</div>
									{r.reason && <p className="mt-1 text-[13px] text-ink-2">{r.reason}</p>}
									<div className="mt-1.5 flex items-center justify-between text-[11.5px] text-muted">
										<span>Submitted {fmtDateTime(r.createdAt)}{last?.note ? ` · “${last.note}”` : ''}</span>
										{r.status === 'PENDING' && <button className="font-medium text-out" onClick={() => cancel(r.id)}>Cancel</button>}
									</div>
								</div>
							);
						})}
					</div>
				)}
			</div>
			</div>
		</div>
	);
}
