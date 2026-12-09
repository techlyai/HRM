'use client';

import { Bell, LogOut } from 'lucide-react';
import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { PortalCtx, PortalMe } from '@/components/portal-context';
import { Logo, ThemeToggle } from '@/components/theme';
import { Button, ErrorNote, Field, Loading } from '@/components/ui';
import { api, ApiError, errorText } from '@/lib/api';

export default function PortalLayout({ children }: { children: ReactNode }) {
	const { tenant } = useParams<{ tenant: string }>();
	const router = useRouter();
	const pathname = usePathname();
	const [me, setMe] = useState<PortalMe | null>(null);
	const [state, setState] = useState<'loading' | 'login' | 'ready' | 'error'>('loading');
	const [loadErr, setLoadErr] = useState<string | null>(null);
	const base = `/${tenant}/portal`;

	const load = useCallback(() => {
		api<PortalMe>('/portal/me')
			.then((m) => {
				if (m.tenant.slug !== tenant) return router.replace(`/${m.tenant.slug}/portal`);
				setMe(m);
				setState('ready');
			})
			.catch((e) => {
				if (e instanceof ApiError && e.status === 401) setState('login');
				else (setLoadErr(errorText(e)), setState('error'));
			});
	}, [tenant, router]);
	useEffect(load, [load]);

	if (state === 'loading') return <Loading label="Opening your portal" />;
	if (state === 'error') return <div className="mx-auto max-w-md p-6"><ErrorNote message={loadErr ?? 'Something went wrong'} /></div>;
	if (state === 'login' || !me) return <Login tenant={tenant} onDone={load} />;

	async function logout() {
		await api('/portal/logout', { method: 'POST' }).catch(() => {});
		setMe(null);
		setState('login');
	}

	return (
		<PortalCtx.Provider value={{ me, reload: load, base }}>
			<div className="min-h-dvh bg-bg">
				<header className="sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur">
					<div className="mx-auto flex h-14 max-w-lg items-center gap-2.5 px-4">
						<Link href={base} className="flex min-w-0 items-center gap-2.5">
							<Logo size={26} />
							<span className="truncate text-[14px] font-semibold">{me.tenant.name}</span>
						</Link>
						<div className="ml-auto flex items-center gap-0.5">
							<ThemeToggle />
							{me.modules.notifications.enabled && (
								<Link href={`${base}/view/notifications`} className="btn btn-ghost btn-sm relative px-2" aria-label="Notifications">
									<Bell className="size-4" />
									{me.unreadNotifications > 0 && pathname !== `${base}/view/notifications` && <span className="absolute top-1 right-1 size-2 rounded-full bg-out ring-2 ring-bg" />}
								</Link>
							)}
							<button className="btn btn-ghost btn-sm px-2" onClick={logout} aria-label="Sign out"><LogOut className="size-4" /></button>
						</div>
					</div>
				</header>
				<main className="mx-auto max-w-lg px-4 pt-5 pb-16">{children}</main>
			</div>
		</PortalCtx.Provider>
	);
}

function Login({ tenant, onDone }: { tenant: string; onDone: () => void }) {
	const [company, setCompany] = useState('');
	const [code, setCode] = useState('');
	const [password, setPassword] = useState('');
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		api<{ name: string }>(`/public/tenant/${tenant}`).then((t) => setCompany(t.name)).catch(() => setErr('Workspace not found'));
		setCode(localStorage.getItem(`hrm-code-${tenant}`) ?? '');
	}, [tenant]);
	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setErr(null);
		try {
			await api('/public/portal/login', { body: { slug: tenant, employeeCode: code.trim().toUpperCase(), password } });
			localStorage.setItem(`hrm-code-${tenant}`, code.trim().toUpperCase());
			onDone();
		} catch (x) {
			setErr(errorText(x));
		} finally {
			setBusy(false);
		}
	}
	return (
		<div className="mx-auto flex min-h-dvh max-w-md flex-col px-6 pt-10 pb-8">
			<div className="flex items-center gap-2.5"><Logo size={30} /><span className="text-[15px] font-semibold">{company}</span></div>
			<div className="rise mt-14">
				<div className="eyebrow">Employee portal</div>
				<h1 className="mt-2 text-[30px] leading-tight font-semibold tracking-[-0.02em]">Sign in</h1>
				<p className="mt-2 text-[15px] text-muted">Use your employee code and portal password, or open the attendance link from WhatsApp.</p>
			</div>
			<form onSubmit={submit} className="mt-8 space-y-4">
				<Field label="Employee code"><input className="input num h-12 uppercase" value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" autoComplete="username" /></Field>
				<Field label="Password"><input className="input h-12" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></Field>
				{err && <ErrorNote message={err} />}
				<Button type="submit" loading={busy} className="h-12 w-full">Sign in</Button>
			</form>
			<Link href={`/${tenant}/attend`} className="mt-4 text-center text-[13.5px] text-muted underline underline-offset-4">Get an attendance link on WhatsApp instead</Link>
		</div>
	);
}
