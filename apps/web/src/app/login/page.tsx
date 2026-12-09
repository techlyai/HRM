'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useEffect, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { Button, cx, ErrorNote, Field, Loading } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { getSetupStatus, SetupStatus } from '@/lib/setup';

function AdminForm() {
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
		</form>
	);
}

function EmployeeForm({ slug }: { slug: string }) {
	const router = useRouter();
	const [code, setCode] = useState('');
	const [password, setPassword] = useState('');
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		try {
			const saved = localStorage.getItem(`hrm-code-${slug}`);
			if (saved) setCode(saved);
		} catch {}
	}, [slug]);

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		const employeeCode = code.trim().toUpperCase();
		try {
			await api('/public/portal/login', { body: { slug, employeeCode, password } });
			try {
				localStorage.setItem(`hrm-code-${slug}`, employeeCode);
			} catch {}
			router.push(`/${slug}/portal`);
		} catch (err) {
			setError(errorText(err));
			setBusy(false);
		}
	}

	return (
		<form onSubmit={submit} className="space-y-4">
			<Field label="Employee code" hint="Printed on your welcome message, e.g. EMP0001.">
				<input className="input num uppercase" required value={code} onChange={(e) => setCode(e.target.value)} autoComplete="username" placeholder="EMP0001" autoFocus />
			</Field>
			<Field label="Password">
				<input className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
			</Field>
			{error && <ErrorNote message={error} />}
			<Button type="submit" loading={busy} className="h-11 w-full">
				Open my portal
			</Button>
			<p className="text-center text-[12.5px] text-muted">On shift days you also get a one-time attendance link on WhatsApp.</p>
		</form>
	);
}

export default function LoginPage() {
	const router = useRouter();
	const [status, setStatus] = useState<SetupStatus | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [mode, setMode] = useState<'admin' | 'employee'>('admin');

	useEffect(() => {
		if (new URLSearchParams(window.location.search).get('as') === 'employee') setMode('employee');
		getSetupStatus()
			.then((s) => (s.configured ? setStatus(s) : router.replace('/setup')))
			.catch((e) => setError(errorText(e)));
	}, [router]);

	if (!status && !error) return <Loading label="Opening" />;
	const company = status?.company;
	return (
		<AuthShell
			title="Welcome back"
			subtitle={company ? `Sign in to ${company.name}.` : undefined}
		>
			{error || !company ? (
				<ErrorNote message={`Cannot reach the server. ${error ?? ''}`} />
			) : (
				<>
					<div role="tablist" className="mb-6 grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1">
						{(
							[
								['admin', 'Admin', 'MD or manager'],
								['employee', 'Employee', 'Attendance & requests'],
							] as const
						).map(([key, label, sub]) => (
							<button
								key={key}
								role="tab"
								aria-selected={mode === key}
								onClick={() => setMode(key)}
								className={cx('rounded-lg px-3 py-2 text-left transition', mode === key ? 'bg-surface shadow-sm ring-1 ring-line' : 'bg-transparent opacity-80 hover:opacity-100')}
							>
								<div className={cx('text-[13.5px] font-semibold', mode === key ? 'text-ink' : 'text-muted')}>{label}</div>
								<div className="text-[11.5px] text-muted">{sub}</div>
							</button>
						))}
					</div>
					<Suspense>{mode === 'admin' ? <AdminForm /> : <EmployeeForm slug={company.slug} />}</Suspense>
				</>
			)}
		</AuthShell>
	);
}
