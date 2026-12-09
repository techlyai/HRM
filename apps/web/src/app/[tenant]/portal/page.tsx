'use client';

import { CheckCircle2, Clock, LayoutGrid, LogIn, LogOut, MapPin, ScanFace, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { FaceCapture } from '@/components/face-capture';
import { usePortal } from '@/components/portal-context';
import { Button, cx, Loading, useApiData } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { fmtDate, fmtTime, hm } from '@/lib/format';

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

type Flow = { type: 'IN' | 'OUT'; stage: 'locating' | 'face' | 'sending' | 'result'; result?: PunchResult; error?: string; pos?: GeolocationPosition };

export default function PortalHome() {
	const { me, base } = usePortal();
	const today = useApiData(() => api<Today>('/portal/attendance/today'), []);
	const [flow, setFlow] = useState<Flow | null>(null);
	const e = me.employee;
	const faceNeeded = me.face.enabled && me.face.requiredForPunch;
	const greeting = (() => {
		const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: me.tenant.timezone }).format(new Date()));
		return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
	})();

	async function send(type: 'IN' | 'OUT', pos: GeolocationPosition, faceTicket?: string) {
		setFlow({ type, stage: 'sending' });
		try {
			const result = await api<PunchResult>('/portal/attendance/punch', {
				body: { type, latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy, positionTimestamp: pos.timestamp, deviceId: deviceId(), nonce: uuid(), faceTicket: faceTicket ?? null },
			});
			setFlow({ type, stage: 'result', result });
			today.reload();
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
	return (
		<div className="rise">
			<div className="mb-6">
				<div className="text-[13px] text-muted">{greeting}</div>
				<h1 className="text-[26px] leading-tight font-semibold tracking-[-0.02em]">{e.name}</h1>
				<div className="mt-1 flex flex-wrap gap-x-3 text-[12.5px] text-muted">
					<span className="num">{e.employeeCode}</span>
					{e.designation && <span>{e.designation}</span>}
					{e.department && <span>{e.department}</span>}
				</div>
			</div>

			<div className="card mb-5 overflow-hidden">
				<div className="flex items-center justify-between border-b border-line px-5 py-3 text-[12.5px] text-muted">
					<span>{t ? fmtDate(t.today, { weekday: 'long', day: 'numeric', month: 'long' }) : 'Today'}</span>
					{e.shift && <span className="flex items-center gap-1.5"><Clock className="size-3.5" /><span className="num">{e.shift.startTime}–{e.shift.endTime}</span></span>}
				</div>
				{!t ? (
					<Loading />
				) : (
					<div className="grid grid-cols-3 divide-x divide-line">
						<div className="px-4 py-4">
							<div className="text-[11.5px] text-muted">Checked in</div>
							<div className="num mt-1 text-[20px] font-medium">{fmtTime(t.firstIn, t.timezone)}</div>
							{t.isLate && <div className="text-[11px] font-medium text-warn">Late</div>}
						</div>
						<div className="px-4 py-4">
							<div className="text-[11.5px] text-muted">Checked out</div>
							<div className="num mt-1 text-[20px] font-medium">{fmtTime(t.lastOut, t.timezone)}</div>
						</div>
						<div className="px-4 py-4">
							<div className="text-[11.5px] text-muted">Worked</div>
							<div className="num mt-1 text-[20px] font-medium">{t.workedMinutes ? hm(t.workedMinutes) : '—'}</div>
						</div>
					</div>
				)}
			</div>

			{!e.officeLocation && <div className="mb-4 rounded-xl bg-warn-soft px-4 py-3 text-[13px] text-warn">No office location is assigned to you yet. Ask your admin before marking attendance.</div>}

			<div className="grid grid-cols-2 gap-3">
				<button
					disabled={!t?.canPunchIn || !!flow}
					onClick={() => start('IN')}
					className="group relative flex aspect-square flex-col items-center justify-center gap-3 rounded-[28px] bg-in text-white shadow-lg shadow-in/25 transition active:scale-[0.98] disabled:bg-surface-2 disabled:text-muted disabled:shadow-none"
				>
					<LogIn className="size-9" strokeWidth={1.8} />
					<span className="text-[26px] font-semibold tracking-[0.06em]">IN</span>
					{t && !t.canPunchIn && <span className="absolute bottom-4 text-[11px] opacity-80">{t.firstIn ? 'Done for today' : 'Checked in'}</span>}
				</button>
				<button
					disabled={!t?.canPunchOut || !!flow}
					onClick={() => start('OUT')}
					className="group relative flex aspect-square flex-col items-center justify-center gap-3 rounded-[28px] bg-out text-white shadow-lg shadow-out/25 transition active:scale-[0.98] disabled:bg-surface-2 disabled:text-muted disabled:shadow-none"
				>
					<LogOut className="size-9" strokeWidth={1.8} />
					<span className="text-[26px] font-semibold tracking-[0.06em]">OUT</span>
					{t && !t.canPunchOut && <span className="absolute bottom-4 text-[11px] opacity-80">{t.lastOut ? 'Checked out' : 'Check in first'}</span>}
				</button>
				<Link href={`${base}/view`} className="col-span-2 flex h-20 items-center justify-center gap-3 rounded-[22px] bg-accent text-accent-ink shadow-lg shadow-accent/20 transition active:scale-[0.99]">
					<LayoutGrid className="size-6" strokeWidth={1.8} />
					<span className="text-[22px] font-semibold tracking-[0.06em]">VIEW</span>
				</Link>
			</div>

			{e.officeLocation && (
				<div className="mt-5 flex items-center gap-2 text-[12.5px] text-muted">
					<MapPin className="size-3.5" /> {e.officeLocation.name} · within {e.officeLocation.radiusMeters} m
					{faceNeeded && <span className="ml-auto flex items-center gap-1"><ScanFace className="size-3.5" /> Face check on</span>}
				</div>
			)}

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
										<p className="num mt-1 text-[32px] font-medium tracking-[-0.02em]">{fmtTime(flow.result.serverTime ?? new Date().toISOString(), me.tenant.timezone)}</p>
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
