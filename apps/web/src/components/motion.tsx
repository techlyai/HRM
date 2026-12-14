'use client';

import { useEffect, useState } from 'react';

/** Counts from 0 up to `value` once it is known; instant when the user prefers reduced motion. */
export function CountUp({ value, duration = 900 }: { value: number; duration?: number }) {
	const [n, setN] = useState(0);
	useEffect(() => {
		if (typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches || value <= 0) {
			setN(value);
			return;
		}
		let raf = 0;
		const start = performance.now();
		const tick = (now: number) => {
			const p = Math.min(1, (now - start) / duration);
			setN(Math.round(value * (1 - Math.pow(1 - p, 3))));
			if (p < 1) raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(raf);
	}, [value, duration]);
	return <>{n}</>;
}

/** Re-renders every `ms` so live clocks stay current. */
export function useNow(ms = 1000) {
	const [now, setNow] = useState(() => new Date());
	useEffect(() => {
		const id = setInterval(() => setNow(new Date()), ms);
		return () => clearInterval(id);
	}, [ms]);
	return now;
}
