'use client';

import clsx from 'clsx';
import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-react';
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';

export const cx = clsx;

export function Spinner({ className }: { className?: string }) {
	return <Loader2 className={cx('size-4 animate-spin', className)} aria-hidden />;
}

export function Button({
	variant = 'primary',
	size,
	loading,
	className,
	children,
	...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm'; loading?: boolean }) {
	return (
		<button
			{...rest}
			disabled={rest.disabled || loading}
			className={cx('btn', `btn-${variant}`, size === 'sm' && 'btn-sm', className)}
		>
			{loading && <Spinner />}
			{children}
		</button>
	);
}

export function Field({ label, hint, error, children, className }: { label: string; hint?: string; error?: string; children: ReactNode; className?: string }) {
	return (
		<label className={cx('block', className)}>
			<span className="label">{label}</span>
			{children}
			{error ? <span className="mt-1 block text-[12px] text-out">{error}</span> : hint ? <span className="mt-1 block text-[12px] text-muted">{hint}</span> : null}
		</label>
	);
}

export function Card({ children, className, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
	return (
		<div {...rest} className={cx('card', className)}>
			{children}
		</div>
	);
}

export function CardHeader({ title, subtitle, action }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
	return (
		<div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
			<div>
				<h3 className="text-[14.5px] font-semibold tracking-[-0.005em]">{title}</h3>
				{subtitle && <p className="mt-0.5 text-[12.5px] text-muted">{subtitle}</p>}
			</div>
			{action}
		</div>
	);
}

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: ReactNode; actions?: ReactNode }) {
	return (
		<div className="mb-7 flex flex-wrap items-end justify-between gap-4">
			<div className="max-w-2xl">
				{eyebrow && <div className="eyebrow mb-2">{eyebrow}</div>}
				<h1 className="text-[26px] leading-tight font-semibold tracking-[-0.02em]">{title}</h1>
				{description && <p className="mt-1.5 text-[14px] leading-relaxed text-muted">{description}</p>}
			</div>
			{actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}
		</div>
	);
}

const tones = {
	neutral: 'bg-surface-2 text-ink-2 border-line',
	in: 'bg-in-soft text-in border-transparent',
	out: 'bg-out-soft text-out border-transparent',
	warn: 'bg-warn-soft text-warn border-transparent',
	info: 'bg-info-soft text-info border-transparent',
	accent: 'bg-accent-soft text-accent border-transparent',
};
export type Tone = keyof typeof tones;

export function Badge({ tone = 'neutral', children, dot, className }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
	return (
		<span className={cx('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11.5px] font-medium whitespace-nowrap', tones[tone], className)}>
			{dot && <span className="size-1.5 rounded-full bg-current" />}
			{children}
		</span>
	);
}

export const STATUS_TONE: Record<string, Tone> = {
	PRESENT: 'in',
	INCOMPLETE: 'warn',
	ABSENT: 'out',
	ON_LEAVE: 'info',
	HOLIDAY: 'accent',
	WEEKLY_OFF: 'neutral',
	NOT_STARTED: 'neutral',
	UPCOMING: 'neutral',
	NOT_EMPLOYED: 'neutral',
	PENDING: 'warn',
	APPROVED: 'in',
	REJECTED: 'out',
	CANCELLED: 'neutral',
	QUEUED: 'neutral',
	SENDING: 'info',
	SENT: 'info',
	DELIVERED: 'in',
	READ: 'in',
	FAILED: 'out',
	ACTIVE: 'in',
	ON_NOTICE: 'warn',
	INACTIVE: 'neutral',
};

export function StatusBadge({ status }: { status: string }) {
	return (
		<Badge tone={STATUS_TONE[status] ?? 'neutral'} dot>
			{status.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
		</Badge>
	);
}

export function Toggle({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; description?: ReactNode; disabled?: boolean }) {
	return (
		<label className={cx('flex cursor-pointer items-start justify-between gap-4', disabled && 'cursor-not-allowed opacity-60')}>
			{(label || description) && (
				<span>
					{label && <span className="block text-[13.5px] font-medium">{label}</span>}
					{description && <span className="mt-0.5 block text-[12.5px] text-muted">{description}</span>}
				</span>
			)}
			<button
				type="button"
				role="switch"
				aria-checked={checked}
				disabled={disabled}
				onClick={() => onChange(!checked)}
				className={cx('relative mt-0.5 inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full transition', checked ? 'bg-accent' : 'bg-line-strong')}
			>
				<span className={cx('size-[18px] rounded-full bg-surface shadow transition', checked ? 'translate-x-[18px]' : 'translate-x-[2px]')} />
			</button>
		</label>
	);
}

export function Empty({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: ReactNode; action?: ReactNode }) {
	return (
		<div className="flex flex-col items-center justify-center px-6 py-14 text-center">
			{icon && <div className="mb-4 grid size-11 place-items-center rounded-xl border border-line bg-surface-2 text-muted">{icon}</div>}
			<div className="text-[14.5px] font-medium">{title}</div>
			{description && <p className="mt-1 max-w-sm text-[13px] text-muted">{description}</p>}
			{action && <div className="mt-5">{action}</div>}
		</div>
	);
}

export function Loading({ label = 'Loading' }: { label?: string }) {
	return (
		<div className="flex items-center justify-center gap-2 py-16 text-[13px] text-muted">
			<Spinner /> {label}
		</div>
	);
}

export function ErrorNote({ message }: { message: string }) {
	return (
		<div role="alert" className="flex items-start gap-2 rounded-lg border border-out/20 bg-out-soft px-3 py-2.5 text-[13px] text-out">
			<AlertCircle className="mt-0.5 size-4 shrink-0" /> <span>{message}</span>
		</div>
	);
}

export function Modal({ open, onClose, title, description, children, footer, wide }: { open: boolean; onClose: () => void; title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
		document.addEventListener('keydown', onKey);
		ref.current?.querySelector<HTMLElement>('input,select,textarea,button')?.focus();
		return () => document.removeEventListener('keydown', onKey);
	}, [open, onClose]);
	if (!open) return null;
	return (
		<div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-0 backdrop-blur-[2px] sm:items-center sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
			<div ref={ref} role="dialog" aria-modal aria-label={title} className={cx('rise max-h-[92dvh] w-full overflow-auto rounded-t-2xl border border-line bg-surface shadow-2xl sm:rounded-2xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
				<div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
					<div>
						<h2 className="text-[16px] font-semibold tracking-[-0.01em]">{title}</h2>
						{description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
					</div>
					<button className="btn btn-ghost btn-sm -mr-2 px-2" onClick={onClose} aria-label="Close">
						<X className="size-4" />
					</button>
				</div>
				<div className="px-6 py-5">{children}</div>
				{footer && <div className="flex justify-end gap-2 border-t border-line bg-surface-2/50 px-6 py-3.5">{footer}</div>}
			</div>
		</div>
	);
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: string; count?: number }[] }) {
	return (
		<div className="no-print inline-flex rounded-lg border border-line bg-surface-2 p-0.5">
			{items.map((i) => (
				<button
					key={i.value}
					onClick={() => onChange(i.value)}
					className={cx('rounded-md px-3 py-1.5 text-[12.5px] font-medium transition', value === i.value ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
				>
					{i.label}
					{i.count !== undefined && <span className="ml-1.5 text-muted">{i.count}</span>}
				</button>
			))}
		</div>
	);
}

// ---------- Toasts ----------
type Toast = { id: number; tone: 'ok' | 'err'; text: string };
const ToastCtx = createContext<(tone: Toast['tone'], text: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
	const [items, setItems] = useState<Toast[]>([]);
	const push = useCallback((tone: Toast['tone'], text: string) => {
		const id = Date.now() + Math.random();
		setItems((x) => [...x, { id, tone, text }]);
		setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 4200);
	}, []);
	return (
		<ToastCtx.Provider value={push}>
			{children}
			<div className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-[min(92vw,380px)] flex-col gap-2" aria-live="polite">
				{items.map((t) => (
					<div key={t.id} className="rise pointer-events-auto flex items-start gap-2.5 rounded-xl border border-line bg-surface px-4 py-3 text-[13.5px] shadow-soft">
						{t.tone === 'ok' ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-in" /> : <AlertCircle className="mt-0.5 size-4 shrink-0 text-out" />}
						<span>{t.text}</span>
					</div>
				))}
			</div>
		</ToastCtx.Provider>
	);
}

export const useToast = () => useContext(ToastCtx);

// ---------- Data hook ----------
export function useApiData<T>(loader: () => Promise<T>, deps: unknown[] = []) {
	const [data, setData] = useState<T | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [tick, setTick] = useState(0);
	useEffect(() => {
		let alive = true;
		setLoading(true);
		loader()
			.then((d) => alive && (setData(d), setError(null)))
			.catch((e) => alive && setError(e instanceof Error ? e.message : 'Failed to load'))
			.finally(() => alive && setLoading(false));
		return () => {
			alive = false;
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [...deps, tick]);
	return { data, error, loading, reload: () => setTick((t) => t + 1), setData };
}
