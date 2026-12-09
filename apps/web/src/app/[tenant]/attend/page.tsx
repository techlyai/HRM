'use client';

import { ArrowRight, Fingerprint, MessageCircle } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useEffect, useState } from 'react';
import { Logo } from '@/components/theme';
import { Button, ErrorNote, Field } from '@/components/ui';
import { api, ApiError, errorText } from '@/lib/api';

function Attend() {
	const { tenant } = useParams<{ tenant: string }>();
	const token = useSearchParams().get('t') ?? '';
	const router = useRouter();
	const [company, setCompany] = useState<string | null>(null);
	const [code, setCode] = useState('');
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState<{ message: string; canRequest: boolean } | null>(null);
	const [requested, setRequested] = useState<string | null>(null);

	useEffect(() => {
		api<{ name: string }>(`/public/tenant/${tenant}`).then((t) => setCompany(t.name)).catch(() => setCompany(''));
		const saved = localStorage.getItem(`hrm-code-${tenant}`);
		if (saved) setCode(saved);
	}, [tenant]);

	async function verify(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setErr(null);
		try {
			await api('/public/attend/verify', { body: { slug: tenant, token, employeeCode: code.trim().toUpperCase() } });
			localStorage.setItem(`hrm-code-${tenant}`, code.trim().toUpperCase());
			router.replace(`/${tenant}/portal`);
		} catch (x) {
			const reason = x instanceof ApiError ? (x.body as { reason?: string } | undefined)?.reason : undefined;
			setErr({ message: errorText(x), canRequest: reason !== 'wrong_code' });
		} finally {
			setBusy(false);
		}
	}

	async function requestLink() {
		if (!code.trim()) return setErr({ message: 'Enter your employee code first.', canRequest: true });
		setBusy(true);
		try {
			const r = await api<{ message: string }>('/public/attend/request-link', { body: { slug: tenant, employeeCode: code.trim().toUpperCase() } });
			setRequested(r.message);
			setErr(null);
		} catch (x) {
			setErr({ message: errorText(x), canRequest: true });
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="flex min-h-dvh flex-col bg-bg">
			<div className="mx-auto flex w-full max-w-md flex-1 flex-col px-6 pt-10 pb-8">
				<div className="flex items-center gap-2.5">
					<Logo size={30} />
					<span className="text-[15px] font-semibold">{company || 'Attendance'}</span>
				</div>
				<div className="rise mt-14">
					<div className="grid size-12 place-items-center rounded-2xl bg-accent text-accent-ink"><Fingerprint className="size-6" strokeWidth={1.7} /></div>
					<h1 className="mt-6 text-[30px] leading-tight font-semibold tracking-[-0.02em]">Mark your attendance</h1>
					<p className="mt-2 text-[15px] text-muted">{token ? 'Confirm your employee code to continue.' : 'This page opens from the link sent to your WhatsApp.'}</p>
				</div>
				<form onSubmit={verify} className="mt-8 space-y-4">
					<Field label="Employee code">
						<input className="input num h-14 text-center text-[22px] tracking-[0.15em] uppercase" autoFocus autoComplete="off" autoCapitalize="characters" value={code} onChange={(e) => setCode(e.target.value)} placeholder="EMP0001" />
					</Field>
					{err && <ErrorNote message={err.message} />}
					{requested && <div className="rounded-xl bg-in-soft px-4 py-3 text-[13.5px] text-in">{requested}</div>}
					{token && (
						<Button type="submit" loading={busy} className="h-14 w-full text-[16px]" disabled={code.trim().length < 2}>
							Continue <ArrowRight className="size-5" />
						</Button>
					)}
				</form>
				{(!token || err?.canRequest) && (
					<button onClick={requestLink} disabled={busy} className="mt-4 flex items-center justify-center gap-2 rounded-xl border border-line py-3.5 text-[14px] font-medium hover:bg-surface-2">
						<MessageCircle className="size-4 text-in" /> Send me a new link on WhatsApp
					</button>
				)}
				<div className="mt-auto pt-10 text-center text-[13px] text-muted">
					Have a portal password? <Link href={`/${tenant}/portal`} className="font-medium text-ink underline underline-offset-4">Sign in</Link>
				</div>
			</div>
		</div>
	);
}

export default function AttendPage() {
	return <Suspense><Attend /></Suspense>;
}
