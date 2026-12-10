'use client';

import { CalendarDays, CheckCircle2, ChevronRight, Clock, FileClock, History, LayoutGrid, LogIn, LogOut, MapPin, PlaneTakeoff, ScanFace, Timer, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { FaceCapture } from '@/components/face-capture';
import { usePortal } from '@/components/portal-context';
import { Button, cx, Loading, useApiData } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { fmtDate, fmtTime, hm, initials } from '@/lib/format';

interface Today {
	today: string;
	timezone: string;
	firstIn: string | null;
	lastOut: string | null;
	workedMinutes: number;
	isLate: boolean;
	canPunchIn: boolean;
	canPunchOut: boolean;
}
interface PunchResult {
	accepted: boolean;
	reason: string | null;
	confidence: number;
	distanceMeters: number | null;
	serverTime?: string;
	type?: 'IN' | 'OUT';
	workedMinutes?: number;
}

function uuid() {
	if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
	const b = crypto.getRandomValues(new Uint8Array(16));
	b[6] = (b[6] & 0x0f) | 0x40;
	b[8] = (b[8] & 0x3f) | 0x80;
	const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
function deviceId() {
	let id = localStorage.getItem('hrm-device');
	if (!id) localStorage.setItem('hrm-device', (id = uuid()));
	return id;
}
function locate(): Promise<GeolocationPosition> {
	return new Promise((resolve, reject) => {
		if (!navigator.geolocation) return reject(new Error('Location is not available on this device.'));
		navigator.geolocation.getCurrentPosition(resolve, (e) => reject(new Error(e.code === e.PERMISSION_DENIED ? 'Location permission is off. Allow location access for this site in your browser settings, then try again.' : e.code === e.TIMEOUT ? 'Could not get a GPS fix in time. Move near a window or outdoors and try again.' : 'Your location is unavailable. Turn on GPS and try again.')), { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
	});
}

interface Monthly {
	month: string;
	days: { date: string; status: string; isLate: boolean; workedMinutes: number }[];
	summary: { present: number; incomplete: number; absent: number; leave: number; holidays: number; weeklyOff: number; late: number; workedMinutes: number };
}
interface Balance { id: string; name: string; code: string; paid: boolean; quota: number; used: number; pending: number; available: number }
interface Holiday { id: string; name: string; date: string; optional: boolean }

const DAY_TONE: Record<string, string> = {
	PRESENT: 'bg-in',
	INCOMPLETE: 'bg-warn',
	ABSENT: 'bg-out',
	ON_LEAVE: 'bg-info',
	HOLIDAY: 'bg-gold',
	WEEKLY_OFF: 'bg-line-strong',
	UPCOMING: 'bg-surface-2 ring-1 ring-inset ring-line',
	NOT_STARTED: 'bg-surface-2 ring-1 ring-inset ring-line',
};

const optional = <T,>(p: Promise<T>) => p.catch(() => null);

type Flow = { type: 'IN' | 'OUT'; stage: 'locating' | 'face' | 'sending' | 'result'; result?: PunchResult; error?: string; pos?: GeolocationPosition };

export default function PortalHome() {
	const { me, base } = usePortal();
	const today = useApiData(() => api<Today>('/portal/attendance/today'), []);
	const monthly = useApiData(() => (me.modules.monthlyAttendance.enabled ? optional(api<Monthly>('/portal/attendance/monthly')) : Promise.resolve(null)), []);
	const balances = useApiData(() => (me.modules.leave.enabled ? optional(api<Balance[]>('/portal/leave/balances')) : Promise.resolve(null)), []);
	const holidays = useApiData(() => (me.modules.holidayCalendar.enabled ? optional(api<Holiday[]>('/portal/holidays')) : Promise.resolve(null)), []);
	const [flow, setFlow] = useState<Flow | null>(null);
	const [now, setNow] = useState(() => new Date());
	useEffect(() => {
		const id = setInterval(() => setNow(new Date()), 15_000);
		return () => clearInterval(id);
	}, []);
	const e = me.employee;
	const tz = me.tenant.timezone;
	const faceNeeded = me.face.enabled && me.face.requiredForPunch;
	const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: tz }).format(now));
	const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

	async function send(type: 'IN' | 'OUT', pos: GeolocationPosition, faceTicket?: string) {
		setFlow({ type, stage: 'sending' });
		try {
			const result = await api<PunchResult>('/portal/attendance/punch', {
				body: { type, latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy, positionTimestamp: pos.timestamp, deviceId: deviceId(), nonce: uuid(), faceTicket: faceTicket ?? null },
			});
			setFlow({ type, stage: 'result', result });
			today.reload();
			monthly.reload();
		} catch (x) {
			setFlow({ type, stage: 'result', error: errorText(x) });
		}
	}

	async function start(type: 'IN' | 'OUT') {
		setFlow({ type, stage: 'locating' });
		let pos: GeolocationPosition;
		try {
			pos = await locate();
		} catch (x) {
			return setFlow({ type, stage: 'result', error: (x as Error).message });
		}
		if (faceNeeded) {
			if (!e.faceEnrolled) return setFlow({ type, stage: 'result', error: 'Face verification is required by your company. Enrol your face under VIEW → Profile first, or raise a missed punch request.' });
			return setFlow({ type, stage: 'face', pos });
		}
		await send(type, pos);
	}

	const t = today.data;
	// Live worked time while checked in; the server total once checked out.
	const worked = t ? (t.firstIn && !t.lastOut ? Math.max(t.workedMinutes, Math.floor((now.getTime() - new Date(t.firstIn).getTime()) / 60000)) : t.workedMinutes) : 0;
	const shiftMinutes = e.shift ? (() => {
		const [sh, sm] = e.shift.startTime.split(':').map(Number);
		const [eh, em] = e.shift.endTime.split(':').map(Number);
		const m = eh! * 60 + em! - (sh! * 60 + sm!);
		return m > 0 ? m : m + 1440;
	})() : 540;
	const progress = Math.min(100, Math.round((worked / shiftMinutes) * 100));
	const status = !t
		? null
		: t.lastOut
			? { label: 'Day complete', tone: 'bg-white/15 text-white' }
			: t.firstIn
				? { label: t.isLate ? 'Working · came in late' : 'Working now', tone: t.isLate ? 'bg-gold/90 text-white' : 'bg-emerald-400/90 text-emerald-950' }
				: { label: 'Not checked in', tone: 'bg-white/15 text-white' };

	const m = monthly.data;
	const workdays = m ? m.summary.present + m.summary.incomplete + m.summary.absent : 0;
	const rate = m && workdays ? Math.round(((m.summary.present + m.summary.incomplete) / workdays) * 100) : null;
	const paidLeave = balances.data?.filter((b) => b.paid) ?? [];
	const nextHoliday = holidays.data?.find((h) => h.date >= (t?.today ?? ''));
	const daysTo = nextHoliday && t ? Math.round((Date.parse(nextHoliday.date) - Date.parse(t.today)) / 86_400_000) : null;

	const quick = [
		{ slug: 'leave', on: me.modules.leave.enabled, label: 'Apply leave', sub: 'Plan time off', icon: PlaneTakeoff, tone: 'from-[#e8f3ec] to-[#d5eadd] text-[#16855a]' },
		{ slug: 'missed-punch', on: me.modules.missedPunch.enabled, label: 'Missed punch', sub: 'Fix IN / OUT', icon: FileClock, tone: 'from-[#fdf1e3] to-[#f8e2c6] text-[#a1793c]' },
		{ slug: 'permission', on: me.modules.permission.enabled, label: 'Permission', sub: 'A few hours off', icon: Timer, tone: 'from-[#e9effb] to-[#d6e2f7] text-[#3a63b8]' },
		{ slug: 'history', on: me.modules.attendanceHistory.enabled, label: 'History', sub: 'Daily punches', icon: History, tone: 'from-[#f3ecf8] to-[#e6d9f1] text-[#7a4fa3]' },
	].filter((q) => q.on);

	return (
		<div className="rise grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start">
			{/* ---------- Left: identity, today, IN / OUT / VIEW ---------- */}
			<div className="space-y-5">
				<section className="relative overflow-hidden rounded-[26px] bg-gradient-to-br from-[#123527] via-[#1b4a36] to-[#2a6a4c] p-5 text-white shadow-xl shadow-[#123527]/20">
					<div className="pointer-events-none absolute -top-16 -right-12 size-48 rounded-full bg-white/[0.06]" />
					<div className="pointer-events-none absolute -bottom-20 -left-10 size-44 rounded-full bg-[#d4a95a]/10" />
					<div className="relative flex items-start gap-3.5">
						<span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white/15 text-[16px] font-semibold ring-1 ring-white/20">{initials(e.name)}</span>
						<div className="min-w-0 flex-1">
							<div className="text-[12.5px] text-white/70">{greeting}</div>
							<h1 className="truncate text-[21px] leading-tight font-semibold tracking-[-0.01em]">{e.name}</h1>
							<div className="mt-0.5 truncate text-[12px] text-white/65">
								<span className="num">{e.employeeCode}</span>
								{e.designation && <> · {e.designation}</>}
								{e.department && <> · {e.department}</>}
							</div>
						</div>
					</div>
					<div className="relative mt-5 flex items-end justify-between gap-3">
						<div>
							<div className="num text-[38px] leading-none font-medium tracking-[-0.03em]">{fmtTime(now, tz)}</div>
							<div className="mt-1.5 text-[12.5px] text-white/70">{fmtDate(now, { weekday: 'long', day: 'numeric', month: 'long' }, tz)}</div>
						</div>
						{status && <span className={cx('rounded-full px-3 py-1 text-[11.5px] font-medium whitespace-nowrap', status.tone)}>{status.label}</span>}
					</div>
					{e.shift && (
						<div className="relative mt-4 flex items-center gap-1.5 text-[12px] text-white/70">
							<Clock className="size-3.5" /> {e.shift.name} shift · <span className="num">{e.shift.startTime}–{e.shift.endTime}</span>
						</div>
					)}
				</section>

				<section className="card p-4">
					{!t ? (
						<Loading />
					) : (
						<>
							<div className="grid grid-cols-3 gap-2 text-center">
								<Stat label="Check in" value={fmtTime(t.firstIn, t.timezone)} tone={t.isLate ? 'text-warn' : undefined} note={t.isLate ? 'Late' : undefined} />
								<Stat label="Check out" value={fmtTime(t.lastOut, t.timezone)} />
								<Stat label="Worked" value={worked ? hm(worked) : '—'} />
							</div>
							<div className="mt-4">
								<div className="flex justify-between text-[11.5px] text-muted">
									<span>Today’s progress</span>
									<span className="num">{progress}% of {hm(shiftMinutes)}</span>
								</div>
								<div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2">
									<div className="h-full rounded-full bg-gradient-to-r from-in to-[#3fbf86] transition-[width] duration-700" style={{ width: `${progress}%` }} />
								</div>
							</div>
						</>
					)}
				</section>

				{!e.officeLocation && <div className="rounded-xl bg-warn-soft px-4 py-3 text-[13px] text-warn">No office location is assigned to you yet. Ask your admin before marking attendance.</div>}

				<section className="grid grid-cols-2 gap-3">
					<PunchButton kind="IN" disabled={!t?.canPunchIn || !!flow} hint={t && !t.canPunchIn ? (t.lastOut ? 'Done for today' : 'Checked in') : 'Tap to check in'} onClick={() => start('IN')} />
					<PunchButton kind="OUT" disabled={!t?.canPunchOut || !!flow} hint={t && !t.canPunchOut ? (t.lastOut ? 'Checked out' : 'Check in first') : 'Tap to check out'} onClick={() => start('OUT')} />
					<Link href={`${base}/view`} className="col-span-2 flex h-[72px] items-center gap-4 rounded-[22px] bg-accent px-5 text-accent-ink shadow-lg shadow-accent/20 transition active:scale-[0.99]">
						<span className="grid size-11 place-items-center rounded-2xl bg-white/10"><LayoutGrid className="size-5" strokeWidth={1.8} /></span>
						<span className="flex-1">
							<span className="block text-[20px] leading-none font-semibold tracking-[0.06em]">VIEW</span>
							<span className="mt-1 block text-[11.5px] opacity-70">Leave, requests, history and more</span>
						</span>
						<ChevronRight className="size-5 opacity-70" />
					</Link>
				</section>

				{e.officeLocation && (
					<div className="flex items-center gap-2 px-1 text-[12px] text-muted">
						<MapPin className="size-3.5 shrink-0" /> <span className="truncate">{e.officeLocation.name} · within {e.officeLocation.radiusMeters} m</span>
						{faceNeeded && <span className="ml-auto flex shrink-0 items-center gap-1"><ScanFace className="size-3.5" /> Face check on</span>}
					</div>
				)}
			</div>

			{/* ---------- Right: month, leave, holiday, shortcuts ---------- */}
			<div className="space-y-5">
				{m && (
					<section className="card p-4">
						<div className="flex items-center justify-between">
							<div>
								<div className="eyebrow">This month</div>
								<div className="mt-0.5 text-[15px] font-semibold">{fmtDate(`${m.month}-01`, { month: 'long', year: 'numeric' })}</div>
							</div>
							{rate != null && (
								<div className="text-right">
									<div className="num text-[22px] leading-none font-semibold text-in">{rate}%</div>
									<div className="text-[11px] text-muted">attendance</div>
								</div>
							)}
						</div>
						<div className="mt-4 grid grid-cols-4 gap-2">
							<Tile label="Present" value={m.summary.present + m.summary.incomplete} className="bg-in-soft text-in" />
							<Tile label="Absent" value={m.summary.absent} className="bg-out-soft text-out" />
							<Tile label="Late" value={m.summary.late} className="bg-warn-soft text-warn" />
							<Tile label="Leave" value={m.summary.leave} className="bg-info-soft text-info" />
						</div>
						<div className="mt-4 grid grid-cols-7 gap-1.5">
							{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <div key={i} className="text-center text-[10.5px] text-muted">{d}</div>)}
							{Array.from({ length: (new Date(`${m.month}-01T00:00:00Z`).getUTCDay() + 6) % 7 }).map((_, i) => <div key={`pad${i}`} />)}
							{m.days.map((d) => (
								<div
									key={d.date}
									title={`${fmtDate(d.date)} · ${d.status.replace('_', ' ').toLowerCase()}${d.isLate ? ' · late' : ''}`}
									className={cx('relative grid aspect-square place-items-center rounded-lg lg:aspect-auto lg:h-9 text-[11px] font-medium', DAY_TONE[d.status] ?? 'bg-surface-2', ['PRESENT', 'ABSENT', 'ON_LEAVE', 'HOLIDAY', 'INCOMPLETE'].includes(d.status) ? 'text-white' : 'text-muted', d.date === t?.today && 'ring-2 ring-ink ring-offset-1 ring-offset-surface')}
								>
									{Number(d.date.slice(8))}
									{d.isLate && <span className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-gold ring-1 ring-white" />}
								</div>
							))}
						</div>
						<div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
							{[['bg-in', 'Present'], ['bg-warn', 'Incomplete'], ['bg-out', 'Absent'], ['bg-info', 'Leave'], ['bg-gold', 'Holiday'], ['bg-line-strong', 'Week off']].map(([c, l]) => (
								<span key={l} className="flex items-center gap-1"><span className={cx('size-2 rounded-full', c)} />{l}</span>
							))}
							<span className="ml-auto num">{hm(m.summary.workedMinutes)} worked</span>
						</div>
					</section>
				)}

				{paidLeave.length > 0 && (
					<section className="card p-4">
						<div className="flex items-center justify-between">
							<div className="eyebrow">Leave balance</div>
							<Link href={`${base}/view/leave`} className="text-[12.5px] font-medium text-accent">Apply</Link>
						</div>
						<div className="mt-3 grid grid-cols-2 gap-2.5">
							{paidLeave.map((b) => (
								<div key={b.id} className="rounded-xl border border-line p-3">
									<div className="flex items-baseline justify-between">
										<span className="truncate text-[12.5px] text-ink-2">{b.name}</span>
										<span className="num text-[10.5px] text-muted">{b.code}</span>
									</div>
									<div className="num mt-1 text-[20px] font-semibold">
										{b.available}
										<span className="text-[12px] font-normal text-muted"> / {b.quota}</span>
									</div>
									<div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
										<div className="h-full rounded-full bg-accent" style={{ width: `${b.quota ? Math.round((b.available / b.quota) * 100) : 0}%` }} />
									</div>
									{b.pending > 0 && <div className="mt-1 text-[10.5px] text-warn">{b.pending} pending</div>}
								</div>
							))}
						</div>
					</section>
				)}

				{nextHoliday && (
					<Link href={`${base}/view/holidays`} className="card flex items-center gap-4 p-4 transition active:bg-surface-2">
						<span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-gold/15 text-gold">
							<CalendarDays className="size-5" strokeWidth={1.8} />
						</span>
						<span className="min-w-0 flex-1">
							<span className="eyebrow block">Next holiday</span>
							<span className="block truncate text-[15px] font-semibold">{nextHoliday.name}</span>
							<span className="block text-[12px] text-muted">{fmtDate(nextHoliday.date, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
						</span>
						{daysTo != null && <span className="num rounded-full bg-surface-2 px-2.5 py-1 text-[11.5px] text-ink-2">{daysTo === 0 ? 'Today' : `in ${daysTo} d`}</span>}
					</Link>
				)}

				{quick.length > 0 && (
					<section className="card p-4">
						<div className="mb-3 flex items-center justify-between px-0.5">
							<span className="eyebrow">Quick actions</span>
							<Link href={`${base}/view`} className="text-[12px] font-medium text-accent hover:underline">See all</Link>
						</div>
						<div className="grid grid-cols-2 gap-2.5">
							{quick.map((q) => (
								<Link
									key={q.slug}
									href={`${base}/view/${q.slug}`}
									className="group flex flex-col items-start gap-2.5 rounded-2xl border border-line bg-surface p-3.5 transition sm:flex-row sm:items-center sm:gap-3 sm:p-3 hover:-translate-y-0.5 hover:border-accent/30 hover:shadow-md active:scale-[0.98]"
								>
									<span className={cx('grid size-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br', q.tone)}>
										<q.icon className="size-5" strokeWidth={1.9} />
									</span>
									<span className="w-full min-w-0 sm:flex-1">
										<span className="block truncate text-[13.5px] leading-tight font-semibold">{q.label}</span>
										<span className="mt-0.5 block truncate text-[11.5px] text-muted">{q.sub}</span>
									</span>
									<ChevronRight className="hidden size-4 shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-accent sm:block" />
								</Link>
							))}
						</div>
					</section>
				)}
			</div>

			{flow && (
				<div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center">
					<div className="rise w-full max-w-lg rounded-t-[28px] bg-surface p-6 pb-10 sm:rounded-[28px]">
						{flow.stage === 'locating' && <Waiting title={`Marking ${flow.type}`} text="Getting your precise location…" />}
						{flow.stage === 'sending' && <Waiting title={`Marking ${flow.type}`} text="Verifying…" />}
						{flow.stage === 'face' && flow.pos && (
							<FaceCapture mode="verify" onCancel={() => setFlow(null)} onDone={(ticket) => send(flow.type, flow.pos!, ticket)} />
						)}
						{flow.stage === 'result' && (
							<div className="text-center">
								{flow.result?.accepted ? (
									<>
										<CheckCircle2 className="mx-auto size-16 text-in" strokeWidth={1.6} />
										<h2 className="mt-4 text-[22px] font-semibold">{flow.type === 'IN' ? 'Checked in' : 'Checked out'}</h2>
										<p className="num mt-1 text-[32px] font-medium tracking-[-0.02em]">{fmtTime(flow.result.serverTime ?? new Date().toISOString(), tz)}</p>
										{flow.type === 'OUT' && flow.result.workedMinutes != null && <p className="mt-1 text-[14px] text-muted">Worked {hm(flow.result.workedMinutes)} today</p>}
									</>
								) : (
									<>
										<XCircle className="mx-auto size-16 text-out" strokeWidth={1.6} />
										<h2 className="mt-4 text-[20px] font-semibold">Attendance not marked</h2>
										<p className="mx-auto mt-2 max-w-sm text-[15px] leading-relaxed text-ink-2">{flow.error ?? flow.result?.reason}</p>
										{flow.result?.distanceMeters != null && <p className="num mt-2 text-[12.5px] text-muted">You are about {Math.round(flow.result.distanceMeters)} m from {e.officeLocation?.name ?? 'the office'}.</p>}
									</>
								)}
								<div className={cx('mt-7 grid gap-2', !flow.result?.accepted && 'grid-cols-2')}>
									{!flow.result?.accepted && <Button variant="secondary" className="h-12" onClick={() => start(flow.type)}>Try again</Button>}
									<Button className="h-12" onClick={() => setFlow(null)}>Done</Button>
								</div>
								{!flow.result?.accepted && me.modules.missedPunch.enabled && (
									<Link href={`${base}/view/missed-punch`} className="mt-4 block text-[13px] text-muted underline underline-offset-4">Raise a missed punch request</Link>
								)}
							</div>
						)}
					</div>
				</div>
			)}
		</div>
	);
}

function Stat({ label, value, tone, note }: { label: string; value: string; tone?: string; note?: string }) {
	return (
		<div className="rounded-xl bg-surface-2/70 px-2 py-2.5">
			<div className="text-[11px] text-muted">{label}</div>
			<div className={cx('num mt-0.5 text-[18px] font-semibold', tone)}>{value}</div>
			{note && <div className="text-[10.5px] font-medium text-warn">{note}</div>}
		</div>
	);
}

function Tile({ label, value, className }: { label: string; value: number; className: string }) {
	return (
		<div className={cx('rounded-xl px-2 py-2.5 text-center', className)}>
			<div className="num text-[20px] leading-none font-semibold">{value}</div>
			<div className="mt-1 text-[10.5px] font-medium opacity-80">{label}</div>
		</div>
	);
}

function PunchButton({ kind, disabled, hint, onClick }: { kind: 'IN' | 'OUT'; disabled: boolean; hint: string; onClick: () => void }) {
	const isIn = kind === 'IN';
	const Icon = isIn ? LogIn : LogOut;
	return (
		<button
			disabled={disabled}
			onClick={onClick}
			className={cx(
				'relative flex h-40 flex-col items-center justify-center gap-2 overflow-hidden rounded-[26px] transition active:scale-[0.98] sm:h-44',
				isIn
					? 'bg-gradient-to-br from-[#1f9a64] to-[#13744a] text-white shadow-lg shadow-in/30 disabled:from-in-soft disabled:to-in-soft disabled:text-in disabled:shadow-none'
					: 'bg-gradient-to-br from-[#e0503f] to-[#b8352a] text-white shadow-lg shadow-out/30 disabled:from-out-soft disabled:to-out-soft disabled:text-out disabled:shadow-none',
				'disabled:opacity-70',
			)}
		>
			<span className="grid size-12 place-items-center rounded-2xl bg-white/15"><Icon className="size-6" strokeWidth={2} /></span>
			<span className="text-[26px] leading-none font-bold tracking-[0.08em]">{kind}</span>
			<span className="text-[11px] opacity-85">{hint}</span>
		</button>
	);
}

function Waiting({ title, text }: { title: string; text: string }) {
	return (
		<div className="py-6 text-center">
			<div className="relative mx-auto grid size-20 place-items-center">
				<span className="pulse-ring absolute inset-0 rounded-full bg-gold/30" />
				<MapPin className="relative size-8 text-gold" />
			</div>
			<h2 className="mt-6 text-[20px] font-semibold">{title}</h2>
			<p className="mt-1 text-[14px] text-muted">{text}</p>
		</div>
	);
}
