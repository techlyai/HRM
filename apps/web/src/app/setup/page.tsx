'use client';

import { ArrowRight } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { Button, ErrorNote, Field, Loading } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { getSetupStatus } from '@/lib/setup';
import { PasswordInput } from '@/components/password-input';

const ZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Kathmandu', 'Asia/Dhaka', 'Asia/Colombo', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Australia/Sydney', 'Africa/Nairobi', 'UTC'];

/** One-time setup: creates the company and the MD (Super Admin). Unavailable once done. */
export default function SetupPage() {
	const router = useRouter();
	const [ready, setReady] = useState(false);
	const [f, setF] = useState({ companyName: '', timezone: 'Asia/Kolkata', employeeCodePrefix: 'EMP', adminName: '', email: '', password: '' });
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		try {
			const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
			if (tz) setF((x) => ({ ...x, timezone: tz }));
		} catch {}
		getSetupStatus()
			.then((s) => (s.configured ? router.replace('/login') : setReady(true)))
			.catch((e) => {
				setError(errorText(e));
				setReady(true);
			});
	}, [router]);

	const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			const r = await api<{ tenant: { slug: string } }>('/public/setup', { body: f });
			router.push(`/${r.tenant.slug}/admin?welcome=1`);
		} catch (err) {
			setError(errorText(err));
			setBusy(false);
		}
	}

	if (!ready) return <Loading label="Checking setup" />;
	const zones = ZONES.includes(f.timezone) ? ZONES : [f.timezone, ...ZONES];

	return (
		<AuthShell title="Set up your company" subtitle="This is done once. The account you create here is the MD (Super Admin), who controls every other admin.">
			<form onSubmit={submit} className="space-y-4">
				<Field label="Company name">
					<input className="input" required minLength={2} value={f.companyName} onChange={set('companyName')} placeholder="Acme Industries Pvt Ltd" autoFocus />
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
				<Field label="MD name">
					<input className="input" required value={f.adminName} onChange={set('adminName')} autoComplete="name" />
				</Field>
				<Field label="MD email">
					<input className="input" type="email" required value={f.email} onChange={set('email')} autoComplete="email" />
				</Field>
				<Field label="Password" hint="At least 10 characters with a letter and a number.">
					<PasswordInput className="input" required minLength={10} value={f.password} onChange={set('password')} autoComplete="new-password" />
				</Field>
				{error && <ErrorNote message={error} />}
				<Button type="submit" loading={busy} className="h-11 w-full">
					Create company <ArrowRight className="size-4" />
				</Button>
			</form>
		</AuthShell>
	);
}
