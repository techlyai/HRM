'use client';

import { Bell, CalendarRange, Home, LogOut, Menu, Plus, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ReactNode, useEffect, useState } from 'react';
import type { PortalMe } from '@/components/portal-context';
import { Logo, ThemeToggle } from '@/components/theme';
import { cx } from '@/components/ui';
import { initials } from '@/lib/format';
import { isActive, portalNav, requestTypes } from './nav';

export function PortalShell({ me, base, onLogout, children }: { me: PortalMe; base: string; onLogout: () => void; children: ReactNode }) {
	const pathname = usePathname();
	const [drawer, setDrawer] = useState(false);
	const [sheet, setSheet] = useState(false);
	// Close overlays whenever the route changes.
	useEffect(() => (setDrawer(false), setSheet(false)), [pathname]);
	// Escape closes the menu or the new-request sheet.
	useEffect(() => {
		if (!drawer && !sheet) return;
		const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (setDrawer(false), setSheet(false));
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [drawer, sheet]);

	return (
		<div className="flex min-h-dvh bg-bg">
			<aside className="sticky top-0 hidden h-dvh w-[260px] shrink-0 flex-col border-r border-line bg-surface lg:flex">
				<Sidebar me={me} base={base} pathname={pathname} onLogout={onLogout} />
			</aside>

			{drawer && (
				<div className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[1px] lg:hidden" onClick={() => setDrawer(false)}>
					<aside className="rise flex h-full w-[284px] flex-col bg-surface shadow-2xl" onClick={(e) => e.stopPropagation()}>
						<button className="btn btn-ghost btn-sm absolute top-4 right-3 px-2" onClick={() => setDrawer(false)} aria-label="Close menu"><X className="size-4" /></button>
						<Sidebar me={me} base={base} pathname={pathname} onLogout={onLogout} />
					</aside>
				</div>
			)}

			<div className="flex min-w-0 flex-1 flex-col">
				<header className="sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur">
					<div className="mx-auto flex h-14 max-w-[1400px] items-center gap-2 px-4 sm:px-6 lg:px-8">
						<button className="btn btn-ghost btn-sm -ml-1 px-2 lg:hidden" onClick={() => setDrawer(true)} aria-label="Open menu"><Menu className="size-5" /></button>
						<Link href={base} className="flex min-w-0 items-center gap-2 lg:hidden">
							<Logo size={24} />
							<span className="truncate text-[14px] font-semibold">{me.tenant.name}</span>
						</Link>
						<div className="hidden text-[13px] text-muted lg:block">{me.tenant.name}</div>
						<div className="ml-auto flex items-center gap-1">
							{requestTypes(me, base).length > 0 && (
								<button className="btn btn-primary btn-sm mr-1 hidden lg:inline-flex" onClick={() => setSheet(true)}><Plus className="size-4" /> New request</button>
							)}
							<ThemeToggle />
							{me.modules.notifications.enabled && (
								<Link href={`${base}/notifications`} className="btn btn-ghost btn-sm relative px-2" aria-label="Notifications">
									<Bell className="size-4" />
									{me.unreadNotifications > 0 && <span className="absolute top-1 right-1 size-2 rounded-full bg-out ring-2 ring-bg" />}
								</Link>
							)}
							<Link href={me.modules.profile.enabled ? `${base}/profile` : base} className="ml-1 grid size-8 place-items-center rounded-full bg-accent text-[11.5px] font-semibold text-accent-ink" aria-label="My profile">
								{initials(me.employee.name)}
							</Link>
						</div>
					</div>
				</header>
				<main className="mx-auto w-full max-w-[1400px] flex-1 px-4 pt-5 pb-28 sm:px-6 lg:px-8 lg:pt-7 lg:pb-12">{children}</main>
			</div>

			<MobileTabBar me={me} base={base} pathname={pathname} onRequest={() => setSheet(true)} onMenu={() => setDrawer(true)} />
			{sheet && <RequestSheet me={me} base={base} onClose={() => setSheet(false)} />}
		</div>
	);
}

function Sidebar({ me, base, pathname, onLogout }: { me: PortalMe; base: string; pathname: string; onLogout: () => void }) {
	const e = me.employee;
	return (
		<>
			<Link href={base} className="flex items-center gap-2.5 px-5 pt-5 pb-4">
				<Logo size={30} />
				<span className="min-w-0">
					<span className="block truncate text-[14px] leading-tight font-semibold">{me.tenant.name}</span>
					<span className="block text-[11.5px] text-muted">Employee self-service</span>
				</span>
			</Link>

			<div className="mx-3 mb-2 flex items-center gap-3 rounded-2xl bg-gradient-to-br from-[#123527] to-[#24604a] p-3 text-white">
				<span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/15 text-[13px] font-semibold">{initials(e.name)}</span>
				<span className="min-w-0">
					<span className="block truncate text-[13.5px] font-semibold">{e.name}</span>
					<span className="block truncate text-[11.5px] text-white/70"><span className="num">{e.employeeCode}</span>{e.designation ? ` · ${e.designation}` : ''}</span>
				</span>
			</div>

			<nav className="flex flex-1 flex-col gap-4 overflow-y-auto px-3 py-3">
				{portalNav(me, base).map((g) => (
					<div key={g.label ?? 'main'}>
						{g.label && <div className="mb-1 px-3 text-[10.5px] font-semibold tracking-[0.1em] text-muted uppercase">{g.label}</div>}
						<div className="space-y-0.5">
							{g.items.map((i) => {
								const on = isActive(pathname, i.href, base);
								return (
									<Link
										key={i.href}
										href={i.href}
										className={cx(
											'relative flex items-center gap-3 rounded-xl px-3 py-2 text-[13.5px] transition',
											on ? 'bg-accent-soft font-semibold text-accent' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
										)}
									>
										{on && <span className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-accent" />}
										<i.icon className={cx('size-[18px]', on ? 'text-accent' : 'text-muted')} strokeWidth={on ? 2.1 : 1.8} />
										<span className="flex-1">{i.label}</span>
										{i.badge ? <span className="num rounded-full bg-out px-1.5 py-px text-[10.5px] font-semibold text-white">{i.badge}</span> : null}
									</Link>
								);
							})}
						</div>
					</div>
				))}
			</nav>

			<div className="border-t border-line p-3">
				<button onClick={onLogout} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-[13.5px] text-ink-2 transition hover:bg-out-soft hover:text-out">
					<LogOut className="size-[18px]" strokeWidth={1.8} /> Sign out
				</button>
			</div>
		</>
	);
}

function MobileTabBar({ me, base, pathname, onRequest, onMenu }: { me: PortalMe; base: string; pathname: string; onRequest: () => void; onMenu: () => void }) {
	const attendanceHref = me.modules.monthlyAttendance.enabled ? `${base}/attendance` : me.modules.attendanceHistory.enabled ? `${base}/attendance/log` : null;
	const canRequest = requestTypes(me, base).length > 0;
	const tab = (href: string, label: string, Icon: typeof Home, on: boolean, badge?: boolean) => (
		<Link href={href} className={cx('relative flex flex-1 flex-col items-center gap-1 pt-2 pb-2.5 text-[10.5px] font-medium', on ? 'text-accent' : 'text-muted')}>
			<Icon className="size-[21px]" strokeWidth={on ? 2.2 : 1.8} />
			{label}
			{badge && <span className="absolute top-1.5 left-1/2 ml-1.5 size-2 rounded-full bg-out ring-2 ring-surface" />}
		</Link>
	);
	return (
		<nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
			<div className="mx-auto flex max-w-lg items-end">
				{tab(base, 'Home', Home, pathname === base)}
				{attendanceHref && tab(attendanceHref, 'Attendance', CalendarRange, pathname.startsWith(`${base}/attendance`))}
				{canRequest && (
					<button onClick={onRequest} className="flex flex-1 flex-col items-center gap-1 pb-2.5 text-[10.5px] font-medium text-muted" aria-label="New request">
						<span className="-mt-5 grid size-12 place-items-center rounded-2xl bg-accent text-accent-ink shadow-lg shadow-accent/30 ring-4 ring-bg">
							<Plus className="size-6" strokeWidth={2.2} />
						</span>
						Request
					</button>
				)}
				{me.modules.notifications.enabled && tab(`${base}/notifications`, 'Inbox', Bell, pathname === `${base}/notifications`, me.unreadNotifications > 0)}
				<button onClick={onMenu} className="flex flex-1 flex-col items-center gap-1 pt-2 pb-2.5 text-[10.5px] font-medium text-muted">
					<Menu className="size-[21px]" strokeWidth={1.8} />
					Menu
				</button>
			</div>
		</nav>
	);
}

const SHEET_TONE = ['bg-in-soft text-in', 'bg-info-soft text-info', 'bg-warn-soft text-warn'];

function RequestSheet({ me, base, onClose }: { me: PortalMe; base: string; onClose: () => void }) {
	const types = requestTypes(me, base);
	return (
		<div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px] sm:items-center" onClick={onClose}>
			<div className="rise w-full max-w-md rounded-t-[28px] bg-surface p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:rounded-[24px] sm:pb-5" onClick={(e) => e.stopPropagation()}>
				<div className="mx-auto mb-4 h-1 w-10 rounded-full bg-line-strong sm:hidden" />
				<div className="mb-4 flex items-center justify-between">
					<div>
						<h2 className="text-[18px] font-semibold">New request</h2>
						<p className="text-[12.5px] text-muted">Sent to your manager for approval</p>
					</div>
					<button className="btn btn-ghost btn-sm px-2" onClick={onClose} aria-label="Close"><X className="size-4" /></button>
				</div>
				<div className="space-y-2">
					{types.map((t, i) => (
						<Link key={t.href} href={`${t.href}?new=1`} className="flex items-center gap-3.5 rounded-2xl border border-line p-3.5 transition hover:border-accent/30 hover:bg-surface-2/60">
							<span className={cx('grid size-11 place-items-center rounded-xl', SHEET_TONE[i % SHEET_TONE.length])}><t.icon className="size-5" strokeWidth={1.9} /></span>
							<span className="flex-1">
								<span className="block text-[14.5px] font-semibold">{t.label}</span>
								<span className="block text-[12px] text-muted">{t.desc}</span>
							</span>
							<Plus className="size-4 text-muted" />
						</Link>
					))}
				</div>
			</div>
		</div>
	);
}
