'use client';

import Link from 'next/link';
import { FormEvent, useEffect, useState } from 'react';
import { Logo } from '@/components/theme';
import { Button, ErrorNote, Field } from '@/components/ui';
import { api, errorText } from '@/lib/api';

export function Login({ tenant, onDone }: { tenant: string; onDone: () => void }) {
	const [company, setCompany] = useState('');
	const [code, setCode] = useState('');
	const [password, setPassword] = useState('');
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		api<{ name: string }>(`/public/tenant/${tenant}`).then((t) => setCompany(t.name)).catch(() => setErr('Company not found'));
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
