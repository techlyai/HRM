'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useEffect, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { Button, ErrorNote, Field, Loading } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { getSetupStatus, SetupStatus } from '@/lib/setup';

function LoginForm({ company }: { company: SetupStatus['company'] }) {
	const router = useRouter();
	const params = useSearchParams();
	const [f, setF] = useState({ email: '', password: '' });
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			const r = await api<{ tenant: { slug: string } }>('/public/login', { body: f });
			const next = params.get('next');
			router.push(next && next.startsWith('/') && !next.startsWith('//') ? next : `/${r.tenant.slug}/admin`);
		} catch (err) {
			setError(errorText(err));
			setBusy(false);
		}
	}

	return (
		<form onSubmit={submit} className="space-y-4">
			<Field label="Email">
				<input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" autoFocus />
			</Field>
			<Field label="Password">
				<input className="input" type="password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="current-password" />
			</Field>
			{error && <ErrorNote message={error} />}
			<Button type="submit" loading={busy} className="h-11 w-full">
				Sign in
			</Button>
			{company && (
				<div className="text-right text-[13px] text-muted">
					<Link href={`/${company.slug}/portal`} className="hover:text-ink">
						Employee portal →
					</Link>
				</div>
			)}
		</form>
	);
}

export default function LoginPage() {
	const router = useRouter();
	const [status, setStatus] = useState<SetupStatus | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		getSetupStatus()
			.then((s) => (s.configured ? setStatus(s) : router.replace('/setup')))
			.catch((e) => setError(errorText(e)));
	}, [router]);

	if (!status && !error) return <Loading label="Opening" />;
	return (
		<AuthShell title="Welcome back" subtitle={status?.company ? `Sign in to ${status.company.name} as MD or Admin.` : 'Sign in as MD or Admin.'}>
			{error ? (
				<ErrorNote message={`Cannot reach the server. ${error}`} />
			) : (
				<Suspense>
					<LoginForm company={status!.company} />
				</Suspense>
			)}
		</AuthShell>
	);
}
