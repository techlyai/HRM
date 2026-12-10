'use client';

import { ChevronRight, LayoutGrid } from 'lucide-react';
import Link from 'next/link';
import { usePortal } from '@/components/portal-context';
import { cx } from '@/components/ui';
import { portalNav } from '../_components/nav';
import { PortalPageHeader } from '../_components/page-header';

const TONES = ['bg-in-soft text-in', 'bg-info-soft text-info', 'bg-warn-soft text-warn', 'bg-accent-soft text-accent', 'bg-out-soft text-out'];

/** The VIEW button's destination: every service the company has switched on, grouped like the sidebar. */
export default function ViewHub() {
	const { me, base } = usePortal();
	const groups = portalNav(me, base).filter((g) => g.label);
	return (
		<div className="rise">
			<PortalPageHeader title="All services" subtitle="Requests, attendance records and your details" icon={LayoutGrid} />
			{groups.length === 0 && <p className="text-[14px] text-muted">No services are switched on for your company yet.</p>}
			<div className="space-y-7">
				{groups.map((g, gi) => (
					<section key={g.label}>
						<h2 className="mb-2.5 text-[11px] font-semibold tracking-[0.1em] text-muted uppercase">{g.label}</h2>
						<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
							{g.items.map((i) => (
								<Link key={i.href} href={i.href} className="card group relative flex flex-col gap-3 p-4 transition hover:-translate-y-0.5 hover:shadow-lg active:scale-[0.98]">
									<span className={cx('grid size-11 place-items-center rounded-2xl', TONES[gi % TONES.length])}><i.icon className="size-5" strokeWidth={1.8} /></span>
									<span>
										<span className="block text-[14.5px] leading-snug font-semibold">{i.label}</span>
										<span className="mt-0.5 block text-[12px] leading-snug text-muted">{i.desc}</span>
									</span>
									{i.badge ? <span className="num absolute top-3 right-3 rounded-full bg-out px-2 py-0.5 text-[11px] text-white">{i.badge}</span> : null}
									<ChevronRight className="absolute right-3 bottom-4 size-4 text-muted opacity-0 transition group-hover:opacity-100" />
								</Link>
							))}
						</div>
					</section>
				))}
			</div>
		</div>
	);
}
