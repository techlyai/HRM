'use client';

import { Bell, Briefcase, Building2, CalendarClock, CalendarDays, CalendarRange, ChevronLeft, ChevronRight, FileClock, Hash, History, KeyRound, Mail, Phone, PlaneTakeoff, ScanFace, ShieldCheck, Timer, UserRound } from 'lucide-react';
import { useParams } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { FaceCapture } from '@/components/face-capture';
import { usePortal } from '@/components/portal-context';
import { Badge, Button, cx, Empty, ErrorNote, Field, Loading, StatusBadge, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtTime, hm, initials, titleCase, todayIso } from '@/lib/format';
import { BackHeader } from '../shared';
import { RequestModule } from './requests';

const TITLES: Record<string, { title: string; key: string; sub: string; icon: typeof Bell }> = {
	'missed-punch': { title: 'Missed punch', key: 'missedPunch', sub: 'Forgot to mark IN or OUT? Ask for it to be added.', icon: FileClock },
	leave: { title: 'Leave', key: 'leave', sub: 'Apply for leave and track approvals', icon: PlaneTakeoff },
	permission: { title: 'Permission', key: 'permission', sub: 'Short time away during working hours', icon: Timer },
	history: { title: 'Attendance history', key: 'attendanceHistory', sub: 'Your punches for the last 30 days', icon: History },
	monthly: { title: 'Monthly attendance', key: 'monthlyAttendance', sub: 'Calendar view and monthly summary', icon: CalendarRange },
	shift: { title: 'Shift details', key: 'shiftDetails', sub: 'Your timings, office and manager', icon: CalendarClock },
	holidays: { title: 'Holiday calendar', key: 'holidayCalendar', sub: 'Company holidays for the year', icon: CalendarDays },
	profile: { title: 'Profile', key: 'profile', sub: 'Your details and account security', icon: UserRound },
	notifications: { title: 'Notifications', key: 'notifications', sub: 'Updates on your requests', icon: Bell },
};

export default function ModulePage() {
	const { module } = useParams<{ module: string }>();
	const { me, base } = usePortal();
	const def = TITLES[module];
	if (!def) return <><BackHeader title="Not found" to={`${base}/view`} /><p className="text-muted">This page does not exist.</p></>;
	const enabled = (me.modules as Record<string, { enabled: boolean }>)[def.key]?.enabled;
	return (
		<div className="rise">
			<BackHeader title={def.title} subtitle={def.sub} icon={def.icon} to={`${base}/view`} />
			{!enabled ? (
				<ErrorNote message="This module is turned off by your administrator." />
			) : module === 'leave' || module === 'permission' || module === 'missed-punch' ? (
				<RequestModule kind={module} />
			) : module === 'history' ? (
				<HistoryView />
			) : module === 'monthly' ? (
				<MonthlyView />
			) : module === 'shift' ? (
				<ShiftView />
			) : module === 'holidays' ? (
				<HolidaysView />
			) : module === 'profile' ? (
				<ProfileView />
			) : (
				<NotificationsView />
			)}
		</div>
	);
}

interface Day {
	date: string;
	status: string;
	firstIn: string | null;
	lastOut: string | null;
	workedMinutes: number;
	isLate: boolean;
	lateMinutes: number;
}

function HistoryView() {
	const { data, error } = useApiData(() => api<{ timezone: string; days: Day[]; events: { id: string; type: string; workDate: string; serverTime: string; effectiveTime: string; accepted: boolean; rejectReason: string | null; source: string; voidsEventId: string | null }[] }>('/portal/attendance/history'), []);
	const [open, setOpen] = useState<string | null>(null);
	if (error) return <ErrorNote message={error} />;
	if (!data) return <Loading />;
	const days = data.days.filter((d) => !['UPCOMING', 'NOT_STARTED'].includes(d.status));
	const present = days.filter((d) => d.status === 'PRESENT' || d.status === 'INCOMPLETE').length;
	const absent = days.filter((d) => d.status === 'ABSENT').length;
	const late = days.filter((d) => d.isLate).length;
	const worked = days.reduce((a, d) => a + d.workedMinutes, 0);
	return (
		<div className="space-y-4">
			<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
				{[
					['Days present', String(present), 'text-in', 'bg-in-soft'],
					['Absent', String(absent), 'text-out', 'bg-out-soft'],
					['Late arrivals', String(late), 'text-warn', 'bg-warn-soft'],
					['Hours worked', hm(worked), 'text-info', 'bg-info-soft'],
				].map(([l, v, c, bg]) => (
					<div key={l} className={cx('rounded-2xl p-4', bg)}>
						<div className={cx('num text-[24px] leading-none font-semibold', c)}>{v}</div>
						<div className={cx('mt-1.5 text-[12px] font-medium opacity-80', c)}>{l}</div>
					</div>
				))}
			</div>
			<div className="card overflow-hidden">
				<div className="hidden grid-cols-[120px_130px_1fr_1fr_1fr_100px_32px] gap-3 border-b border-line bg-surface-2/50 px-5 py-2.5 text-[11px] font-medium tracking-[0.06em] text-muted uppercase sm:grid">
					<span>Date</span><span>Status</span><span>Check in</span><span>Check out</span><span>Worked</span><span>Late</span><span />
				</div>
				{days.length === 0 && <Empty title="No attendance yet" />}
				<div className="divide-y divide-line">
					{days.map((d) => {
						const evs = data.events.filter((e) => e.workDate === d.date);
						const isOpen = open === d.date;
						return (
							<div key={d.date}>
								<button className={cx('w-full px-4 py-3.5 text-left transition hover:bg-surface-2/50 sm:px-5', isOpen && 'bg-surface-2/50')} onClick={() => setOpen(isOpen ? null : d.date)}>
									{/* mobile */}
									<div className="flex items-center gap-3 sm:hidden">
										<div className="w-12 shrink-0 rounded-xl bg-surface-2 py-1.5 text-center">
											<div className="num text-[18px] leading-none font-semibold">{d.date.slice(8)}</div>
											<div className="text-[10.5px] text-muted">{fmtDate(d.date, { weekday: 'short' })}</div>
										</div>
										<div className="min-w-0 flex-1">
											<div className="num text-[13.5px]">{d.firstIn ? `${fmtTime(d.firstIn, data.timezone)} → ${fmtTime(d.lastOut, data.timezone)}` : '—'}</div>
											<div className="text-[12px] text-muted">{d.workedMinutes ? hm(d.workedMinutes) : ''}{d.isLate ? ` · late ${d.lateMinutes}m` : ''}</div>
										</div>
										<StatusBadge status={d.status} />
									</div>
									{/* desktop */}
									<div className="hidden grid-cols-[120px_130px_1fr_1fr_1fr_100px_32px] items-center gap-3 text-[13.5px] sm:grid">
										<span><span className="font-medium">{fmtDate(d.date, { day: 'numeric', month: 'short' })}</span> <span className="text-muted">{fmtDate(d.date, { weekday: 'short' })}</span></span>
										<span><StatusBadge status={d.status} /></span>
										<span className="num">{fmtTime(d.firstIn, data.timezone)}</span>
										<span className="num">{fmtTime(d.lastOut, data.timezone)}</span>
										<span className="num">{d.workedMinutes ? hm(d.workedMinutes) : '—'}</span>
										<span className={cx('num', d.isLate ? 'text-warn' : 'text-muted')}>{d.isLate ? `${d.lateMinutes}m` : '—'}</span>
										<ChevronRight className={cx('size-4 text-muted transition', isOpen && 'rotate-90')} />
									</div>
								</button>
								{isOpen && (
									<div className="bg-surface-2/50 px-4 pb-4 sm:px-5">
										{evs.length === 0 ? (
											<p className="text-[12.5px] text-muted">No punches recorded for this day.</p>
										) : (
											<ol className="relative space-y-2.5 border-l-2 border-line pl-4 text-[12.5px]">
												{evs.map((e) => (
													<li key={e.id} className="relative flex flex-wrap items-center gap-x-3">
														<span className={cx('absolute -left-[23px] size-3 rounded-full ring-2 ring-surface', !e.accepted ? 'bg-muted' : e.type === 'IN' ? 'bg-in' : 'bg-out')} />
														<span className={cx('num w-9 font-semibold', e.type === 'IN' ? 'text-in' : 'text-out')}>{e.type}</span>
														<span className="num w-12">{fmtTime(e.effectiveTime, data.timezone)}</span>
														<span className={cx('flex-1', e.accepted ? 'text-muted' : 'text-out')}>{e.voidsEventId ? 'Voided by admin' : e.accepted ? (e.source === 'PORTAL' ? 'Marked from portal' : titleCase(e.source)) : e.rejectReason}</span>
													</li>
												))}
											</ol>
										)}
									</div>
								)}
							</div>
						);
					})}
				</div>
			</div>
		</div>
	);
}

const DOT: Record<string, string> = { PRESENT: 'bg-in', INCOMPLETE: 'bg-warn', ABSENT: 'bg-out', ON_LEAVE: 'bg-info', HOLIDAY: 'bg-gold', WEEKLY_OFF: 'bg-line-strong' };

function MonthlyView() {
	const [month, setMonth] = useState(todayIso().slice(0, 7));
	const { data, error } = useApiData(() => api<{ month: string; timezone: string; days: Day[]; summary: Record<string, number> }>(`/portal/attendance/monthly?month=${month}`), [month]);
	const [sel, setSel] = useState<Day | null>(null);
	useEffect(() => setSel(null), [month]);
	const shift = (n: number) => {
		const [y, m] = month.split('-').map(Number);
		const d = new Date(Date.UTC(y, m - 1 + n, 1));
		setMonth(d.toISOString().slice(0, 7));
	};
	const first = new Date(`${month}-01T00:00:00Z`);
	const lead = (first.getUTCDay() + 6) % 7;
	return (
		<div className="space-y-4">
			<div className="flex items-center justify-between">
				<button className="btn btn-ghost btn-sm px-2" onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft className="size-5" /></button>
				<span className="text-[16px] font-semibold">{first.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</span>
				<button className="btn btn-ghost btn-sm px-2" disabled={month >= todayIso().slice(0, 7)} onClick={() => shift(1)} aria-label="Next month"><ChevronRight className="size-5" /></button>
			</div>
			{error && <ErrorNote message={error} />}
			{!data ? (
				<Loading />
			) : (
				<div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:items-start">
					<div className="card p-3 lg:p-4">
						<div className="grid grid-cols-7 text-center text-[11px] text-muted">{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <div key={i} className="py-1">{d}</div>)}</div>
						<div className="grid grid-cols-7 gap-1">
							{Array.from({ length: lead }).map((_, i) => <div key={`l${i}`} />)}
							{data.days.map((d) => (
								<button key={d.date} onClick={() => setSel(d)} className={cx('flex aspect-square flex-col items-center justify-center gap-1 rounded-xl text-[13px] transition lg:aspect-auto lg:h-14', sel?.date === d.date ? 'bg-accent text-accent-ink' : 'hover:bg-surface-2', d.date === todayIso() && sel?.date !== d.date && 'ring-1 ring-gold')}>
									<span className="num">{Number(d.date.slice(8))}</span>
									<span className={cx('size-1.5 rounded-full', DOT[d.status] ?? 'bg-transparent')} />
								</button>
							))}
						</div>
					</div>
					<div className="space-y-4">
					{sel ? (
						<div className="card flex items-center justify-between p-4">
							<div>
								<div className="text-[13px] font-medium">{fmtDate(sel.date, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
								<div className="num text-[12.5px] text-muted">{sel.firstIn ? `${fmtTime(sel.firstIn, data.timezone)} → ${fmtTime(sel.lastOut, data.timezone)} · ${hm(sel.workedMinutes)}` : 'No punches'}</div>
							</div>
							<StatusBadge status={sel.status} />
						</div>
					) : (
						<div className="card p-4 text-[13px] text-muted">Tap a day to see its punches.</div>
					)}
					<div className="grid grid-cols-3 gap-2">
						{[
							['Present', data.summary.present, 'text-in'],
							['Absent', data.summary.absent, 'text-out'],
							['Late', data.summary.late, 'text-warn'],
							['Leave', data.summary.leave, 'text-info'],
							['Incomplete', data.summary.incomplete, 'text-warn'],
							['Holidays', data.summary.holidays, 'text-gold'],
						].map(([l, v, c]) => (
							<div key={l as string} className="card p-3 text-center">
								<div className={cx('num text-[22px] font-medium', c as string)}>{v}</div>
								<div className="text-[11.5px] text-muted">{l}</div>
							</div>
						))}
					</div>
					<p className="text-center text-[12.5px] text-muted">Total worked: <span className="num text-ink">{hm(data.summary.workedMinutes)}</span></p>
					</div>
				</div>
			)}
		</div>
	);
}

function ShiftView() {
	const { me } = usePortal();
	const s = me.employee.shift;
	const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
	if (!s) return <div className="card"><Empty title="No shift assigned" description="Contact your admin." /></div>;
	return (
		<div className="grid gap-4 lg:grid-cols-2 lg:items-start">
			<div className="card p-5 lg:row-span-2">
				<div className="text-[13px] text-muted">{s.name}</div>
				<div className="num mt-1 text-[34px] font-medium tracking-[-0.02em]">{s.startTime} – {s.endTime}</div>
				<div className="mt-1 text-[13px] text-muted">{s.graceMinutes} minutes grace before you are marked late</div>
				<div className="mt-4 flex gap-1.5">
					{days.map((d, i) => <span key={d} className={cx('flex-1 rounded-lg py-1.5 text-center text-[12px]', s.workDays.includes(i + 1) ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-muted')}>{d}</span>)}
				</div>
			</div>
			{me.employee.officeLocation && (
				<div className="card p-5">
					<div className="text-[13px] text-muted">Office</div>
					<div className="mt-1 text-[16px] font-medium">{me.employee.officeLocation.name}</div>
					{me.employee.officeLocation.address && <div className="text-[13px] text-muted">{me.employee.officeLocation.address}</div>}
					<div className="mt-2 text-[12.5px] text-muted">Attendance can be marked within {me.employee.officeLocation.radiusMeters} m of the office.</div>
				</div>
			)}
			{me.employee.reportingManager && <div className="card p-5"><div className="text-[13px] text-muted">Reporting manager</div><div className="mt-1 text-[15px] font-medium">{me.employee.reportingManager}</div></div>}
		</div>
	);
}

function HolidaysView() {
	const [year, setYear] = useState(new Date().getFullYear());
	const { data, error } = useApiData(() => api<{ id: string; name: string; date: string; optional: boolean }[]>(`/portal/holidays?year=${year}`), [year]);
	const today = todayIso();
	return (
		<div className="space-y-4">
			<div className="flex items-center justify-between">
				<button className="btn btn-ghost btn-sm px-2" onClick={() => setYear(year - 1)} aria-label="Previous year"><ChevronLeft className="size-5" /></button>
				<span className="num text-[16px] font-semibold">{year}</span>
				<button className="btn btn-ghost btn-sm px-2" onClick={() => setYear(year + 1)} aria-label="Next year"><ChevronRight className="size-5" /></button>
			</div>
			{error && <ErrorNote message={error} />}
			{!data ? <Loading /> : data.length === 0 ? <div className="card"><Empty title="No holidays published" /></div> : (
				<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
					{data.map((h) => (
						<div key={h.id} className={cx('card flex items-center gap-4 p-4', h.date < today && 'opacity-50')}>
							<div className="w-12 shrink-0 rounded-xl bg-gold/12 py-2 text-center text-gold">
								<div className="num text-[20px] leading-none font-medium">{h.date.slice(8)}</div>
								<div className="text-[11px] text-muted">{fmtDate(h.date, { month: 'short' })}</div>
							</div>
							<div className="flex-1">
								<div className="text-[14.5px] font-medium">{h.name}</div>
								<div className="text-[12px] text-muted">{fmtDate(h.date, { weekday: 'long' })}</div>
							</div>
							{h.optional && <Badge>Optional</Badge>}
						</div>
					))}
				</div>
			)}
		</div>
	);
}

function ProfileView() {
	const { me, reload } = usePortal();
	const toast = useToast();
	const e = me.employee;
	const [pw, setPw] = useState('');
	const [pw2, setPw2] = useState('');
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [enrol, setEnrol] = useState<'consent' | 'capture' | null>(null);

	async function changePw(ev: FormEvent) {
		ev.preventDefault();
		if (pw !== pw2) return setErr('Passwords do not match.');
		setBusy(true);
		setErr(null);
		try {
			await api('/portal/password', { body: { newPassword: pw } });
			toast('ok', 'Password updated');
			setPw('');
			setPw2('');
		} catch (x) {
			setErr(errorText(x));
		} finally {
			setBusy(false);
		}
	}
	async function withdraw() {
		if (!confirm('Delete your face template and withdraw consent?')) return;
		try {
			await api('/portal/face/withdraw', { method: 'POST' });
			toast('ok', 'Face data deleted');
			reload();
		} catch (x) {
			toast('err', errorText(x));
		}
	}

	const rows: { k: string; v: React.ReactNode; icon: typeof Bell }[] = [
		{ k: 'Employee code', v: <span className="num">{e.employeeCode}</span>, icon: Hash },
		{ k: 'Name as per Aadhaar', v: e.aadhaarName, icon: UserRound },
		{ k: 'Mobile', v: <span className="num">{e.phone}</span>, icon: Phone },
		{ k: 'Email', v: e.email, icon: Mail },
		{ k: 'Department', v: e.department, icon: Building2 },
		{ k: 'Designation', v: e.designation, icon: Briefcase },
		{ k: 'Employment', v: titleCase(e.employmentType), icon: ShieldCheck },
		{ k: 'Joined', v: fmtDate(e.joiningDate.slice(0, 10)), icon: CalendarDays },
	];
	return (
		<div className="space-y-5">
			<section className="relative overflow-hidden rounded-[24px] bg-gradient-to-br from-[#123527] via-[#1b4a36] to-[#2a6a4c] p-5 text-white shadow-xl shadow-[#123527]/20 sm:p-6">
				<div className="pointer-events-none absolute -top-16 -right-12 size-48 rounded-full bg-white/[0.06]" />
				<div className="relative flex flex-wrap items-center gap-4">
					<span className="grid size-16 shrink-0 place-items-center rounded-2xl bg-white/15 text-[22px] font-semibold ring-1 ring-white/20">{initials(e.name)}</span>
					<div className="min-w-0 flex-1">
						<h2 className="truncate text-[22px] leading-tight font-semibold">{e.name}</h2>
						<p className="truncate text-[13px] text-white/70">{[e.designation, e.department].filter(Boolean).join(' · ') || 'Employee'}</p>
						<div className="mt-2 flex flex-wrap gap-1.5 text-[11.5px]">
							<span className="num rounded-full bg-white/15 px-2.5 py-0.5">{e.employeeCode}</span>
							{e.officeLocation && <span className="rounded-full bg-white/15 px-2.5 py-0.5">{e.officeLocation.name}</span>}
							{me.face.enabled && <span className={cx('rounded-full px-2.5 py-0.5', e.faceEnrolled ? 'bg-emerald-400/90 text-emerald-950' : 'bg-white/15')}>{e.faceEnrolled ? 'Face enrolled' : 'Face not enrolled'}</span>}
						</div>
					</div>
				</div>
			</section>

			<div className="grid gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:items-start">
				<section className="card p-4 sm:p-5">
					<div className="mb-3 flex items-center justify-between">
						<h3 className="text-[15px] font-semibold">Personal details</h3>
						<span className="text-[11.5px] text-muted">Read only</span>
					</div>
					<div className="grid gap-2.5 sm:grid-cols-2">
						{rows.map((r) => (
							<div key={r.k} className="flex items-center gap-3 rounded-xl bg-surface-2/70 px-3 py-2.5">
								<span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface text-muted"><r.icon className="size-4" strokeWidth={1.8} /></span>
								<div className="min-w-0">
									<div className="text-[11px] text-muted">{r.k}</div>
									<div className="truncate text-[13.5px] font-medium">{r.v || '—'}</div>
								</div>
							</div>
						))}
					</div>
					<p className="mt-3 text-[12px] text-muted">To correct any detail, contact your HR admin.</p>
				</section>

				<div className="space-y-5">
					{me.face.enabled && (
						<section className="card p-5">
							<div className="flex items-start gap-3">
								<span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent"><ScanFace className="size-5" /></span>
								<div className="flex-1">
									<div className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">Face verification {e.faceEnrolled ? <Badge tone="in">Enrolled</Badge> : <Badge>Not enrolled</Badge>}</div>
									<p className="mt-1 text-[13px] text-muted">{me.face.requiredForPunch ? 'Your company requires a face check when marking attendance.' : 'Optional extra security for your attendance.'}</p>
								</div>
							</div>
							{enrol === 'capture' ? (
								<div className="mt-5"><FaceCapture mode="enroll" onCancel={() => setEnrol(null)} onDone={() => (setEnrol(null), toast('ok', 'Face enrolled'), reload())} /></div>
							) : enrol === 'consent' ? (
								<div className="mt-4 space-y-3 rounded-xl bg-surface-2 p-4 text-[13px] leading-relaxed">
									<p><strong>Consent.</strong> {me.tenant.name} will store an encrypted numeric template of your face (not a photo) to confirm it is you when marking attendance. It is kept until you withdraw consent, leave the company, or the retention period ends, whichever is first. You can withdraw at any time here.</p>
									<div className="grid grid-cols-2 gap-2">
										<Button variant="secondary" onClick={() => setEnrol(null)}>Not now</Button>
										<Button onClick={() => setEnrol('capture')}><ShieldCheck className="size-4" /> I agree</Button>
									</div>
								</div>
							) : (
								<div className="mt-4 flex flex-wrap gap-2">
									<Button variant={e.faceEnrolled ? 'secondary' : 'primary'} onClick={() => setEnrol('consent')}>{e.faceEnrolled ? 'Re-enrol' : 'Enrol my face'}</Button>
									{e.faceEnrolled && <Button variant="ghost" className="text-out" onClick={withdraw}>Withdraw consent</Button>}
								</div>
							)}
						</section>
					)}

					<form onSubmit={changePw} className="card space-y-4 p-5">
						<div className="flex items-start gap-3">
							<span className="grid size-10 shrink-0 place-items-center rounded-xl bg-gold/15 text-gold"><KeyRound className="size-5" /></span>
							<div>
								<div className="text-[15px] font-semibold">{e.hasPassword ? 'Change portal password' : 'Set a portal password'}</div>
								<p className="mt-0.5 text-[12.5px] text-muted">At least 10 characters with a letter and a number.</p>
							</div>
						</div>
						<Field label="New password"><input className="input h-11" type="password" autoComplete="new-password" value={pw} onChange={(x) => setPw(x.target.value)} /></Field>
						<Field label="Confirm password"><input className="input h-11" type="password" autoComplete="new-password" value={pw2} onChange={(x) => setPw2(x.target.value)} /></Field>
						{err && <ErrorNote message={err} />}
						<Button type="submit" loading={busy} disabled={!pw} className="h-11 w-full">Save password</Button>
					</form>
				</div>
			</div>
		</div>
	);
}

function NotificationsView() {
	const { reload } = usePortal();
	const { data, error } = useApiData(() => api<{ id: string; title: string; body: string; readAt: string | null; createdAt: string }[]>('/portal/notifications'), []);
	useEffect(() => {
		if (data?.some((n) => !n.readAt)) api('/portal/notifications/read', { method: 'POST' }).then(reload).catch(() => {});
	}, [data, reload]);
	if (error) return <ErrorNote message={error} />;
	if (!data) return <Loading />;
	if (!data.length) return <div className="card"><Empty title="No notifications" description="Decisions on your requests appear here." /></div>;
	return (
		<div className="card mx-auto max-w-3xl divide-y divide-line">
			{data.map((n) => (
				<div key={n.id} className="px-4 py-3.5">
					<div className="flex items-center gap-2 text-[14px] font-medium">{!n.readAt && <span className="size-1.5 rounded-full bg-gold" />}{n.title}</div>
					<p className="mt-0.5 text-[13px] text-ink-2">{n.body}</p>
					<div className="mt-1 text-[11.5px] text-muted">{fmtDateTime(n.createdAt)}</div>
				</div>
			))}
		</div>
	);
}
