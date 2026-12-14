'use client';

import { Camera, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui';

/**
 * Front-camera selfie for a punch. The image is downscaled and JPEG-compressed on the phone
 * (about 30-80 KB) and handed back as a data URL; nothing is uploaded until the punch is sent.
 */
export function SelfieCapture({ title, onDone, onCancel }: { title: string; onDone: (photo: string) => void; onCancel: () => void }) {
	const video = useRef<HTMLVideoElement>(null);
	const [error, setError] = useState<string | null>(null);
	const [ready, setReady] = useState(false);
	const [shot, setShot] = useState<string | null>(null);

	useEffect(() => {
		let stream: MediaStream | null = null;
		(async () => {
			try {
				if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
				stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 960 } }, audio: false });
				if (video.current) {
					video.current.srcObject = stream;
					await video.current.play();
					setReady(true);
				}
			} catch (e) {
				const name = (e as { name?: string }).name;
				setError(
					name === 'NotAllowedError'
						? 'Camera permission is off. Allow camera access for this site in your browser settings, then try again.'
						: name === 'NotFoundError' || (e as Error).message === 'unsupported'
							? 'No camera found on this device. Use your phone to mark attendance.'
							: 'The camera could not start. Close other apps using the camera and try again.',
				);
			}
		})();
		return () => stream?.getTracks().forEach((t) => t.stop());
	}, []);

	function capture() {
		const v = video.current;
		if (!v || !v.videoWidth) return;
		const w = Math.min(480, v.videoWidth);
		const h = Math.round((v.videoHeight / v.videoWidth) * w);
		const c = document.createElement('canvas');
		c.width = w;
		c.height = h;
		const ctx = c.getContext('2d')!;
		// Mirror so the saved photo matches what the employee saw.
		ctx.translate(w, 0);
		ctx.scale(-1, 1);
		ctx.drawImage(v, 0, 0, w, h);
		setShot(c.toDataURL('image/jpeg', 0.72));
	}

	return (
		<div className="space-y-3">
			<div className="text-center">
				<div className="text-[16px] font-semibold">{title}</div>
				<div className="text-[12.5px] text-muted">Take a clear photo of your face</div>
			</div>
			{error ? (
				<div className="rounded-xl bg-out-soft px-4 py-3 text-[13px] text-out">{error}</div>
			) : (
				<div className="relative mx-auto aspect-[3/4] h-[min(46dvh,340px)] overflow-hidden rounded-2xl bg-black">
					<video ref={video} playsInline muted className={`h-full w-full -scale-x-100 object-cover ${shot ? 'hidden' : ''}`} />
					{shot && <img src={shot} alt="Your photo" className="h-full w-full object-cover" />}
					{!ready && !shot && <div className="absolute inset-0 grid place-items-center text-[13px] text-white/70">Starting camera…</div>}
				</div>
			)}
			<div className="flex gap-2 pt-1">
				<Button variant="secondary" className="flex-1" onClick={shot ? () => setShot(null) : onCancel}>
					{shot ? (
						<>
							<RotateCcw className="size-4" /> Retake
						</>
					) : (
						'Cancel'
					)}
				</Button>
				{!error && (
					<Button className="flex-1" disabled={!ready && !shot} onClick={shot ? () => onDone(shot) : capture}>
						{shot ? 'Use photo' : (
							<>
								<Camera className="size-4" /> Take photo
							</>
						)}
					</Button>
				)}
			</div>
		</div>
	);
}
