'use client';

import { Ban, CalendarCheck2, Plus, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useAdmin } from '@/components/admin-context';
import { Badge, Button, Card, cx, Empty, ErrorNote, Field, Loading, Modal, PageHeader, StatusBadge, Tabs, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { fmtTime, hm, todayIso } from '@/lib/format';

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

export default function AttendancePage() {
	const { can } = useAdmin();
	const toast = useToast();
	const [date, setDate] = useState(todayIso());
	const [tab, setTab] = useState<'register' | 'ledger'>('register');
	const [filter, setFilter] = useState('ALL');
	const [correction, setCorrection] = useState<{ employeeId?: string } | null>(null);
	const [voiding, setVoiding] = useState<Event | null>(null);
	const reg = useApiData(() => api<{ date: string; timezone: string; rows: RegisterRow[] }>(`/admin/attendance/register?date=${date}`), [date]);
	const events = useApiData(() => (tab === 'ledger' ? api<Event[]>(`/admin/attendance/events?date=${date}`) : Promise.resolve(null)), [date, tab]);
	const tz = reg.data?.timezone;

	const rows = (reg.data?.rows ?? []).filter((r) => filter === 'ALL' || (filter === 'LATE' ? r.isLate : r.status === filter));
	const counts = (s: string) => (reg.data?.rows ?? []).filter((r) => (s === 'LATE' ? r.isLate : r.status === s)).length;

	return (
		<>
			<PageHeader
				eyebrow="People"
				title="Attendance"
				description="The live register and the complete punch ledger, including rejected attempts and their verification signals."
				actions={
					<>
						<input type="date" className="input w-auto" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} />
						{can('attendance.correct') && (
							<Button onClick={() => setCorrection({})}>
								<Plus className="size-4" /> Add correction
							</Button>
						)}
					</>
				}
			/>
			<div className="mb-4 flex flex-wrap items-center justify-between gap-3">
				<Tabs value={tab} onChange={setTab} items={[{ value: 'register', label: 'Register' }, { value: 'ledger', label: 'Punch ledger' }]} />
				{tab === 'register' && (
					<Tabs
						value={filter}
						onChange={setFilter}
						items={[
							{ value: 'ALL', label: 'All', count: reg.data?.rows.length },
							{ value: 'PRESENT', label: 'Present', count: counts('PRESENT') },
							{ value: 'INCOMPLETE', label: 'In progress / short', count: counts('INCOMPLETE') },
							{ value: 'ABSENT', label: 'Absent', count: counts('ABSENT') },
							{ value: 'LATE', label: 'Late', count: counts('LATE') },
							{ value: 'ON_LEAVE', label: 'Leave', count: counts('ON_LEAVE') },
						]}
					/>
				)}
			</div>

			{tab === 'register' && (
				<Card className="overflow-hidden">
					{reg.error && <div className="p-5"><ErrorNote message={reg.error} /></div>}
					{reg.loading && !reg.data ? (
						<Loading />
					) : rows.length === 0 ? (
						<Empty icon={<CalendarCheck2 className="size-5" />} title="Nothing to show" description="No employees match this filter for the selected date." />
					) : (
						<div className="overflow-x-auto">
							<table className="table-pro">
								<thead>
									<tr><th>Employee</th><th>Department</th><th>Location</th><th>Shift</th><th>In</th><th>Out</th><th>Worked</th><th>Status</th>{can('attendance.correct') && <th />}</tr>
								</thead>
								<tbody>
									{rows.map((r) => (
										<tr key={r.employeeId}>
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
											<td className="num">{r.workedMinutes ? hm(r.workedMinutes) : '—'}</td>
											<td><StatusBadge status={r.status} /></td>
											{can('attendance.correct') && (
												<td className="text-right">
													<button className="btn btn-ghost btn-sm" onClick={() => setCorrection({ employeeId: r.employeeId })}>Correct</button>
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
						<Empty title="No punches on this date" />
					) : (
						<div className="overflow-x-auto">
							<table className="table-pro">
								<thead>
									<tr><th>Time</th><th>Employee</th><th>Punch</th><th>Result</th><th>Distance</th><th>Confidence</th><th>Signals</th>{can('attendance.correct') && <th />}</tr>
								</thead>
								<tbody>
									{events.data.map((e) => (
										<tr key={e.id} className={cx(e.voidsEventId && 'opacity-70')}>
											<td className="num">{fmtTime(e.effectiveTime, tz)}</td>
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

			{correction && <CorrectionModal date={date} employeeId={correction.employeeId} onClose={() => setCorrection(null)} onDone={() => (setCorrection(null), reg.reload(), events.reload(), toast('ok', 'Correction recorded'))} />}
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
