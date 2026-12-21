'use client';

import { ArrowRight, Bell, CalendarDays, CheckCircle2, ChevronRight, Clock, LayoutGrid, LogIn, LogOut, MapPin, ScanFace, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { FaceCapture } from '@/components/face-capture';
import { SelfieCapture } from '@/components/selfie-capture';
import { CountUp } from '@/components/motion';
import { usePortal } from '@/components/portal-context';
import { Button, cx, Loading, useApiData } from '@/components/ui';
import { api, errorText, ApiError } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtTime, hm, clock12 } from '@/lib/format';
import { requestTypes } from './_components/nav';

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
interface Monthly {
	month: string;
	days: { date: string; status: string; isLate: boolean; workedMinutes: number }[];
	summary: { present: number; incomplete: number; absent: number; leave: number; holidays: number; weeklyOff: number; late: number; workedMinutes: number };
}
interface Balance { id: string; name: string; code: string; paid: boolean; quota: number; used: number; pending: number; available: number }
interface Holiday { id: string; name: string; date: string; optional: boolean }
interface Note { id: string; title: string; body: string; readAt: string | null; createdAt: string }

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
/**
 * Best GPS reading within a few seconds. Phones often report a rough first fix (Wi-Fi/cell)
 * and sharpen it as satellites lock, so watch briefly and keep the most precise reading:
 * stop early once it is under 30 m, give up after 8 s with the best one seen.
 */
function locate(): Promise<GeolocationPosition> {
	return new Promise((resolve, reject) => {
		if (!navigator.geolocation) return reject(new Error('Location is not available on this device.'));
		let best: GeolocationPosition | null = null;
		let done = false;
		const finish = (p: GeolocationPosition | null, err?: Error) => {
			if (done) return;
			done = true;
			navigator.geolocation.clearWatch(id);
			clearTimeout(timer);
			if (p) resolve(p);
			else reject(err ?? new Error('Could not get a GPS fix in time. Move near a window or outdoors and try again.'));
		};
		const id = navigator.geolocation.watchPosition(
			(p) => {
				if (!best || p.coords.accuracy < best.coords.accuracy) best = p;
				if (p.coords.accuracy <= 30) finish(p);
			},
			(e) => {
				if (best) return finish(best);
				finish(null, new Error(e.code === e.PERMISSION_DENIED ? 'Location permission is off. Allow location access for this site in your browser settings, then try again.' : e.code === e.TIMEOUT ? 'Could not get a GPS fix in time. Move near a window or outdoors and try again.' : 'Your location is unavailable. Turn on GPS and try again.'));
			},
			{ enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
		);
		// After 8 s use the best reading so far; if none has come yet, wait up to 20 s in total.
		let timer = setTimeout(function check() {
			if (best) finish(best);
			else timer = setTimeout(() => finish(best), 12000);
		}, 8000);
	});
}

type LocStatus = 'checking' | 'on' | 'off' | 'denied' | 'unsupported';

/** Live state of the phone's location: IN/OUT stay disabled until a GPS fix is possible. */
function useLocationStatus() {
	const [status, setStatus] = useState<LocStatus>('checking');
	const probe = () => {
		if (!navigator.geolocation) return setStatus('unsupported');
		setStatus('checking');
		navigator.geolocation.getCurrentPosition(
			() => setStatus('on'),
			(e) => setStatus(e.code === e.PERMISSION_DENIED ? 'denied' : 'off'),
			{ enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
		);
	};
	useEffect(() => {
		if (!navigator.geolocation) return setStatus('unsupported');
		let perm: PermissionStatus | null = null;
		const onChange = () => (perm?.state === 'denied' ? setStatus('denied') : probe());
		navigator.permissions
			?.query({ name: 'geolocation' })
			.then((p) => {
				perm = p;
				p.addEventListener('change', onChange);
				if (p.state === 'denied') setStatus('denied');
				else if (p.state === 'granted') probe();
				else setStatus('off');
			})
			.catch(() => probe()) ?? probe();
		const onVisible = () => document.visibilityState === 'visible' && perm?.state !== 'denied' && probe();
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			perm?.removeEventListener('change', onChange);
			document.removeEventListener('visibilitychange', onVisible);
		};
	}, []);
	return { status, probe };
}

function LocationGate({ status, onEnable }: { status: LocStatus; onEnable: () => void }) {
	if (status === 'on')
		return (
			<div className="flex items-center gap-2 rounded-xl bg-in-soft px-4 py-2.5 text-[13px] font-medium text-in">
				<MapPin className="size-4" /> Location is on
			</div>
		);
	if (status === 'checking')
		return (
			<div className="flex items-center gap-2 rounded-xl bg-surface-2 px-4 py-2.5 text-[13px] text-muted">
				<MapPin className="size-4 animate-pulse" /> Checking your location…
			</div>
		);
	const text =
		status === 'denied'
			? 'Location is blocked for this site. Open your browser settings → Site settings → Location → Allow, then come back.'
			: status === 'unsupported'
				? 'This browser cannot share your location. Open the link in Chrome or Safari.'
				: 'Turn on location (GPS) on your phone to check in or out.';
	return (
		<div className="rounded-xl bg-warn-soft px-4 py-3 text-[13px] text-warn">
			<div className="flex items-start gap-2">
				<MapPin className="mt-0.5 size-4 shrink-0" />
				<span>{text}</span>
			</div>
			{status === 'off' && (
				<Button className="mt-2.5 w-full" onClick={onEnable}>
					Turn on location
				</Button>
			)}
			{status === 'denied' && (
				<Button variant="secondary" className="mt-2.5 w-full" onClick={onEnable}>
					I have allowed it, check again
				</Button>
			)}
		</div>
	);
}

const optional = <T,>(p: Promise<T>) => p.catch(() => null);
const QUICK_TONE = ['bg-in-soft text-in', 'bg-info-soft text-info', 'bg-warn-soft text-warn', 'bg-accent-soft text-accent'];

type Flow = { type: 'IN' | 'OUT'; stage: 'locating' | 'face' | 'photo' | 'sending' | 'result'; result?: PunchResult; error?: string; pos?: GeolocationPosition; faceTicket?: string };

export default function PortalHome() {
	const { me, base, reload } = usePortal();
	const mods = me.modules;
	const today = useApiData(() => api<Today>('/portal/attendance/today'), []);
	const loc = useLocationStatus();
	const monthly = useApiData(() => (mods.monthlyAttendance.enabled ? optional(api<Monthly>('/portal/attendance/monthly')) : Promise.resolve(null)), []);
	const balances = useApiData(() => (mods.leave.enabled ? optional(api<Balance[]>('/portal/leave/balances')) : Promise.resolve(null)), []);
	const holidays = useApiData(() => (mods.holidayCalendar.enabled ? optional(api<Holiday[]>('/portal/holidays')) : Promise.resolve(null)), []);
	const notes = useApiData(() => (mods.notifications.enabled ? optional(api<Note[]>('/portal/notifications')) : Promise.resolve(null)), []);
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

	async function send(type: 'IN' | 'OUT', pos: GeolocationPosition, faceTicket?: string, photo?: string) {
		setFlow({ type, stage: 'sending' });
		try {
			const result = await api<PunchResult>('/portal/attendance/punch', {
				body: { type, latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy, positionTimestamp: pos.timestamp, deviceId: deviceId(), nonce: uuid(), faceTicket: faceTicket ?? null, photo: photo ?? null },
			});
			setFlow({ type, stage: 'result', result });
			today.reload();
			monthly.reload();
		} catch (x) {
			if (x instanceof ApiError && x.status === 401) {
				// Signed-in session ended: go back to sign-in instead of showing it as a failed punch.
				sessionStorage.setItem('hrm-session-expired', '1');
				setFlow(null);
				return reload();
			}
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
			if (!e.faceEnrolled) return setFlow({ type, stage: 'result', error: 'Face verification is required by your company. Enrol your face under My profile first, or raise a missed punch request.' });
			return setFlow({ type, stage: 'face', pos });
		}
		if (me.selfieRequired) return setFlow({ type, stage: 'photo', pos });
		await send(type, pos);
	}

	const t = today.data;
	// Live worked time while checked in; the server total once checked out.
	const worked = t ? (t.firstIn && !t.lastOut ? Math.max(t.workedMinutes, Math.floor((now.getTime() - new Date(t.firstIn).getTime()) / 60000)) : t.workedMinutes) : 0;
	const shiftMinutes = e.shift
		? (() => {
				const [sh, sm] = e.shift.startTime.split(':').map(Number);
				const [eh, em] = e.shift.endTime.split(':').map(Number);
				const m = eh! * 60 + em! - (sh! * 60 + sm!);
				return m > 0 ? m : m + 1440;
			})()
		: 540;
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
	const upcoming = (holidays.data ?? []).filter((h) => h.date >= (t?.today ?? '')).slice(0, 3);
	const quick = requestTypes(me, base);
	const feed = (notes.data ?? []).slice(0, 4);

	return (
		<div className="rise space-y-6">
			{/* Greeting */}
			<div className="rise flex flex-wrap items-end justify-between gap-2">
				<div>
					<p className="text-[13px] text-muted">{fmtDate(now, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, tz)}</p>
					<h1 className="mt-0.5 text-[24px] leading-tight font-semibold tracking-[-0.02em] lg:text-[28px]">
						{greeting}, {e.name.split(' ')[0]}
					</h1>
				</div>
				{e.officeLocation && (
					<span className="flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[12px] text-muted">
						<MapPin className="size-3.5" /> {e.officeLocation.name}
						{faceNeeded && <><span className="text-line-strong">·</span><ScanFace className="size-3.5" /> Face check</>}
					</span>
				)}
			</div>

			<div className="grid gap-6 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:items-start">
				{/* ---------- Main column ---------- */}
				<div className="stagger space-y-6">
					{/* Attendance widget: clock, today's figures, IN / OUT / VIEW */}
					<section className="overflow-hidden rounded-[26px] border border-line bg-surface shadow-soft">
						<div className="relative overflow-hidden bg-gradient-to-br from-[#123527] via-[#1b4a36] to-[#2a6a4c] p-5 text-white sm:p-6">
							<div className="drift pointer-events-none absolute -top-16 -right-12 size-52 rounded-full bg-[#7fe0b0]/15 blur-2xl" />
							<div className="drift pointer-events-none absolute -bottom-24 left-1/3 size-52 rounded-full bg-[#d4a95a]/20 blur-2xl" style={{ animationDelay: '-4.5s' }} />
							<div className="relative flex flex-wrap items-start justify-between gap-3">
								<div>
									<div className="text-[11px] font-semibold tracking-[0.12em] text-white/60 uppercase">Today’s attendance</div>
									<div className="num mt-2 text-[44px] leading-none font-medium tracking-[-0.03em]">{fmtTime(now, tz)}</div>
									{e.shift && (
										<div className="mt-2 flex items-center gap-1.5 text-[12.5px] text-white/70">
											<Clock className="size-3.5" /> {e.shift.name} · <span className="num">{clock12(e.shift.startTime)} – {clock12(e.shift.endTime)}</span>
										</div>
									)}
								</div>
								{status && <span className={cx('rounded-full px-3 py-1 text-[11.5px] font-medium whitespace-nowrap', status.tone)}>{status.label}</span>}
							</div>
							{t ? (
								<>
									<div className="relative mt-5 grid grid-cols-3 gap-2">
										<HeroStat label="Check in" value={fmtTime(t.firstIn, t.timezone)} note={t.isLate ? 'Late' : undefined} />
										<HeroStat label="Check out" value={fmtTime(t.lastOut, t.timezone)} />
										<HeroStat label="Worked" value={worked ? hm(worked) : '—'} />
									</div>
									<div className="relative mt-4">
										<div className="flex justify-between text-[11.5px] text-white/65">
											<span>Shift progress</span>
											<span className="num">{progress}% of {hm(shiftMinutes)}</span>
										</div>
										<div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/15">
											<div className="grow-x h-full rounded-full bg-gradient-to-r from-[#7fe0b0] to-[#d4a95a] transition-[width] duration-700" style={{ width: `${progress}%` }} />
										</div>
									</div>
								</>
							) : (
								<div className="relative mt-5 text-[13px] text-white/70">Loading today…</div>
							)}
						</div>

						<div className="space-y-3 p-4 sm:p-5">
							{!e.officeLocation && <div className="rounded-xl bg-warn-soft px-4 py-3 text-[13px] text-warn">No office location is assigned to you yet. Ask your admin before marking attendance.</div>}
							{(t?.canPunchIn || t?.canPunchOut) && <LocationGate status={loc.status} onEnable={loc.probe} />}
							<div className="grid grid-cols-2 gap-3">
								<PunchButton kind="IN" disabled={!t?.canPunchIn || !!flow || loc.status !== 'on'} hint={t && !t.canPunchIn ? (t.lastOut ? 'Done for today' : 'Checked in') : 'Tap to check in'} onClick={() => start('IN')} />
								<PunchButton kind="OUT" disabled={!t?.canPunchOut || !!flow || loc.status !== 'on'} hint={t && !t.canPunchOut ? (t.lastOut ? 'Checked out' : 'Check in first') : 'Tap to check out'} onClick={() => start('OUT')} />
							</div>
							<Link href={`${base}/view`} className="flex h-16 items-center gap-4 rounded-[20px] bg-accent px-5 text-accent-ink shadow-lg shadow-accent/15 transition hover:brightness-110 active:scale-[0.99]">
								<span className="grid size-10 place-items-center rounded-xl bg-white/10"><LayoutGrid className="size-5" strokeWidth={1.8} /></span>
								<span className="flex-1">
									<span className="block text-[18px] leading-none font-semibold tracking-[0.06em]">VIEW</span>
									<span className="mt-1 block text-[11.5px] opacity-70">Leave, requests, history and more</span>
								</span>
								<ChevronRight className="size-5 opacity-70" />
							</Link>
						</div>
					</section>

					{quick.length > 0 && (
						<section>
							<SectionTitle title="Quick actions" />
							<div className={cx('grid gap-3', quick.length === 4 ? 'grid-cols-2' : 'grid-cols-3')}>
								{quick.map((q, i) => (
									<Link key={q.href} href={`${q.href}?new=1`} className="card lift flex flex-col items-center gap-2.5 px-2 py-4 text-center active:scale-[0.98] sm:flex-row sm:px-4 sm:text-left">
										<span className={cx('grid size-11 shrink-0 place-items-center rounded-xl', QUICK_TONE[i % QUICK_TONE.length])}><q.icon className="size-5" strokeWidth={1.9} /></span>
										<span className="min-w-0">
											<span className="block text-[13px] leading-tight font-semibold sm:text-[14px]">{q.label}</span>
											<span className="mt-0.5 hidden truncate text-[11.5px] text-muted sm:block">{q.desc}</span>
										</span>
									</Link>
								))}
							</div>
						</section>
					)}

					{mods.notifications.enabled && (
						<section>
							<SectionTitle title="Updates" href={`${base}/notifications`} />
							<div className="card divide-y divide-line">
								{!notes.data ? (
									<div className="p-4"><Loading /></div>
								) : feed.length === 0 ? (
									<div className="flex items-center gap-3 p-4 text-[13px] text-muted"><Bell className="size-4" /> You’re all caught up. Decisions on your requests will show here.</div>
								) : (
									feed.map((n) => (
										<div key={n.id} className="flex gap-3 px-4 py-3.5">
											<span className={cx('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-line-strong' : 'bg-gold')} />
											<div className="min-w-0 flex-1">
												<div className="flex items-baseline justify-between gap-3">
													<span className="truncate text-[14px] font-medium">{n.title}</span>
													<span className="shrink-0 text-[11.5px] text-muted">{fmtDateTime(n.createdAt)}</span>
												</div>
												<p className="mt-0.5 line-clamp-2 text-[13px] text-ink-2">{n.body}</p>
											</div>
										</div>
									))
								)}
							</div>
						</section>
					)}
				</div>

				{/* ---------- Side column ---------- */}
				<div className="stagger space-y-6">
					{m && (
						<section className="card p-5">
							<div className="flex items-center gap-4">
								<Ring value={rate ?? 0} />
								<div className="min-w-0 flex-1">
									<div className="text-[11px] font-semibold tracking-[0.1em] text-muted uppercase">This month</div>
									<div className="mt-0.5 text-[16px] font-semibold">{fmtDate(`${m.month}-01`, { month: 'long', year: 'numeric' })}</div>
									<div className="num text-[12.5px] text-muted">{hm(m.summary.workedMinutes)} worked</div>
								</div>
							</div>
							<div className="mt-4 grid grid-cols-4 gap-2">
								<Tile label="Present" value={m.summary.present + m.summary.incomplete} className="bg-in-soft text-in" />
								<Tile label="Absent" value={m.summary.absent} className="bg-out-soft text-out" />
								<Tile label="Late" value={m.summary.late} className="bg-warn-soft text-warn" />
								<Tile label="Leave" value={m.summary.leave} className="bg-info-soft text-info" />
							</div>
							<Link href={`${base}/attendance`} className="mt-4 flex items-center justify-center gap-1.5 rounded-xl border border-line py-2 text-[13px] font-medium text-accent transition hover:bg-surface-2">
								Open calendar <ArrowRight className="size-3.5" />
							</Link>
						</section>
					)}

					{paidLeave.length > 0 && (
						<section className="card p-5">
							<SectionTitle title="Leave balance" href={`${base}/requests/leave?new=1`} action="Apply" inCard />
							<div className="space-y-3.5">
								{paidLeave.map((b) => (
									<div key={b.id}>
										<div className="flex items-baseline justify-between text-[13px]">
											<span className="truncate text-ink-2">{b.name}</span>
											<span className="num">
												<span className="text-[15px] font-semibold">{b.available}</span>
												<span className="text-muted"> / {b.quota}</span>
											</span>
										</div>
										<div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
											<div className="grow-x h-full rounded-full bg-gradient-to-r from-accent to-in" style={{ width: `${b.quota ? Math.round((b.available / b.quota) * 100) : 0}%` }} />
										</div>
										{b.pending > 0 && <div className="mt-1 text-[11px] text-warn">{b.pending} day{b.pending === 1 ? '' : 's'} pending approval</div>}
									</div>
								))}
							</div>
						</section>
					)}

					{mods.holidayCalendar.enabled && holidays.data && t && (
						<section className="card p-5">
							<SectionTitle title="Upcoming holidays" href={`${base}/holidays`} inCard />
							{upcoming.length === 0 ? (
								<p className="flex items-center gap-2 text-[13px] text-muted"><CalendarDays className="size-4" /> No more holidays this year</p>
							) : (
								<div className="space-y-2.5">
									{upcoming.map((h) => {
										const days = Math.round((Date.parse(h.date) - Date.parse(t.today)) / 86_400_000);
										return (
											<div key={h.id} className="flex items-center gap-3">
												<div className="w-11 shrink-0 rounded-xl bg-gold/12 py-1.5 text-center text-gold">
													<div className="num text-[16px] leading-none font-semibold">{h.date.slice(8)}</div>
													<div className="text-[10px] uppercase">{fmtDate(h.date, { month: 'short' })}</div>
												</div>
												<div className="min-w-0 flex-1">
													<div className="truncate text-[13.5px] font-medium">{h.name}</div>
													<div className="text-[11.5px] text-muted">{fmtDate(h.date, { weekday: 'long' })}</div>
												</div>
												<span className="num shrink-0 text-[11.5px] text-muted">{days === 0 ? 'Today' : `${days} d`}</span>
											</div>
										);
									})}
								</div>
							)}
						</section>
					)}
				</div>
			</div>

			{flow && (
				<div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center">
					<div className="rise max-h-[100dvh] w-full max-w-lg overflow-y-auto rounded-t-[28px] bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:rounded-[28px] sm:p-6">
						{flow.stage === 'locating' && <Waiting title={`Marking ${flow.type}`} text="Getting your precise location…" />}
						{flow.stage === 'sending' && <Waiting title={`Marking ${flow.type}`} text="Verifying…" />}
						{flow.stage === 'face' && flow.pos && <FaceCapture mode="verify" onCancel={() => setFlow(null)} onDone={(ticket) => (me.selfieRequired ? setFlow({ type: flow.type, stage: 'photo', pos: flow.pos, faceTicket: ticket }) : send(flow.type, flow.pos!, ticket))} />}
						{flow.stage === 'photo' && flow.pos && <SelfieCapture title={`Marking ${flow.type}`} onCancel={() => setFlow(null)} onDone={(photo) => send(flow.type, flow.pos!, flow.faceTicket, photo)} />}
						{flow.stage === 'result' && (
							<div className="text-center">
								{flow.result?.accepted ? (
									<>
										<div className="pop relative mx-auto grid size-20 place-items-center"><span className="pulse-ring absolute inset-0 rounded-full" /><CheckCircle2 className="relative size-16 text-in" strokeWidth={1.6} /></div>
										<h2 className="mt-4 text-[22px] font-semibold">{flow.type === 'IN' ? 'Checked in' : 'Checked out'}</h2>
										<p className="num mt-1 text-[32px] font-medium tracking-[-0.02em]">{fmtTime(flow.result.serverTime ?? new Date().toISOString(), tz)}</p>
										{flow.type === 'OUT' && flow.result.workedMinutes != null && <p className="mt-1 text-[14px] text-muted">Worked {hm(flow.result.workedMinutes)} today</p>}
									</>
								) : (
									<>
										<XCircle className="pop mx-auto size-16 text-out" strokeWidth={1.6} />
										<h2 className="mt-4 text-[20px] font-semibold">Attendance not marked</h2>
										<p className="mx-auto mt-2 max-w-sm text-[15px] leading-relaxed text-ink-2">{flow.error ?? flow.result?.reason}</p>
										{flow.result?.distanceMeters != null && <p className="num mt-2 text-[12.5px] text-muted">You are about {Math.round(flow.result.distanceMeters)} m from {e.officeLocation?.name ?? 'the office'}.</p>}
									</>
								)}
								<div className={cx('mt-7 grid gap-2', !flow.result?.accepted && 'grid-cols-2')}>
									{!flow.result?.accepted && <Button variant="secondary" className="h-12" onClick={() => start(flow.type)}>Try again</Button>}
									<Button className="h-12" onClick={() => setFlow(null)}>Done</Button>
								</div>
								{!flow.result?.accepted && mods.missedPunch.enabled && (
									<Link href={`${base}/requests/missed-punch?new=1`} className="mt-4 block text-[13px] text-muted underline underline-offset-4">Raise a missed punch request</Link>
								)}
							</div>
						)}
					</div>
				</div>
			)}
		</div>
	);
}

function SectionTitle({ title, href, action = 'View all', inCard }: { title: string; href?: string; action?: string; inCard?: boolean }) {
	return (
		<div className={cx('flex items-center justify-between', inCard ? 'mb-4' : 'mb-3 px-0.5')}>
			<h2 className="text-[15px] font-semibold">{title}</h2>
			{href && <Link href={href} className="flex items-center gap-0.5 text-[12.5px] font-medium text-accent hover:underline">{action} <ChevronRight className="size-3.5" /></Link>}
		</div>
	);
}

function HeroStat({ label, value, note }: { label: string; value: string; note?: string }) {
	return (
		<div className="rounded-2xl bg-white/10 px-3 py-2.5 ring-1 ring-white/10 backdrop-blur-sm transition hover:bg-white/15">
			<div className="text-[11px] text-white/60">{label}</div>
			<div className="num mt-0.5 text-[17px] leading-tight font-semibold whitespace-nowrap">{value}</div>
			{note && <span className="mt-1 inline-block rounded-full bg-gold/90 px-1.5 text-[10px] font-medium">{note}</span>}
		</div>
	);
}

function Ring({ value }: { value: number }) {
	const r = 26;
	const c = 2 * Math.PI * r;
	return (
		<div className="relative grid size-[68px] shrink-0 place-items-center">
			<svg viewBox="0 0 64 64" className="absolute inset-0 -rotate-90">
				<circle cx="32" cy="32" r={r} fill="none" strokeWidth="6" className="stroke-surface-2" />
				<circle cx="32" cy="32" r={r} fill="none" strokeWidth="6" strokeLinecap="round" className="stroke-in" strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} style={{ transition: 'stroke-dashoffset 1.1s cubic-bezier(.2,.7,.2,1)' }} />
			</svg>
			<span className="num text-[15px] font-semibold"><CountUp value={value} />%</span>
		</div>
	);
}

function Tile({ label, value, className }: { label: string; value: number; className: string }) {
	return (
		<div className={cx('rounded-xl px-1 py-2.5 text-center transition hover:scale-[1.04]', className)}>
			<div className="num text-[19px] leading-none font-semibold"><CountUp value={value} /></div>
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
				'group relative flex h-32 flex-col items-center justify-center gap-2 overflow-hidden rounded-[20px] px-3 transition enabled:hover:-translate-y-0.5 active:scale-[0.97] sm:flex-row sm:gap-3',
				!disabled && isIn && 'pulse-ring',
				isIn
					? 'bg-gradient-to-br from-[#1f9a64] to-[#13744a] text-white shadow-lg shadow-in/30 disabled:from-in-soft disabled:to-in-soft disabled:text-in disabled:shadow-none'
					: 'bg-gradient-to-br from-[#e0503f] to-[#b8352a] text-white shadow-lg shadow-out/30 disabled:from-out-soft disabled:to-out-soft disabled:text-out disabled:shadow-none',
				'disabled:opacity-75',
			)}
		>
			{!disabled && <span className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/3 skew-x-[-20deg] bg-white/20 blur-md transition-all duration-700 group-hover:left-[130%]" />}
			<span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-white/15 transition group-enabled:group-hover:scale-110"><Icon className="size-6" strokeWidth={2} /></span>
			<span className="text-center sm:text-left">
				<span className="block text-[26px] leading-none font-bold tracking-[0.08em]">{kind}</span>
				<span className="mt-1 block text-[11px] whitespace-nowrap opacity-85">{hint}</span>
			</span>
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
