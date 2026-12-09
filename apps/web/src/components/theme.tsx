'use client';

import { Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';

export function ThemeToggle({ className = '' }: { className?: string }) {
	const [dark, setDark] = useState(false);
	useEffect(() => setDark(document.documentElement.classList.contains('dark')), []);
	const toggle = () => {
		const next = !dark;
		setDark(next);
		document.documentElement.classList.toggle('dark', next);
		localStorage.setItem('hrm-theme', next ? 'dark' : 'light');
	};
	return (
		<button onClick={toggle} className={`btn btn-ghost btn-sm px-2 ${className}`} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}>
			{dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
		</button>
	);
}

export function Logo({ size = 28 }: { size?: number }) {
	return (
		<span className="grid place-items-center rounded-[9px] bg-accent text-accent-ink" style={{ width: size, height: size }}>
			<svg viewBox="0 0 24 24" width={size * 0.56} height={size * 0.56} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
				<path d="M5 19V5M19 19V5M5 12h14" />
			</svg>
		</span>
	);
}
