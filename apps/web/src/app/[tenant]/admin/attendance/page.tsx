'use client';

import { Ban, CalendarCheck2, CalendarRange, Plus, Send, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useAdmin } from '@/components/admin-context';
import { Badge, Button, Card, cx, Empty, ErrorNote, Field, Loading, Modal, PageHeader, StatusBadge, Tabs, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtTime, hm, todayIso } from '@/lib/format';

interface RegisterRow {
	employeeId: string;
	employeeCode: string;
	name: string;
	department: string;
	location: string;
	shift: string;
	status: string;
	firstIn: string | null;
	lastOut: string | null;
	workedMinutes: number;
	isLate: boolean;
	lateMinutes: number;
}
interface Event {
	id: string;
	type: 'IN' | 'OUT';
	source: string;
	serverTime: string;
	effectiveTime: string;
	accepted: boolean;
	rejectReason: string | null;
	distanceMeters: number | null;
	accuracyMeters: number | null;
	confidence: number;
	riskFlags: string[];
	faceVerified: boolean;
	photoKey: string | null;
	ip: string | null;
	voidsEventId: string | null;
	note: string | null;
	employee: { employeeCode: string; firstName: string; lastName: string | null };
	officeLocation: { name: string } | null;
}

function Confidence({ v }: { v: number }) {
	const tone = v >= 75 ? 'bg-in' : v >= 50 ? 'bg-warn' : 'bg-out';
	return (
		<div className="flex items-center gap-2" title={`Verification confidence ${v}/100`}>
			<div className="h-1.5 w-14 overflow-hidden rounded-full bg-surface-2">
				<div className={cx('h-full rounded-full', tone)} style={{ width: `${v}%` }} />
			</div>
			<span className="num text-[12px] text-muted">{v}</span>
		</div>
	);
}

type PresetKey = 'today' | 'yesterday' | 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth' | 'custom';
const PRESETS: { key: PresetKey; label: string }[] = [
	{ key: 'today', label: 'Today' },
	{ key: 'yesterday', label: 'Yesterday' },
	{ key: 'thisWeek', label: 'This week' },
	{ key: 'lastWeek', label: 'Last week' },
	{ key: 'thisMonth', label: 'This month' },
	{ key: 'lastMonth', label: 'Last month' },
	{ key: 'custom', label: 'Custom' },
];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** Inclusive date range for a preset; weeks start on Monday, ranges never run past today. */
function presetRange(key: Exclude<PresetKey, 'custom'>): { from: string; to: string } {
	const now = new Date();
	const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	const monday = addDays(today, -((today.getDay() + 6) % 7));
	switch (key) {
		case 'today':
			return { from: iso(today), to: iso(today) };
		case 'yesterday':
			return { from: iso(addDays(today, -1)), to: iso(addDays(today, -1)) };
		case 'thisWeek':
			return { from: iso(monday), to: iso(today) };
		case 'lastWeek':
			return { from: iso(addDays(monday, -7)), to: iso(addDays(monday, -1)) };
		case 'thisMonth':
			return { from: iso(new Date(today.getFullYear(), today.getMonth(), 1)), to: iso(today) };
		case 'lastMonth':
			return { from: iso(new Date(today.getFullYear(), today.getMonth() - 1, 1)), to: iso(new Date(today.getFullYear(), today.getMonth(), 0)) };
	}
}

interface Summary {
	employeeId: string;
	employeeCode: string;
	name: string;
	department: string;
	location: string;
	workdays: number;
	present: number;
	incomplete: number;
	absent: number;
	late: number;
	leave: number;
	holidays: number;
	workedMinutes: number;
}

/** Statuses that are not expected working days; hidden from the range "All" view to keep it readable. */
const NON_WORKING = ['WEEKLY_OFF', 'NOT_EMPLOYED', 'UPCOMING'];

function Rate({ v }: { v: number | null }) {
	if (v == null) return <span className="text-muted">—</span>;
	const tone = v >= 90 ? 'bg-in' : v >= 75 ? 'bg-warn' : 'bg-out';
	return (
		<div className="flex items-center gap-2">
			<div className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-2">
				<div className={cx('h-full rounded-full', tone)} style={{ width: `${v}%` }} />
			</div>
			<span className="num text-[12.5px]">{v}%</span>
		</div>
	);
}

function Stat({ label, value, sub, tone }: { label: string; value: string | number; sub?: string; tone?: string }) {
	return (
		<Card className="p-4">
			<div className="text-[12px] font-medium text-muted">{label}</div>
			<div className={cx('num mt-1 text-[24px] font-semibold tracking-[-0.02em]', tone)}>{value}</div>
			{sub && <div className="mt-0.5 text-[12px] text-muted">{sub}</div>}
		</Card>
	);
}

export default function AttendancePage() {
	const { can } = useAdmin();
	const toast = useToast();
	const [preset, setPreset] = useState<PresetKey>('today');
	const [range, setRange] = useState(() => presetRange('today'));
	const isRange = range.from !== range.to;
	const [tab, setTab] = useState<'summary' | 'register' | 'ledger'>('register');
	const [filter, setFilter] = useState('ALL');
	const [correction, setCorrection] = useState<{ employeeId?: string; date?: string } | null>(null);
	const [voiding, setVoiding] = useState<Event | null>(null);
	const [photo, setPhoto] = useState<Event | null>(null);
	const [sending, setSending] = useState(false);
	const qs = `from=${range.from}&to=${range.to}`;
	const reg = useApiData(() => api<{ from: string; to: string; timezone: string; rows: (RegisterRow & { date: string })[]; summary: Summary[] }>(`/admin/attendance/register?${qs}`), [qs]);
	const events = useApiData(() => (tab === 'ledger' ? api<Event[]>(`/admin/attendance/events?${qs}`) : Promise.resolve(null)), [qs, tab]);
	const tz = reg.data?.timezone;

	function choose(key: PresetKey) {
		setPreset(key);
		if (key !== 'custom') {
			const r = presetRange(key);
			setRange(r);
			setFilter('ALL');
			setTab((t) => (t === 'ledger' ? t : r.from === r.to ? 'register' : 'summary'));
		}
	}
	function setCustom(part: 'from' | 'to', v: string) {
		if (!v) return;
		const next = { ...range, [part]: v };
		if (next.to < next.from) next[part === 'from' ? 'to' : 'from'] = v;
		setRange(next);
		setTab((t) => (t === 'ledger' ? t : next.from === next.to ? 'register' : 'summary'));
	}

	const all = reg.data?.rows ?? [];
	const visible = isRange ? all.filter((r) => !NON_WORKING.includes(r.status)) : all;
	const rows = visible.filter((r) => filter === 'ALL' || (filter === 'LATE' ? r.isLate : r.status === filter));
	const counts = (s: string) => visible.filter((r) => (s === 'LATE' ? r.isLate : r.status === s)).length;

	const tot = (reg.data?.summary ?? []).reduce(
		(a, s) => ({ workdays: a.workdays + s.workdays, present: a.present + s.present, incomplete: a.incomplete + s.incomplete, absent: a.absent + s.absent, late: a.late + s.late, leave: a.leave + s.leave, worked: a.worked + s.workedMinutes }),
		{ workdays: 0, present: 0, incomplete: 0, absent: 0, late: 0, leave: 0, worked: 0 },
	);
	const attended = tot.present + tot.incomplete;
	const rate = tot.workdays ? Math.round((attended / tot.workdays) * 1000) / 10 : null;
	const rangeLabel = isRange ? `${fmtDate(range.from, { day: 'numeric', month: 'short' })} – ${fmtDate(range.to)}` : fmtDate(range.from, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

	return (
		<>
			<PageHeader
				eyebrow="People"
				title="Attendance"
				description="Day-wise register, period summaries and the complete punch ledger, including rejected attempts and their verification signals."
				actions={
					<>
						<Button variant="secondary" onClick={() => setSending(true)}>
							<Send className="size-4" /> Send attendance links
						</Button>
						{can('attendance.correct') && (
							<Button onClick={() => setCorrection({})}>
								<Plus className="size-4" /> Add correction
							</Button>
						)}
					</>
				}
			/>

			<Card className="mb-4 p-3">
				<div className="flex flex-wrap items-center gap-3">
					<div className="flex min-w-0 items-center gap-2.5">
						<span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent"><CalendarRange className="size-4" /></span>
						<div className="min-w-0">
							<div className="text-[11px] font-medium tracking-[0.08em] text-muted uppercase">{PRESETS.find((p) => p.key === preset)?.label ?? 'Custom'}</div>
							<div className="truncate text-[14px] font-semibold">{rangeLabel}</div>
						</div>
					</div>
					<div className="ml-auto flex flex-wrap items-center justify-end gap-2">
						<label className="text-[12px] font-medium text-muted" htmlFor="att-from">From</label>
						<input id="att-from" type="date" className="input h-9 w-auto" value={range.from} max={todayIso()} onChange={(e) => (setPreset('custom'), setCustom('from', e.target.value))} />
						<label className="text-[12px] font-medium text-muted" htmlFor="att-to">To</label>
						<input id="att-to" type="date" className="input h-9 w-auto" value={range.to} max={todayIso()} onChange={(e) => (setPreset('custom'), setCustom('to', e.target.value))} />
						<select aria-label="Period" className="input h-9 w-auto min-w-36 cursor-pointer pr-8 font-medium" value={preset} onChange={(e) => choose(e.target.value as PresetKey)}>
							{PRESETS.map((p) => (
								<option key={p.key} value={p.key}>{p.label}</option>
							))}
						</select>
					</div>
				</div>
			</Card>

			{reg.data && (
				<div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
					<Stat label="Attendance rate" value={rate == null ? '—' : `${rate}%`} sub={`${attended} of ${tot.workdays} working days`} tone={rate == null ? '' : rate >= 90 ? 'text-in' : rate >= 75 ? 'text-warn' : 'text-out'} />
					<Stat label={isRange ? 'Present days' : 'Present'} value={tot.present} sub={tot.incomplete ? `+${tot.incomplete} in progress / short` : undefined} />
					<Stat label={isRange ? 'Absent days' : 'Absent'} value={tot.absent} tone={tot.absent ? 'text-out' : ''} />
					<Stat label="Late arrivals" value={tot.late} tone={tot.late ? 'text-warn' : ''} />
					<Stat label={isRange ? 'Leave days' : 'On leave'} value={tot.leave} />
					<Stat label="Hours worked" value={hm(tot.worked)} sub={attended ? `avg ${hm(Math.round(tot.worked / attended))} per day` : undefined} />
				</div>
			)}

			<div className="mb-4 flex flex-wrap items-center justify-between gap-3">
				<Tabs
					value={tab}
					onChange={setTab}
					items={[...(isRange ? [{ value: 'summary' as const, label: 'Employee summary' }] : []), { value: 'register' as const, label: isRange ? 'Day-wise register' : 'Register' }, { value: 'ledger' as const, label: 'Punch ledger' }]}
				/>
				{tab === 'register' && (
					<Tabs
						value={filter}
						onChange={setFilter}
						items={[
							{ value: 'ALL', label: 'All', count: visible.length },
							{ value: 'PRESENT', label: 'Present', count: counts('PRESENT') },
							{ value: 'INCOMPLETE', label: 'In progress / short', count: counts('INCOMPLETE') },
							{ value: 'ABSENT', label: 'Absent', count: counts('ABSENT') },
							{ value: 'LATE', label: 'Late', count: counts('LATE') },
							{ value: 'ON_LEAVE', label: 'Leave', count: counts('ON_LEAVE') },
						]}
					/>
				)}
			</div>

			{reg.error && <div className="mb-4"><ErrorNote message={reg.error} /></div>}

			{tab === 'summary' && isRange && (
				<Card className="overflow-hidden">
					{reg.loading && !reg.data ? (
						<Loading />
					) : !reg.data?.summary.length ? (
						<Empty icon={<CalendarCheck2 className="size-5" />} title="No employees" description="Onboard employees to see their attendance here." />
					) : (
						<div className="overflow-x-auto">
							<table className="table-pro">
								<thead>
									<tr><th>Employee</th><th>Department</th><th className="text-right">Working days</th><th className="text-right">Present</th><th className="text-right">Short</th><th className="text-right">Absent</th><th className="text-right">Late</th><th className="text-right">Leave</th><th className="text-right">Hours</th><th>Attendance</th></tr>
								</thead>
								<tbody>
									{reg.data.summary.map((s) => (
										<tr key={s.employeeId}>
											<td>
												<div className="font-medium">{s.name}</div>
												<div className="num text-[12px] text-muted">{s.employeeCode} · {s.location}</div>
											</td>
											<td>{s.department}</td>
											<td className="num text-right">{s.workdays}</td>
											<td className="num text-right text-in">{s.present}</td>
											<td className="num text-right">{s.incomplete || '—'}</td>
											<td className={cx('num text-right', s.absent && 'text-out')}>{s.absent || '—'}</td>
											<td className={cx('num text-right', s.late && 'text-warn')}>{s.late || '—'}</td>
											<td className="num text-right">{s.leave || '—'}</td>
											<td className="num whitespace-nowrap text-right">{s.workedMinutes ? hm(s.workedMinutes) : '—'}</td>
											<td><Rate v={s.workdays ? Math.round(((s.present + s.incomplete) / s.workdays) * 100) : null} /></td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</Card>
			)}

			{tab === 'register' && (
				<Card className="overflow-hidden">
					{reg.loading && !reg.data ? (
						<Loading />
					) : rows.length === 0 ? (
						<Empty icon={<CalendarCheck2 className="size-5" />} title="Nothing to show" description="No records match this filter for the selected period." />
					) : (
						<div className="overflow-x-auto">
							<table className="table-pro">
								<thead>
									<tr>{isRange && <th>Date</th>}<th>Employee</th><th>Department</th><th>Location</th><th>Shift</th><th>In</th><th>Out</th><th>Worked</th><th>Status</th>{can('attendance.correct') && <th />}</tr>
								</thead>
								<tbody>
									{rows.map((r) => (
										<tr key={`${r.employeeId}|${r.date}`}>
											{isRange && <td className="num whitespace-nowrap text-[13px]">{fmtDate(r.date, { weekday: 'short', day: 'numeric', month: 'short' })}</td>}
											<td>
												<div className="font-medium">{r.name}</div>
												<div className="num text-[12px] text-muted">{r.employeeCode}</div>
											</td>
											<td>{r.department}</td>
											<td>{r.location}</td>
											<td className="num text-[13px]">{r.shift}</td>
											<td className="num">
												{fmtTime(r.firstIn, tz)}
												{r.isLate && <Badge tone="warn" className="ml-2">+{r.lateMinutes}m</Badge>}
											</td>
											<td className="num">{fmtTime(r.lastOut, tz)}</td>
											<td className="num whitespace-nowrap">{r.workedMinutes ? hm(r.workedMinutes) : '—'}</td>
											<td><StatusBadge status={r.status} /></td>
											{can('attendance.correct') && (
												<td className="text-right">
													<button className="btn btn-ghost btn-sm" onClick={() => setCorrection({ employeeId: r.employeeId, date: r.date })}>Correct</button>
												</td>
											)}
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</Card>
			)}

			{tab === 'ledger' && (
				<Card className="overflow-hidden">
					{!events.data ? (
						<Loading />
					) : events.data.length === 0 ? (
						<Empty title="No punches in this period" />
					) : (
						<div className="overflow-x-auto">
							<table className="table-pro">
								<thead>
									<tr><th>Time</th><th>Photo</th><th>Employee</th><th>Punch</th><th>Result</th><th>Distance</th><th>Confidence</th><th>Signals</th>{can('attendance.correct') && <th />}</tr>
								</thead>
								<tbody>
									{events.data.map((e) => (
										<tr key={e.id} className={cx(e.voidsEventId && 'opacity-70')}>
											<td className="num whitespace-nowrap">{isRange ? fmtDateTime(e.effectiveTime, tz) : fmtTime(e.effectiveTime, tz)}</td>
											<td>
												{e.photoKey ? (
													<button onClick={() => setPhoto(e)} className="block size-11 overflow-hidden rounded-lg border border-line" title="View photo">
														<img src={`/api/admin/attendance/events/${e.id}/photo`} alt="" loading="lazy" className="size-full object-cover" />
													</button>
												) : (
													<span className="text-[12px] text-muted">—</span>
												)}
											</td>
											<td>
												<div className="font-medium">{e.employee.firstName} {e.employee.lastName ?? ''}</div>
												<div className="num text-[12px] text-muted">{e.employee.employeeCode}</div>
											</td>
											<td>
												<div className="flex items-center gap-1.5">
													<Badge tone={e.type === 'IN' ? 'in' : 'neutral'}>{e.type}</Badge>
													{e.source !== 'PORTAL' && <Badge tone="info">{e.voidsEventId ? 'Void' : e.source === 'MISSED_PUNCH' ? 'Missed punch' : 'Correction'}</Badge>}
												</div>
											</td>
											<td className="max-w-[280px]">
												{e.accepted ? <Badge tone="in" dot>Accepted</Badge> : <Badge tone="out" dot>Rejected</Badge>}
												{(e.rejectReason || e.note) && <div className="mt-1 text-[12px] text-muted">{e.rejectReason ?? e.note}</div>}
											</td>
											<td className="num text-[13px]">{e.distanceMeters != null ? `${Math.round(e.distanceMeters)} m` : '—'}{e.accuracyMeters != null && <span className="text-muted"> ±{Math.round(e.accuracyMeters)}</span>}</td>
											<td>{e.source === 'PORTAL' ? <Confidence v={e.confidence} /> : <span className="text-[12px] text-muted">Admin-approved</span>}</td>
											<td className="max-w-[240px]">
												<div className="flex flex-wrap gap-1">
													{(e.riskFlags ?? []).map((f) => (
														<span key={f} className={cx('rounded px-1.5 py-0.5 text-[10.5px] font-medium', ['OFFICE_NETWORK', 'FACE_VERIFIED'].includes(f) ? 'bg-in-soft text-in' : 'bg-surface-2 text-ink-2')}>{f.replace(/_/g, ' ').toLowerCase()}</span>
													))}
												</div>
											</td>
											{can('attendance.correct') && (
												<td className="text-right">
													{e.accepted && !e.voidsEventId && (
														<button className="btn btn-ghost btn-sm text-out" onClick={() => setVoiding(e)}>
															<Ban className="size-3.5" /> Void
														</button>
													)}
												</td>
											)}
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</Card>
			)}

			{correction && <CorrectionModal date={correction.date ?? range.to} employeeId={correction.employeeId} onClose={() => setCorrection(null)} onDone={() => (setCorrection(null), reg.reload(), events.reload(), toast('ok', 'Correction recorded'))} />}
			{sending && <SendLinksModal onClose={() => setSending(false)} />}
			{photo && (
				<Modal open onClose={() => setPhoto(null)} title={`${photo.employee.firstName} ${photo.employee.lastName ?? ''} · ${photo.type} · ${fmtDateTime(photo.effectiveTime, tz)}`}>
					<img src={`/api/admin/attendance/events/${photo.id}/photo`} alt="Punch photo" className="mx-auto max-h-[70vh] rounded-xl" />
					<div className="mt-3 text-center text-[13px] text-muted">
						{photo.accepted ? 'Accepted' : `Rejected: ${photo.rejectReason ?? ''}`}
						{photo.distanceMeters != null && ` · ${Math.round(photo.distanceMeters)} m from office`}
					</div>
				</Modal>
			)}
			{voiding && <VoidModal ev={voiding} onClose={() => setVoiding(null)} onDone={() => (setVoiding(null), reg.reload(), events.reload(), toast('ok', 'Punch voided; history kept'))} />}
		</>
	);
}

function CorrectionModal({ date, employeeId, onClose, onDone }: { date: string; employeeId?: string; onClose: () => void; onDone: () => void }) {
	const opts = useApiData(() => api<{ rows: { id: string; firstName: string; lastName: string | null; employeeCode: string }[] }>('/admin/employees/options'), []);
	const [f, setF] = useState({ employeeId: employeeId ?? '', date, time: '09:30', type: 'IN', reason: '' });
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	async function save() {
		setBusy(true);
		setErr(null);
		try {
			await api('/admin/attendance/corrections', { body: f });
			onDone();
		} catch (e) {
			setErr(errorText(e));
		} finally {
			setBusy(false);
		}
	}
	return (
		<Modal open onClose={onClose} title="Add attendance correction" description="Adds a punch to the ledger. Existing records are never edited or deleted." footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy}>Record correction</Button></>}>
			<div className="space-y-4">
				<Field label="Employee">
					<select className="input" value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}>
						<option value="">Select employee</option>
						{opts.data?.rows.map((o) => <option key={o.id} value={o.id}>{o.firstName} {o.lastName ?? ''} · {o.employeeCode}</option>)}
					</select>
				</Field>
				<div className="grid grid-cols-3 gap-3">
					<Field label="Date"><input className="input" type="date" max={todayIso()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
					<Field label="Time"><input className="input" type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></Field>
					<Field label="Punch">
						<select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
							<option>IN</option>
							<option>OUT</option>
						</select>
					</Field>
				</div>
				<Field label="Reason" hint="Required. Stored in the audit log."><textarea className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
				{err && <ErrorNote message={err} />}
			</div>
		</Modal>
	);
}

function VoidModal({ ev, onClose, onDone }: { ev: Event; onClose: () => void; onDone: () => void }) {
	const [reason, setReason] = useState('');
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	async function save() {
		setBusy(true);
		setErr(null);
		try {
			await api(`/admin/attendance/events/${ev.id}/void`, { body: { reason } });
			onDone();
		} catch (e) {
			setErr(errorText(e));
		} finally {
			setBusy(false);
		}
	}
	return (
		<Modal open onClose={onClose} title={`Void ${ev.type} punch`} description="The original punch stays in the ledger; a void entry cancels its effect." footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" onClick={save} loading={busy}>Void punch</Button></>}>
			<div className="space-y-4">
				<div className="flex items-start gap-2 rounded-lg bg-warn-soft px-3 py-2.5 text-[13px] text-warn">
					<ShieldAlert className="mt-0.5 size-4 shrink-0" /> This action is recorded in the audit log with your name.
				</div>
				<Field label="Reason"><textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
				{err && <ErrorNote message={err} />}
			</div>
		</Modal>
	);
}

const LINK_SCOPES = [
	{ value: 'not_checked_in', label: 'Not checked in yet', desc: 'Working today, no IN punch so far' },
	{ value: 'not_checked_out', label: 'Checked in, not out', desc: 'Has an IN punch but no OUT' },
	{ value: 'working_today', label: 'Everyone working today', desc: 'All employees expected today' },
] as const;

/** Bulk-send one-time WhatsApp attendance links. */
function SendLinksModal({ onClose }: { onClose: () => void }) {
	const { base, me } = useAdmin();
	const [scope, setScope] = useState<(typeof LINK_SCOPES)[number]['value']>('not_checked_in');
	const [minutes, setMinutes] = useState(30);
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState<string | null>(null);
	const [done, setDone] = useState<{ matched: number; queued: number; skipped: { name: string; reason: string }[]; whatsappReady: boolean } | null>(null);

	async function send() {
		setBusy(true);
		setErr(null);
		try {
			setDone(await api('/admin/employees/send-attendance-links', { body: { scope, validMinutes: minutes } }));
		} catch (x) {
			setErr(errorText(x));
		} finally {
			setBusy(false);
		}
	}

	return (
		<Modal
			open
			onClose={onClose}
			title="Send attendance links on WhatsApp"
			description="Each employee gets a one-time link that opens the IN / OUT screen. GPS and face checks still apply."
			footer={done ? <Button onClick={onClose}>Done</Button> : <><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={send} loading={busy}><Send className="size-4" /> Send links</Button></>}
		>
			{done ? (
				<div className="space-y-3 text-[13.5px]">
					<div className="rounded-xl bg-in-soft px-4 py-3 text-in">
						<b>{done.queued}</b> of {done.matched} link{done.matched === 1 ? '' : 's'} queued for sending.
					</div>
					{!done.whatsappReady && (
						<div className="rounded-xl bg-warn-soft px-4 py-3 text-warn">
							WhatsApp is not connected yet, so these messages are only written to the delivery log.{' '}
							{me.isSuper && <Link href={`${base}/whatsapp`} className="font-medium underline">Connect WhatsApp</Link>}
						</div>
					)}
					{done.skipped.length > 0 && (
						<div>
							<div className="mb-1 text-[12.5px] text-muted">Skipped</div>
							<ul className="max-h-40 space-y-1 overflow-auto text-[13px]">{done.skipped.map((s, i) => <li key={i}>{s.name}: <span className="text-muted">{s.reason}</span></li>)}</ul>
						</div>
					)}
					<Link href={`${base}/messages`} className="inline-block text-[13px] font-medium text-accent hover:underline">Track delivery in Messages →</Link>
				</div>
			) : (
				<div className="space-y-4">
					<div className="space-y-2">
						{LINK_SCOPES.map((o) => (
							<label key={o.value} className={cx('flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition', scope === o.value ? 'border-accent bg-accent-soft/60' : 'border-line hover:bg-surface-2')}>
								<input type="radio" className="mt-1" checked={scope === o.value} onChange={() => setScope(o.value)} />
								<span>
									<span className="block text-[14px] font-medium">{o.label}</span>
									<span className="block text-[12.5px] text-muted">{o.desc}</span>
								</span>
							</label>
						))}
					</div>
					<Field label="Link valid for">
						<select className="input" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
							{[15, 30, 60, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}
						</select>
					</Field>
					{err && <ErrorNote message={err} />}
				</div>
			)}
		</Modal>
	);
}
