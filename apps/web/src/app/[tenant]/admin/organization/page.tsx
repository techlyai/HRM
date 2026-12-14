'use client';

import { CalendarDays, Clock, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAdmin } from '@/components/admin-context';
import { Badge, Button, Card, CardHeader, cx, Empty, ErrorNote, Field, Loading, Modal, PageHeader, Tabs, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { fmtDate, clock12 } from '@/lib/format';

interface Ref {
	departments: { id: string; name: string; _count: { employees: number } }[];
	designations: { id: string; name: string; _count: { employees: number } }[];
	shifts: { id: string; name: string; startTime: string; endTime: string; graceMinutes: number; workDays: number[]; _count: { employees: number } }[];
	leaveTypes: { id: string; name: string; code: string; annualQuota: number; paid: boolean; isActive: boolean }[];
}
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function OrganizationPage() {
	const { can } = useAdmin();
	const toast = useToast();
	const editable = can('org.manage');
	const [tab, setTab] = useState<'structure' | 'shifts' | 'holidays' | 'leave'>('structure');
	const { data, error, reload } = useApiData(() => api<Ref>('/admin/org/reference'), []);
	const [year, setYear] = useState(new Date().getFullYear());
	const holidays = useApiData(() => api<{ id: string; name: string; date: string; optional: boolean }[]>(`/admin/org/holidays?year=${year}`), [year]);
	const [shiftModal, setShiftModal] = useState<Ref['shifts'][number] | 'new' | null>(null);
	const [leaveModal, setLeaveModal] = useState<Ref['leaveTypes'][number] | 'new' | null>(null);
	const [holidayModal, setHolidayModal] = useState(false);

	const run = async (fn: () => Promise<unknown>, ok: string) => {
		try {
			await fn();
			toast('ok', ok);
			reload();
			holidays.reload();
		} catch (e) {
			toast('err', errorText(e));
		}
	};

	if (error) return <ErrorNote message={error} />;
	if (!data) return <Loading />;

	return (
		<>
			<PageHeader eyebrow="Configuration" title="Organization" description="Departments, designations, shifts, holidays and leave types used across attendance and requests." />
			<div className="mb-5">
				<Tabs value={tab} onChange={setTab} items={[{ value: 'structure', label: 'Structure' }, { value: 'shifts', label: 'Shifts', count: data.shifts.length }, { value: 'holidays', label: 'Holidays' }, { value: 'leave', label: 'Leave types' }]} />
			</div>

			{tab === 'structure' && (
				<div className="grid gap-6 lg:grid-cols-2">
					{(['departments', 'designations'] as const).map((kind) => (
						<SimpleList key={kind} kind={kind} rows={data[kind]} editable={editable} onChange={run} />
					))}
				</div>
			)}

			{tab === 'shifts' && (
				<Card>
					<CardHeader title="Shifts" subtitle="Times are in the company timezone. Grace minutes decide when an IN counts as late." action={editable && <Button size="sm" onClick={() => setShiftModal('new')}><Plus className="size-4" /> New shift</Button>} />
					<div className="grid gap-px bg-line sm:grid-cols-2 xl:grid-cols-3">
						{data.shifts.map((s) => (
							<button key={s.id} disabled={!editable} onClick={() => setShiftModal(s)} className="bg-surface p-5 text-left transition hover:bg-surface-2/50 disabled:cursor-default">
								<div className="flex items-center justify-between">
									<span className="text-[14.5px] font-semibold">{s.name}</span>
									<span className="text-[12px] text-muted">{s._count.employees} employees</span>
								</div>
								<div className="num mt-3 flex items-center gap-2 text-[22px] tracking-[-0.01em]"><Clock className="size-4 text-gold" />{clock12(s.startTime)} – {clock12(s.endTime)}</div>
								<div className="mt-3 flex flex-wrap gap-1">
									{DAYS.map((d, i) => <span key={d} className={cx('rounded px-1.5 py-0.5 text-[11px]', s.workDays.includes(i + 1) ? 'bg-accent-soft text-accent' : 'text-muted')}>{d}</span>)}
								</div>
								<div className="mt-2 text-[12px] text-muted">{s.graceMinutes} min grace</div>
							</button>
						))}
					</div>
				</Card>
			)}

			{tab === 'holidays' && (
				<Card>
					<CardHeader
						title={`Holiday calendar ${year}`}
						subtitle="No reminders are sent and no one is marked absent on these dates."
						action={
							<div className="flex gap-2">
								<select className="input h-8 w-auto text-[12.5px]" value={year} onChange={(e) => setYear(Number(e.target.value))}>
									{[year - 1, year, year + 1].map((y) => <option key={y}>{y}</option>)}
								</select>
								{editable && <Button size="sm" onClick={() => setHolidayModal(true)}><Plus className="size-4" /> Add holiday</Button>}
							</div>
						}
					/>
					{!holidays.data?.length ? (
						<Empty icon={<CalendarDays className="size-5" />} title="No holidays added" />
					) : (
						<ul className="divide-y divide-line">
							{holidays.data.map((h) => (
								<li key={h.id} className="flex items-center gap-4 px-5 py-3">
									<div className="w-28 text-[13px] text-muted">{fmtDate(h.date.slice(0, 10), { weekday: 'short', day: 'numeric', month: 'short' })}</div>
									<div className="flex-1 text-[13.5px] font-medium">{h.name}</div>
									{h.optional && <Badge>Optional</Badge>}
									{editable && <button className="btn btn-ghost btn-sm px-2" onClick={() => run(() => api(`/admin/org/holidays/${h.id}`, { method: 'DELETE' }), 'Holiday removed')} aria-label="Remove"><Trash2 className="size-4" /></button>}
								</li>
							))}
						</ul>
					)}
				</Card>
			)}

			{tab === 'leave' && (
				<Card>
					<CardHeader title="Leave types" subtitle="Annual quota per employee per calendar year." action={editable && <Button size="sm" onClick={() => setLeaveModal('new')}><Plus className="size-4" /> New type</Button>} />
					<table className="table-pro">
						<thead><tr><th>Type</th><th>Code</th><th className="text-right">Annual quota</th><th>Paid</th><th>Status</th></tr></thead>
						<tbody>
							{data.leaveTypes.map((l) => (
								<tr key={l.id} className={cx(editable && 'cursor-pointer')} onClick={() => editable && setLeaveModal(l)}>
									<td className="font-medium">{l.name}</td>
									<td className="num">{l.code}</td>
									<td className="num text-right">{l.annualQuota}</td>
									<td>{l.paid ? 'Paid' : 'Unpaid'}</td>
									<td>{l.isActive ? <Badge tone="in">Active</Badge> : <Badge>Inactive</Badge>}</td>
								</tr>
							))}
						</tbody>
					</table>
				</Card>
			)}

			{shiftModal && <ShiftModal shift={shiftModal === 'new' ? null : shiftModal} onClose={() => setShiftModal(null)} onSaved={() => (setShiftModal(null), reload(), toast('ok', 'Shift saved'))} />}
			{leaveModal && <LeaveTypeModal lt={leaveModal === 'new' ? null : leaveModal} onClose={() => setLeaveModal(null)} onSaved={() => (setLeaveModal(null), reload(), toast('ok', 'Leave type saved'))} />}
			{holidayModal && <HolidayModal onClose={() => setHolidayModal(false)} onSaved={() => (setHolidayModal(false), holidays.reload(), toast('ok', 'Holiday added'))} />}
		</>
	);
}

function SimpleList({ kind, rows, editable, onChange }: { kind: 'departments' | 'designations'; rows: { id: string; name: string; _count: { employees: number } }[]; editable: boolean; onChange: (fn: () => Promise<unknown>, ok: string) => void }) {
	const [name, setName] = useState('');
	const label = kind === 'departments' ? 'Department' : 'Designation';
	return (
		<Card>
			<CardHeader title={`${label}s`} subtitle={`${rows.length} total`} />
			{editable && (
				<form className="flex gap-2 border-b border-line p-4" onSubmit={(e) => (e.preventDefault(), name.trim() && (onChange(() => api(`/admin/org/${kind}`, { body: { name } }), `${label} added`), setName('')))}>
					<input className="input" placeholder={`New ${label.toLowerCase()}`} value={name} onChange={(e) => setName(e.target.value)} />
					<Button type="submit" variant="secondary"><Plus className="size-4" /> Add</Button>
				</form>
			)}
			{rows.length === 0 ? (
				<Empty title={`No ${label.toLowerCase()}s yet`} />
			) : (
				<ul className="divide-y divide-line">
					{rows.map((r) => (
						<li key={r.id} className="flex items-center gap-3 px-5 py-2.5">
							<span className="flex-1 text-[13.5px]">{r.name}</span>
							<span className="text-[12px] text-muted">{r._count.employees} employees</span>
							{editable && r._count.employees === 0 && (
								<button className="btn btn-ghost btn-sm px-2" onClick={() => onChange(() => api(`/admin/org/${kind}/${r.id}`, { method: 'DELETE' }), `${label} removed`)} aria-label="Remove"><Trash2 className="size-4" /></button>
							)}
						</li>
					))}
				</ul>
			)}
		</Card>
	);
}

function ShiftModal({ shift, onClose, onSaved }: { shift: Ref['shifts'][number] | null; onClose: () => void; onSaved: () => void }) {
	const [f, setF] = useState({ name: shift?.name ?? '', startTime: shift?.startTime ?? '09:30', endTime: shift?.endTime ?? '18:30', graceMinutes: shift?.graceMinutes ?? 10, workDays: shift?.workDays ?? [1, 2, 3, 4, 5, 6] });
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	async function save() {
		setBusy(true);
		setErr(null);
		try {
			await api(shift ? `/admin/org/shifts/${shift.id}` : '/admin/org/shifts', { method: shift ? 'PATCH' : 'POST', body: f });
			onSaved();
		} catch (e) {
			setErr(errorText(e));
		} finally {
			setBusy(false);
		}
	}
	return (
		<Modal open onClose={onClose} title={shift ? 'Edit shift' : 'New shift'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy}>Save shift</Button></>}>
			<div className="space-y-4">
				<Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="General, Night, Morning…" /></Field>
				<div className="grid grid-cols-3 gap-3">
					<Field label="Starts"><input className="input" type="time" value={f.startTime} onChange={(e) => setF({ ...f, startTime: e.target.value })} /></Field>
					<Field label="Ends" hint="Earlier than start = overnight"><input className="input" type="time" value={f.endTime} onChange={(e) => setF({ ...f, endTime: e.target.value })} /></Field>
					<Field label="Grace (min)"><input className="input" type="number" min={0} max={240} value={f.graceMinutes} onChange={(e) => setF({ ...f, graceMinutes: Number(e.target.value) })} /></Field>
				</div>
				<div>
					<span className="label">Working days</span>
					<div className="flex flex-wrap gap-1.5">
						{DAYS.map((d, i) => {
							const on = f.workDays.includes(i + 1);
							return (
								<button key={d} type="button" onClick={() => setF({ ...f, workDays: on ? f.workDays.filter((x) => x !== i + 1) : [...f.workDays, i + 1] })} className={cx('h-9 w-12 rounded-lg border text-[12.5px] font-medium transition', on ? 'border-accent bg-accent text-accent-ink' : 'border-line text-muted hover:bg-surface-2')}>
									{d}
								</button>
							);
						})}
					</div>
				</div>
				{err && <ErrorNote message={err} />}
			</div>
		</Modal>
	);
}

function LeaveTypeModal({ lt, onClose, onSaved }: { lt: Ref['leaveTypes'][number] | null; onClose: () => void; onSaved: () => void }) {
	const [f, setF] = useState({ name: lt?.name ?? '', code: lt?.code ?? '', annualQuota: lt?.annualQuota ?? 12, paid: lt?.paid ?? true, isActive: lt?.isActive ?? true });
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	async function save() {
		setBusy(true);
		setErr(null);
		try {
			await api(lt ? `/admin/org/leave-types/${lt.id}` : '/admin/org/leave-types', { method: lt ? 'PATCH' : 'POST', body: f });
			onSaved();
		} catch (e) {
			setErr(errorText(e));
		} finally {
			setBusy(false);
		}
	}
	return (
		<Modal open onClose={onClose} title={lt ? 'Edit leave type' : 'New leave type'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy}>Save</Button></>}>
			<div className="grid gap-4 sm:grid-cols-2">
				<Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
				<Field label="Code"><input className="input num uppercase" maxLength={6} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></Field>
				<Field label="Annual quota (days)"><input className="input" type="number" step="0.5" min={0} value={f.annualQuota} onChange={(e) => setF({ ...f, annualQuota: Number(e.target.value) })} /></Field>
				<Field label="Pay">
					<select className="input" value={f.paid ? '1' : '0'} onChange={(e) => setF({ ...f, paid: e.target.value === '1' })}><option value="1">Paid</option><option value="0">Unpaid</option></select>
				</Field>
				<Field label="Status">
					<select className="input" value={f.isActive ? '1' : '0'} onChange={(e) => setF({ ...f, isActive: e.target.value === '1' })}><option value="1">Active</option><option value="0">Inactive</option></select>
				</Field>
			</div>
			{err && <div className="mt-4"><ErrorNote message={err} /></div>}
		</Modal>
	);
}

function HolidayModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
	const [f, setF] = useState({ name: '', date: '', optional: false });
	const [err, setErr] = useState<string | null>(null);
	async function save() {
		try {
			await api('/admin/org/holidays', { body: f });
			onSaved();
		} catch (e) {
			setErr(errorText(e));
		}
	}
	return (
		<Modal open onClose={onClose} title="Add holiday" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Add holiday</Button></>}>
			<div className="space-y-4">
				<Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Diwali" /></Field>
				<Field label="Date"><input className="input" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
				<label className="flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={f.optional} onChange={(e) => setF({ ...f, optional: e.target.checked })} /> Optional / restricted holiday (counts as a workday)</label>
				{err && <ErrorNote message={err} />}
			</div>
		</Modal>
	);
}
