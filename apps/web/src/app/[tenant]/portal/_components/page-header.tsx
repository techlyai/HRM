'use client';

import { ArrowLeft, LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { ReactNode } from 'react';
import { usePortal } from '@/components/portal-context';

/** Title row for every portal page. On mobile it carries a back arrow to Home; the sidebar replaces it on desktop. */
export function PortalPageHeader({ title, subtitle, icon: Icon, actions, back }: { title: string; subtitle?: string; icon?: LucideIcon; actions?: ReactNode; back?: string }) {
	const { base } = usePortal();
	return (
		<div className="mb-6 flex flex-wrap items-center gap-3">
			<Link href={back ?? base} className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-surface text-ink-2 transition hover:bg-surface-2 lg:hidden" aria-label="Back">
				<ArrowLeft className="size-[18px]" />
			</Link>
			{Icon && <span className="hidden size-11 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent lg:grid"><Icon className="size-5" strokeWidth={1.8} /></span>}
			<div className="min-w-0 flex-1">
				<h1 className="truncate text-[22px] leading-tight font-semibold tracking-[-0.02em] lg:text-[24px]">{title}</h1>
				{subtitle && <p className="truncate text-[13px] text-muted">{subtitle}</p>}
			</div>
			{actions && <div className="flex items-center gap-2">{actions}</div>}
		</div>
	);
}

export function SegmentLinks({ items, active }: { items: { href: string; label: string }[]; active: string }) {
	if (items.length < 2) return null;
	return (
		// Phones only: on large screens the same links are already in the sidebar.
		<div className="-mx-4 mb-5 overflow-x-auto px-4 sm:mx-0 sm:px-0 lg:hidden">
			<div className="inline-flex rounded-xl border border-line bg-surface-2 p-1">
				{items.map((i) => (
					<Link
						key={i.href}
						href={i.href}
						className={`rounded-lg px-3.5 py-1.5 text-[13px] font-medium whitespace-nowrap transition ${active === i.href ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
					>
						{i.label}
					</Link>
				))}
			</div>
		</div>
	);
}

export function ModuleOff() {
	return <div className="card p-6 text-[14px] text-muted">This section is turned off by your administrator.</div>;
}
