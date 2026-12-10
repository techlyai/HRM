'use client';

import { Plus } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { usePortal } from '@/components/portal-context';
import { Button, Empty, ErrorNote, Field, Loading, StatusBadge, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { fmtDate, fmtDateTime, todayIso } from '@/lib/format';
import { useDynamicFields } from '../shared';

type Kind = 'leave' | 'permission' | 'missed-punch';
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
	const t = r.toDate.slice(0, 10);
	return `${r.leaveType?.code ?? ''} · ${fmtDate(d)}${t !== d ? ` – ${fmtDate(t)}` : ''} · ${r.days} day${r.days === 1 ? '' : 's'}`;
}

export function RequestModule({ kind }: { kind: Kind }) {
	const { me } = usePortal();
	const toast = useToast();
	const cfg = kind === 'leave' ? me.modules.leave : kind === 'permission' ? me.modules.permission : me.modules.missedPunch;
	const list = useApiData(() => api<Req[]>(`/portal/requests/${kind}`), [kind]);
	const balances = useApiData(() => (kind === 'leave' ? api<Balance[]>('/portal/leave/balances') : Promise.resolve(null)), [kind]);
	const [open, setOpen] = useState(false);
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
				<div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 lg:grid-cols-4">
					{balances.data.map((b) => (
						<div key={b.id} className="card min-w-[130px] shrink-0 p-4">
							<div className="text-[12px] text-muted">{b.name}</div>
							<div className="num mt-1 text-[26px] leading-none font-medium">{b.available}</div>
							<div className="mt-1.5 text-[11px] text-muted">of {b.quota} · {b.used} used{b.pending ? ` · ${b.pending} pending` : ''}</div>
						</div>
					))}
				</div>
			)}

			<div className="grid gap-5 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)] lg:items-start">
			<div>
			{!open ? (
				<Button className="h-12 w-full" onClick={() => setOpen(true)}><Plus className="size-4" /> New request</Button>
			) : (
				<form onSubmit={submit} className="card space-y-4 p-5">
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
					{dyn.fields}
					{err && <ErrorNote message={err} />}
					<div className="grid grid-cols-2 gap-2">
						<Button type="button" variant="secondary" className="h-11" onClick={() => setOpen(false)}>Cancel</Button>
						<Button type="submit" className="h-11" loading={busy}>Submit</Button>
					</div>
				</form>
			)}
			</div>

			<div>
				<div className="eyebrow mb-2">Your requests</div>
				{list.error && <ErrorNote message={list.error} />}
				{!list.data ? (
					<Loading />
				) : list.data.length === 0 ? (
					<div className="card"><Empty title="No requests yet" /></div>
				) : (
					<div className="card divide-y divide-line">
						{list.data.map((r) => {
							const last = [...r.actions].reverse().find((a) => a.action !== 'SUBMITTED');
							return (
								<div key={r.id} className="px-4 py-3.5">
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
