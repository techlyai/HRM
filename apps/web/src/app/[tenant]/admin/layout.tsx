'use client';

import {
	BarChart3,
	Bell,
	Building2,
	CalendarCheck2,
	ClipboardCheck,
	KeyRound,
	Pencil,
	LayoutDashboard,
	LogOut,
	MapPin,
	Menu,
	MessageCircle, MessageSquareText,
	ScrollText,
	Settings2,
	ShieldCheck,
	Users,
	X,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { AdminCtx, Me } from '@/components/admin-context';
import { Logo, ThemeToggle } from '@/components/theme';
import { Button, cx, ErrorNote, Field, Loading, Modal, useToast } from '@/components/ui';
import { api, ApiError, errorText } from '@/lib/api';
import { BRAND } from '@/lib/brand';
import { fmtDateTime, initials } from '@/lib/format';
import { PasswordInput } from '@/components/password-input';

type NavItem = { href: string; label: string; icon: typeof Users; show: (me: Me, can: (p: string) => boolean) => boolean };
const NAV: { group: string; items: NavItem[] }[] = [
	{ group: 'Overview', items: [{ href: '', label: 'Dashboard', icon: LayoutDashboard, show: (_, c) => c('dashboard.view') }] },
	{
		group: 'People',
		items: [
			{ href: '/employees', label: 'Employees', icon: Users, show: (_, c) => c('employees.view') },
			{ href: '/attendance', label: 'Attendance', icon: CalendarCheck2, show: (_, c) => c('attendance.view') },
			{ href: '/requests', label: 'Requests', icon: ClipboardCheck, show: (_, c) => c('requests.view') },
		],
	},
	{ group: 'Insights', items: [{ href: '/reports', label: 'Reports', icon: BarChart3, show: (_, c) => c('reports.view') }] },
	{
		group: 'Configuration',
		items: [
			{ href: '/organization', label: 'Organization', icon: Building2, show: (m, c) => c('org.manage') || m.isSuper },
			{ href: '/locations', label: 'Office locations', icon: MapPin, show: (m) => m.isSuper },
			{ href: '/admins', label: 'Admins & access', icon: ShieldCheck, show: (m) => m.isSuper },
			{ href: '/messages', label: 'Messages', icon: MessageSquareText, show: (_, c) => c('notifications.view') },
			{ href: '/whatsapp', label: 'WhatsApp', icon: MessageCircle, show: (m) => m.isSuper },
			{ href: '/settings', label: 'Policies & settings', icon: Settings2, show: (m) => m.isSuper },
			{ href: '/audit', label: 'Audit log', icon: ScrollText, show: (m) => m.isSuper },
		],
	},
];

interface Notice {
	id: string;
	title: string;
	body: string;
	readAt: string | null;
	createdAt: string;
}

export default function AdminLayout({ children }: { children: ReactNode }) {
	const { tenant } = useParams<{ tenant: string }>();
	const pathname = usePathname();
	const router = useRouter();
	const toast = useToast();
	const [me, setMe] = useState<Me | null>(null);
	const [mobileNav, setMobileNav] = useState(false);
	const [bell, setBell] = useState(false);
	const [notices, setNotices] = useState<Notice[] | null>(null);
	const [pwOpen, setPwOpen] = useState(false);
	const [nameOpen, setNameOpen] = useState(false);
	const bellRef = useRef<HTMLDivElement>(null);
	const base = `/${tenant}/admin`;

	const loadMe = useCallback(() => {
		api<Me>('/admin/me')
			.then((m) => {
				if (m.tenant.slug !== tenant) router.replace(`/${m.tenant.slug}/admin`);
				setMe(m);
			})
			.catch((e) => {
				if (e instanceof ApiError && e.status === 401) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
			});
	}, [tenant, router, pathname]);

	useEffect(loadMe, [loadMe]);
	useEffect(() => setMobileNav(false), [pathname]);
	useEffect(() => {
		const close = (e: MouseEvent) => bellRef.current && !bellRef.current.contains(e.target as Node) && setBell(false);
		document.addEventListener('mousedown', close);
		return () => document.removeEventListener('mousedown', close);
	}, []);

	if (!me) return <Loading label="Opening" />;
	const can = (p: string) => me.isSuper || me.permissions.includes(p);

	async function openBell() {
		setBell((b) => !b);
		const list = await api<Notice[]>('/admin/notifications').catch(() => []);
		setNotices(list);
		if (list.some((n) => !n.readAt)) {
			await api('/admin/notifications/read', { method: 'POST' }).catch(() => {});
			setMe((m) => (m ? { ...m, unreadNotifications: 0 } : m));
		}
	}

	async function logout() {
		await api('/admin/logout', { method: 'POST' }).catch(() => {});
		router.replace('/login');
	}

	const nav = (
		<nav className="flex flex-1 flex-col gap-6 overflow-y-auto px-3 py-5">
			{NAV.map((g) => {
				const items = g.items.filter((i) => i.show(me, can));
				if (!items.length) return null;
				return (
					<div key={g.group}>
						<div className="eyebrow mb-1.5 px-3 text-[10.5px]">{g.group}</div>
						{items.map((i) => {
							const href = base + i.href;
							const active = i.href === '' ? pathname === base : pathname.startsWith(href);
							return (
								<Link
									key={i.href}
									href={href}
									className={cx(
										'flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13.5px] transition',
										active ? 'bg-surface font-medium text-ink shadow-sm ring-1 ring-line' : 'text-ink-2 hover:bg-surface/70 hover:text-ink',
									)}
								>
									<i.icon className={cx('size-[17px]', active ? 'text-gold' : 'text-muted')} strokeWidth={1.8} />
									{i.label}
								</Link>
							);
						})}
					</div>
				);
			})}
		</nav>
	);

	return (
		<AdminCtx.Provider value={{ me, can, base, refreshMe: loadMe }}>
			<div className="flex min-h-dvh">
				<aside className="no-print sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col border-r border-line bg-surface-2/60 lg:flex">
					<div className="flex items-center gap-2.5 px-5 pt-5 pb-1">
						<Logo size={30} />
						<div className="min-w-0">
							<div className="truncate text-[14px] leading-tight font-semibold">{me.tenant.name}</div>
							<div className="text-[11.5px] text-muted">{BRAND.name}</div>
						</div>
					</div>
					{nav}
					<div className="border-t border-line p-3">
						<div className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
							<div className="grid size-8 place-items-center rounded-full bg-accent-soft text-[12px] font-semibold text-accent">{initials(me.user.name)}</div>
							<div className="min-w-0 flex-1">
								<div className="truncate text-[13px] font-medium">{me.user.name}</div>
								<div className="text-[11.5px] text-muted">{me.isSuper ? 'MD · Super Admin' : 'Manager · Admin'}</div>
							</div>
							<button className="btn btn-ghost btn-sm px-1.5 text-muted" onClick={() => setNameOpen(true)} aria-label="Edit your name" title="Edit your name">
								<Pencil className="size-3.5" />
							</button>
						</div>
					</div>
				</aside>

				{mobileNav && (
					<div className="fixed inset-0 z-40 bg-black/30 lg:hidden" onClick={() => setMobileNav(false)}>
						<aside className="flex h-full w-[270px] flex-col border-r border-line bg-bg" onClick={(e) => e.stopPropagation()}>
							<div className="flex items-center justify-between px-5 pt-5">
								<div className="flex items-center gap-2.5">
									<Logo />
									<span className="text-[14px] font-semibold">{me.tenant.name}</span>
								</div>
								<button className="btn btn-ghost btn-sm px-2" onClick={() => setMobileNav(false)} aria-label="Close menu">
									<X className="size-4" />
								</button>
							</div>
							{nav}
						</aside>
					</div>
				)}

				<div className="flex min-w-0 flex-1 flex-col">
					<header className="no-print sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-bg/85 px-4 backdrop-blur sm:px-8">
						<button className="btn btn-ghost btn-sm px-2 lg:hidden" onClick={() => setMobileNav(true)} aria-label="Open menu">
							<Menu className="size-5" />
						</button>
						<div className="text-[12.5px] text-muted">
							<span className="num">{me.tenant.slug}</span> · {me.tenant.timezone}
						</div>
						<div className="ml-auto flex items-center gap-1">
							<ThemeToggle />
							<div className="relative" ref={bellRef}>
								<button className="btn btn-ghost btn-sm relative px-2" onClick={openBell} aria-label="Notifications">
									<Bell className="size-4" />
									{me.unreadNotifications > 0 && <span className="absolute top-1 right-1 size-2 rounded-full bg-out ring-2 ring-bg" />}
								</button>
								{bell && (
									<div className="rise absolute right-0 mt-2 w-[360px] overflow-hidden rounded-xl border border-line bg-surface shadow-2xl">
										<div className="border-b border-line px-4 py-3 text-[13px] font-semibold">Notifications</div>
										<div className="max-h-[380px] overflow-y-auto">
											{!notices ? (
												<Loading />
											) : notices.length === 0 ? (
												<div className="px-4 py-10 text-center text-[13px] text-muted">You are all caught up.</div>
											) : (
												notices.map((n) => (
													<div key={n.id} className="border-b border-line px-4 py-3 last:border-0">
														<div className="flex items-center gap-2 text-[13px] font-medium">
															{!n.readAt && <span className="size-1.5 rounded-full bg-gold" />}
															{n.title}
														</div>
														<div className="mt-0.5 text-[12.5px] text-muted">{n.body}</div>
														<div className="mt-1 text-[11px] text-muted">{fmtDateTime(n.createdAt)}</div>
													</div>
												))
											)}
										</div>
									</div>
								)}
							</div>
							<button className="btn btn-ghost btn-sm px-2" onClick={() => setPwOpen(true)} aria-label="Change password" title="Change password">
								<KeyRound className="size-4" />
							</button>
							<button className="btn btn-ghost btn-sm gap-1.5" onClick={logout}>
								<LogOut className="size-4" /> <span className="hidden sm:inline">Sign out</span>
							</button>
						</div>
					</header>
					<main className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-8 sm:px-8">{children}</main>
				</div>
			</div>
			<NameModal open={nameOpen} current={me.user.name} onClose={() => setNameOpen(false)} />
			<PasswordModal open={pwOpen} onClose={() => setPwOpen(false)} onDone={() => toast('ok', 'Password updated')} />
		</AdminCtx.Provider>
	);
}

function NameModal({ open, current, onClose }: { open: boolean; current: string; onClose: () => void }) {
	const [name, setName] = useState(current);
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	useEffect(() => setName(current), [current, open]);
	async function save() {
		setBusy(true);
		setErr(null);
		try {
			await api('/admin/me', { method: 'PATCH', body: { name } });
			window.location.reload();
		} catch (e) {
			setErr(errorText(e));
			setBusy(false);
		}
	}
	return (
		<Modal open={open} onClose={onClose} title="Your name" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy}>Save</Button></>}>
			<div className="space-y-4">
				<Field label="Full name" hint="Shown in the sidebar, audit log and messages you send."><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
				{err && <ErrorNote message={err} />}
			</div>
		</Modal>
	);
}

function PasswordModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
	const [cur, setCur] = useState('');
	const [next, setNext] = useState('');
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	async function save() {
		setBusy(true);
		setErr(null);
		try {
			await api('/admin/me/password', { body: { currentPassword: cur, newPassword: next } });
			onDone();
			onClose();
			setCur('');
			setNext('');
		} catch (e) {
			setErr(errorText(e));
		} finally {
			setBusy(false);
		}
	}
	return (
		<Modal open={open} onClose={onClose} title="Change password" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy}>Update password</Button></>}>
			<div className="space-y-4">
				<Field label="Current password"><PasswordInput className="input" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></Field>
				<Field label="New password" hint="At least 10 characters with a letter and a number."><PasswordInput className="input" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></Field>
				{err && <ErrorNote message={err} />}
			</div>
		</Modal>
	);
}
