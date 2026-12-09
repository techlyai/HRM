'use client';

import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { Button, ErrorNote, Field } from '@/components/ui';
import { api, errorText } from '@/lib/api';

const ZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Kathmandu', 'Asia/Dhaka', 'Asia/Colombo', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Australia/Sydney', 'Africa/Nairobi', 'UTC'];

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export default function RegisterPage() {
	const router = useRouter();
	const [f, setF] = useState({ businessName: '', slug: '', timezone: 'Asia/Kolkata', employeeCodePrefix: 'EMP', adminName: '', email: '', password: '' });
	const [slugTouched, setSlugTouched] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		try {
			const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
			if (tz) setF((x) => ({ ...x, timezone: tz }));
		} catch {}
	}, []);

	const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
		const v = e.target.value;
		setF((x) => ({ ...x, [k]: v, ...(k === 'businessName' && !slugTouched ? { slug: slugify(v) } : {}) }));
	};

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			const r = await api<{ tenant: { slug: string } }>('/public/register', { body: f });
			router.push(`/${r.tenant.slug}/admin?welcome=1`);
		} catch (err) {
			setError(errorText(err));
			setBusy(false);
		}
	}

	const zones = ZONES.includes(f.timezone) ? ZONES : [f.timezone, ...ZONES];

	return (
		<AuthShell title="Register your business" subtitle="Create a private workspace. You will be its MD (Super Admin).">
			<form onSubmit={submit} className="space-y-4">
				<Field label="Business name">
					<input className="input" required value={f.businessName} onChange={set('businessName')} placeholder="Acme Industries Pvt Ltd" autoFocus />
				</Field>
				<Field label="Workspace address" hint="Your team signs in here. Lowercase letters, numbers and hyphens.">
					<div className="flex items-center rounded-lg border border-line bg-surface focus-within:ring-4 focus-within:ring-[var(--ring)]">
						<span className="pl-3 text-[13px] text-muted">yourdomain/</span>
						<input
							className="h-10 w-full bg-transparent pr-3 text-[14px] outline-none"
							required
							value={f.slug}
							onChange={(e) => {
								setSlugTouched(true);
								setF((x) => ({ ...x, slug: slugify(e.target.value) }));
							}}
							placeholder="acme"
						/>
					</div>
				</Field>
				<div className="grid grid-cols-[1fr_120px] gap-3">
					<Field label="Timezone">
						<select className="input" value={f.timezone} onChange={set('timezone')}>
							{zones.map((z) => (
								<option key={z}>{z}</option>
							))}
						</select>
					</Field>
					<Field label="Code prefix" hint="e.g. EMP0001">
						<input className="input uppercase" maxLength={6} value={f.employeeCodePrefix} onChange={set('employeeCodePrefix')} />
					</Field>
				</div>
				<div className="my-2 h-px bg-line" />
				<Field label="Your name">
					<input className="input" required value={f.adminName} onChange={set('adminName')} autoComplete="name" />
				</Field>
				<Field label="Work email">
					<input className="input" type="email" required value={f.email} onChange={set('email')} autoComplete="email" />
				</Field>
				<Field label="Password" hint="At least 10 characters with a letter and a number.">
					<input className="input" type="password" required minLength={10} value={f.password} onChange={set('password')} autoComplete="new-password" />
				</Field>
				{error && <ErrorNote message={error} />}
				<Button type="submit" loading={busy} className="h-11 w-full">
					Create workspace <ArrowRight className="size-4" />
				</Button>
				<p className="text-center text-[13px] text-muted">
					Already registered? <Link href="/login" className="font-medium text-ink underline-offset-4 hover:underline">Sign in</Link>
				</p>
			</form>
		</AuthShell>
	);
}
