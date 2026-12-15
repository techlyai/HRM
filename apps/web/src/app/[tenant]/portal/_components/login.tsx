'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useState } from 'react';
import { Logo } from '@/components/theme';
import { Button, ErrorNote, Field } from '@/components/ui';
import { api, ApiError, errorText } from '@/lib/api';
import { PasswordInput } from '@/components/password-input';

export function Login({ tenant, onDone }: { tenant: string; onDone: () => void }) {
	const [company, setCompany] = useState('');
	const [code, setCode] = useState('');
	const [password, setPassword] = useState('');
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [badLink, setBadLink] = useState(false);
	useEffect(() => {
		let stop = false;
		// Company name for the header. Only a real 404 means a wrong link; a slow or dropped
		// connection is retried quietly and never blocks signing in.
		(async () => {
			for (let attempt = 0; attempt < 3 && !stop; attempt++) {
				try {
					const t = await api<{ name: string }>(`/public/tenant/${tenant}`);
					if (!stop) setCompany(t.name);
					return;
				} catch (x) {
					if (x instanceof ApiError && x.status === 404) {
						if (!stop) (setBadLink(true), setErr(null));
						return;
					}
					await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
				}
			}
		})();
		setCode(localStorage.getItem(`hrm-code-${tenant}`) ?? '');
		if (sessionStorage.getItem('hrm-session-expired')) {
			sessionStorage.removeItem('hrm-session-expired');
			setErr('Your sign-in has expired. Please sign in again, then mark your attendance.');
		}
		return () => {
			stop = true;
		};
	}, [tenant]);
	async function submit(e: FormEvent) {
		e.preventDefault();
		if (badLink) return;
		if (!code.trim()) return setErr('Enter your employee code.');
		if (!password) return setErr('Enter your password.');
		setBusy(true);
		setErr(null);
		try {
			await api('/public/portal/login', { body: { slug: tenant, employeeCode: code.trim().toUpperCase(), password } });
			localStorage.setItem(`hrm-code-${tenant}`, code.trim().toUpperCase());
			onDone();
		} catch (x) {
			setErr(x instanceof ApiError && x.status === 429 ? 'Too many attempts. Wait one minute and try again.' : x instanceof ApiError || !(x instanceof Error) ? errorText(x) : 'Could not reach the server. Check your internet and try again.');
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
			{badLink && (
				<div className="mt-8 rounded-xl border border-out/20 bg-out-soft px-4 py-3 text-[14px] text-out">
					<div className="font-semibold">This company link is not correct.</div>
					<div className="mt-1">Check the address — it should look like <span className="num">{typeof window !== "undefined" ? window.location.host : ""}/&lt;company&gt;/portal</span>. Open the exact link your HR team shared.</div>
				</div>
			)}
			<form onSubmit={submit} className={badLink ? 'pointer-events-none mt-6 space-y-4 opacity-40' : 'mt-8 space-y-4'}>
				<Field label="Employee code"><input className="input num h-12 uppercase" value={code} onChange={(e) => (setCode(e.target.value), setErr(null))} autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="username" /></Field>
				<Field label="Password"><PasswordInput className="input h-12" value={password} onChange={(e) => (setPassword(e.target.value), setErr(null))} autoComplete="current-password" /></Field>
				{err && <ErrorNote message={err} />}
				<Button type="submit" loading={busy} disabled={badLink} className="h-12 w-full">Sign in</Button>
			</form>
			<Link href={`/${tenant}/attend`} className="mt-4 text-center text-[13.5px] text-muted underline underline-offset-4">Get an attendance link on WhatsApp instead</Link>
		</div>
	);
}
