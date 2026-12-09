'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { Button, ErrorNote, Field } from '@/components/ui';
import { api, errorText } from '@/lib/api';

function LoginForm() {
	const router = useRouter();
	const params = useSearchParams();
	const [f, setF] = useState({ slug: params.get('workspace') ?? '', email: '', password: '' });
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			const r = await api<{ tenant: { slug: string } }>('/public/login', { body: f });
			router.push(params.get('next') ?? `/${r.tenant.slug}/admin`);
		} catch (err) {
			setError(errorText(err));
			setBusy(false);
		}
	}

	return (
		<form onSubmit={submit} className="space-y-4">
			<Field label="Workspace">
				<input className="input" required value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase().trim() })} placeholder="acme" autoFocus={!f.slug} />
			</Field>
			<Field label="Email">
				<input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" autoFocus={!!f.slug} />
			</Field>
			<Field label="Password">
				<input className="input" type="password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="current-password" />
			</Field>
			{error && <ErrorNote message={error} />}
			<Button type="submit" loading={busy} className="h-11 w-full">
				Sign in
			</Button>
			<div className="flex justify-between text-[13px] text-muted">
				<Link href="/register" className="hover:text-ink">Register a business</Link>
				{f.slug && (
					<Link href={`/${f.slug}/portal`} className="hover:text-ink">
						Employee portal →
					</Link>
				)}
			</div>
		</form>
	);
}

export default function LoginPage() {
	return (
		<AuthShell title="Welcome back" subtitle="Sign in to your workspace as MD or Manager.">
			<Suspense>
				<LoginForm />
			</Suspense>
		</AuthShell>
	);
}
