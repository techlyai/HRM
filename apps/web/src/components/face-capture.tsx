'use client';

import { Camera, CheckCircle2, Loader2, ScanFace } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, errorText } from '@/lib/api';
import { Button, cx } from './ui';

type Step = 'TURN_LEFT' | 'TURN_RIGHT' | 'BLINK';
interface Frame {
	step: Step;
	descriptor: number[];
	yaw: number;
	ear: number;
	capturedAt: number;
}
const PROMPT: Record<Step, string> = { TURN_LEFT: 'Slowly turn your head to your left', TURN_RIGHT: 'Slowly turn your head to your right', BLINK: 'Close your eyes for a moment' };

type FaceApi = typeof import('@vladmandic/face-api');
let loading: Promise<FaceApi> | null = null;
function loadFaceApi() {
	loading ??= (async () => {
		const faceapi = await import('@vladmandic/face-api');
		await (faceapi.tf as unknown as { ready: () => Promise<void> }).ready();
		await Promise.all([
			faceapi.nets.tinyFaceDetector.loadFromUri('/models'),
			faceapi.nets.faceLandmark68Net.loadFromUri('/models'),
			faceapi.nets.faceRecognitionNet.loadFromUri('/models'),
		]);
		return faceapi;
	})();
	return loading;
}

type Pt = { x: number; y: number };
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
function eyeAR(p: Pt[]) {
	return (dist(p[1], p[5]) + dist(p[2], p[4])) / (2 * dist(p[0], p[3]));
}
/** Pose metrics from 68-point landmarks. Yaw < 0 means the person turned to their own left. */
function metrics(points: Pt[]) {
	const l = points[36];
	const r = points[45];
	const nose = points[30];
	const mid = (l.x + r.x) / 2;
	const eyeDist = dist(l, r) || 1;
	// In the raw (unmirrored) camera image, turning to one's own left moves the nose towards image-right.
	const yaw = Math.max(-1, Math.min(1, (-(nose.x - mid) / eyeDist) * 1.6));
	const ear = (eyeAR(points.slice(36, 42)) + eyeAR(points.slice(42, 48))) / 2;
	return { yaw, ear };
}
function satisfied(step: Step, m: { yaw: number; ear: number }) {
	if (step === 'TURN_LEFT') return m.yaw <= -0.18;
	if (step === 'TURN_RIGHT') return m.yaw >= 0.18;
	return m.ear < 0.19;
}

/**
 * Runs the server-issued liveness challenge in the browser and submits only face descriptors (never images).
 * mode=enroll stores a template; mode=verify returns a single-use ticket for the next punch.
 */
export function FaceCapture({ mode, onDone, onCancel }: { mode: 'enroll' | 'verify'; onDone: (ticket?: string) => void; onCancel: () => void }) {
	const video = useRef<HTMLVideoElement>(null);
	const [phase, setPhase] = useState<'loading' | 'ready' | 'running' | 'submitting' | 'done' | 'error'>('loading');
	const [msg, setMsg] = useState('Preparing camera…');
	const [steps, setSteps] = useState<Step[]>([]);
	const [idx, setIdx] = useState(0);
	const [faceSeen, setFaceSeen] = useState(false);
	const stop = useRef(false);

	useEffect(() => {
		let stream: MediaStream | null = null;
		(async () => {
			try {
				const [s] = await Promise.all([navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }), loadFaceApi()]);
				stream = s;
				if (video.current) {
					video.current.srcObject = s;
					await video.current.play();
				}
				setPhase('ready');
				setMsg('Keep your face inside the circle, in good light.');
			} catch (e) {
				setPhase('error');
				setMsg(e instanceof DOMException && e.name === 'NotAllowedError' ? 'Camera permission was denied. Allow camera access in your browser settings.' : `Could not start the camera: ${errorText(e)}`);
			}
		})();
		return () => {
			stop.current = true;
			stream?.getTracks().forEach((t) => t.stop());
		};
	}, []);

	async function run() {
		const faceapi = await loadFaceApi();
		setPhase('running');
		let challenge: { challengeId: string; steps: Step[] };
		try {
			challenge = await api('/portal/face/challenge', { method: 'POST' });
		} catch (e) {
			setPhase('error');
			return setMsg(errorText(e));
		}
		setSteps(challenge.steps);
		const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 });
		const frames: Frame[] = [];
		const deadline = Date.now() + 55_000;
		for (let i = 0; i < challenge.steps.length; i++) {
			setIdx(i);
			const step = challenge.steps[i];
			setMsg(PROMPT[step]);
			let captured: Frame | null = null;
			while (!captured) {
				if (stop.current) return;
				if (Date.now() > deadline) {
					setPhase('error');
					return setMsg('Time ran out. Please try again.');
				}
				const v = video.current!;
				const det = await faceapi.detectSingleFace(v, opts).withFaceLandmarks().withFaceDescriptor();
				setFaceSeen(!!det);
				if (det) {
					const m = metrics(det.landmarks.positions);
					if (satisfied(step, m)) captured = { step, descriptor: Array.from(det.descriptor), yaw: +m.yaw.toFixed(3), ear: +m.ear.toFixed(3), capturedAt: Date.now() };
				}
				await new Promise((r) => setTimeout(r, 40));
			}
			frames.push(captured);
		}
		setPhase('submitting');
		setMsg('Checking…');
		try {
			if (mode === 'enroll') {
				await api('/portal/face/enroll', { body: { challengeId: challenge.challengeId, frames, consent: true } });
				setPhase('done');
				setMsg('Face enrolled.');
				setTimeout(() => onDone(), 900);
			} else {
				const r = await api<{ success: boolean; reason?: string; ticket?: string }>('/portal/face/verify', { body: { challengeId: challenge.challengeId, frames } });
				if (!r.success) {
					setPhase('error');
					return setMsg(r.reason ?? 'Face verification failed.');
				}
				setPhase('done');
				setMsg('Verified.');
				setTimeout(() => onDone(r.ticket), 500);
			}
		} catch (e) {
			setPhase('error');
			setMsg(errorText(e));
		}
	}

	return (
		<div className="flex flex-col items-center text-center">
			<div className={cx('relative size-64 overflow-hidden rounded-full border-4 bg-black transition-colors', phase === 'done' ? 'border-in' : phase === 'error' ? 'border-out' : faceSeen || phase === 'ready' ? 'border-gold' : 'border-line')}>
				<video ref={video} playsInline muted className="size-full -scale-x-100 object-cover" />
				{phase === 'loading' && <div className="absolute inset-0 grid place-items-center bg-black/60 text-white"><Loader2 className="size-7 animate-spin" /></div>}
				{phase === 'done' && <div className="absolute inset-0 grid place-items-center bg-in/40 text-white"><CheckCircle2 className="size-14" /></div>}
			</div>
			{steps.length > 0 && (
				<div className="mt-5 flex gap-1.5">
					{steps.map((s, i) => <span key={i} className={cx('h-1.5 w-10 rounded-full', i < idx || phase === 'done' || phase === 'submitting' ? 'bg-in' : i === idx ? 'bg-gold' : 'bg-line')} />)}
				</div>
			)}
			<p className={cx('mt-4 min-h-[3em] max-w-xs text-[15px] font-medium', phase === 'error' && 'text-out')}>{msg}</p>
			{phase === 'running' && !faceSeen && <p className="-mt-2 text-[12.5px] text-muted">No face detected — move closer to the camera.</p>}
			<div className="mt-4 flex gap-2">
				<Button variant="secondary" onClick={onCancel}>Cancel</Button>
				{(phase === 'ready' || phase === 'error') && (
					<Button onClick={() => (stop.current = false, run())} disabled={phase === 'error' && !video.current?.srcObject}>
						{mode === 'enroll' ? <ScanFace className="size-4" /> : <Camera className="size-4" />} {phase === 'error' ? 'Try again' : 'Start'}
					</Button>
				)}
			</div>
			<p className="mt-5 max-w-xs text-[11.5px] text-muted">Your camera image stays on this phone. Only a numeric face signature is sent.</p>
		</div>
	);
}
