'use client';

import { AlertTriangle, ArrowUpRight, CheckCircle2, Circle, ClipboardCheck, Clock3, LogIn, LogOut, UserPlus, UserX, Users } from 'lucide-react';
import Link from 'next/link';
import { useAdmin } from '@/components/admin-context';
import { Badge, Card, CardHeader, cx, Empty, ErrorNote, Loading, PageHeader, useApiData } from '@/components/ui';
import { CountUp, useNow } from '@/components/motion';
import { api } from '@/lib/api';
import { fmtDate, fmtTime } from '@/lib/format';

interface Dashboard {
	date: string;
	timezone: string;
	totals: Record<string, number>;
	departments: { name: string; expected: number; present: number }[];
	locations: { name: string; expected: number; present: number }[];
	trend: { date: string; present: number; absent: number; late: number }[];
	recent: { id: string; type: 'IN' | 'OUT'; accepted: boolean; reason: string | null; confidence: number; at: string; employee: string; code: string }[];
}

function Stat({ label, value, icon: Icon, tone, href, sub }: { label: string; value: number | string; icon: typeof Users; tone?: string; href?: string; sub?: string }) {
	const body = (
		<div className="group flex h-full flex-col justify-between gap-6 p-5">
			<div className="flex items-center justify-between">
				<span className="text-[12.5px] font-medium text-muted">{label}</span>
				<span className={cx('grid size-8 place-items-center rounded-lg bg-surface-2 transition group-hover:scale-110', tone ?? 'text-muted')}>
					<Icon className="size-4" strokeWidth={1.9} />
				</span>
			</div>
			<div className="flex items-end justify-between">
				<span className="num text-[30px] leading-none font-medium tracking-[-0.02em]">{typeof value === 'number' ? <CountUp value={value} /> : value}</span>
				{sub && <span className="text-[12px] text-muted">{sub}</span>}
				{href && <ArrowUpRight className="size-4 text-muted opacity-0 transition group-hover:opacity-100" />}
			</div>
		</div>
	);
	return <Card className="lift overflow-hidden">{href ? <Link href={href} className="block h-full hover:bg-surface-2/50">{body}</Link> : body}</Card>;
}

function Bars({ rows }: { rows: { name: string; expected: number; present: number }[] }) {
	if (!rows.length) return <Empty title="No data yet" description="Assign employees to departments and locations to see this." />;
	return (
		<div className="space-y-4 px-5 py-5">
			{rows.slice(0, 8).map((r) => {
				const pct = r.expected ? Math.round((r.present / r.expected) * 100) : 0;
				return (
					<div key={r.name}>
						<div className="mb-1.5 flex items-baseline justify-between text-[13px]">
							<span className="font-medium">{r.name}</span>
							<span className="num text-muted">
								{r.present}/{r.expected} · <span className="text-ink">{pct}%</span>
							</span>
						</div>
						<div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
							<div className="grow-x h-full rounded-full bg-gradient-to-r from-accent to-in" style={{ width: `${pct}%` }} />
						</div>
					</div>
				);
			})}
		</div>
	);
}

function Trend({ data }: { data: Dashboard['trend'] }) {
	const max = Math.max(1, ...data.map((d) => d.present + d.absent));
	return (
		<div className="px-5 pt-6 pb-5">
			<div className="flex h-40 items-end gap-3">
				{data.map((d, i) => (
					<div key={d.date} className="group flex flex-1 flex-col items-center gap-2" title={`${d.date}: ${d.present} present, ${d.absent} absent, ${d.late} late`}>
						<span className="num text-[11px] text-muted opacity-0 transition group-hover:opacity-100">{d.present}</span>
						<div className="grow-y flex w-full max-w-[38px] flex-1 flex-col justify-end gap-[3px] transition group-hover:brightness-110" style={{ animationDelay: `${i * 70}ms` }}>
							<div className="rounded-[4px] bg-out/25" style={{ height: Math.round((d.absent / max) * 136), minHeight: d.absent ? 4 : 0 }} />
							<div className="rounded-[4px] bg-accent" style={{ height: Math.round((d.present / max) * 136), minHeight: d.present ? 4 : 0 }} />
						</div>
						<span className="text-[11px] text-muted">{fmtDate(d.date, { weekday: 'short' })}</span>
					</div>
				))}
			</div>
			<div className="mt-4 flex gap-4 text-[12px] text-muted">
				<span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-accent" />Present</span>
				<span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-out/25" />Absent</span>
			</div>
		</div>
	);
}

function Hero({ data, name, greeting }: { data: Dashboard; name: string; greeting: string }) {
	const now = useNow();
	const t = data.totals;
	const pct = t.totalEmployees ? Math.round((t.present / t.totalEmployees) * 100) : 0;
	const r = 34;
	const c = 2 * Math.PI * r;
	const clock = now.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true, timeZone: data.timezone });
	return (
		<div className="rise relative mb-6 overflow-hidden rounded-[24px] bg-gradient-to-br from-[#123c2c] via-[#1b4d3a] to-[#0f2f23] p-6 text-white shadow-xl shadow-accent/10 sm:p-7">
			<div className="drift pointer-events-none absolute -top-24 -right-16 size-72 rounded-full bg-[#7fe0b0]/15 blur-3xl" />
			<div className="drift pointer-events-none absolute -bottom-28 left-1/3 size-64 rounded-full bg-[#d4a95a]/15 blur-3xl" style={{ animationDelay: '-4s' }} />
			<div className="relative flex flex-wrap items-center gap-6">
				<div className="min-w-0 flex-1">
					<div className="flex items-center gap-2 text-[12px] font-semibold tracking-[0.1em] text-white/60 uppercase">
						<span className="live-dot size-2 rounded-full bg-[#7fe0b0]" /> Live · {fmtDate(data.date, { weekday: 'long', day: 'numeric', month: 'long' })}
					</div>
					<h1 className="mt-2 text-[26px] leading-tight font-semibold tracking-[-0.01em] sm:text-[30px]">{greeting}, {name}</h1>
					<div className="num mt-1 text-[15px] text-white/70" suppressHydrationWarning>{clock}</div>
					<div className="mt-4 flex flex-wrap gap-2 text-[12.5px]">
						<span className="rounded-full bg-white/10 px-3 py-1"><CountUp value={t.checkedIn} /> checked in</span>
						<span className="rounded-full bg-white/10 px-3 py-1"><CountUp value={t.late} /> late</span>
						<span className="rounded-full bg-white/10 px-3 py-1"><CountUp value={t.absent} /> absent</span>
					</div>
				</div>
				<div className="relative grid size-[104px] shrink-0 place-items-center">
					<svg viewBox="0 0 80 80" className="absolute inset-0 -rotate-90">
						<circle cx="40" cy="40" r={r} fill="none" strokeWidth="7" stroke="rgb(255 255 255 / 0.12)" />
						<circle cx="40" cy="40" r={r} fill="none" strokeWidth="7" strokeLinecap="round" stroke="#7fe0b0" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} style={{ transition: 'stroke-dashoffset 1.1s cubic-bezier(.2,.7,.2,1)' }} />
					</svg>
					<div className="text-center">
						<div className="num text-[24px] leading-none font-semibold"><CountUp value={pct} />%</div>
						<div className="mt-1 text-[10.5px] text-white/60">present</div>
					</div>
				</div>
			</div>
		</div>
	);
}

function GettingStarted() {
	const { base, me } = useAdmin();
	const { data } = useApiData(() => api<{ locations: unknown[]; departments: unknown[] }>('/admin/org/reference'), []);
	const emps = useApiData(() => api<{ total: number }>('/admin/employees?pageSize=5'), []);
	if (!data || !emps.data || !me.isSuper) return null;
	const steps = [
		{ done: data.locations.length > 0, label: 'Add an office location with its geofence', href: `${base}/locations` },
		{ done: data.departments.length > 0, label: 'Create departments and review shifts', href: `${base}/organization` },
		{ done: emps.data.total > 0, label: 'Onboard your first employee', href: `${base}/employees/new` },
	];
	if (steps.every((s) => s.done)) return null;
	return (
		<Card className="mb-6">
			<CardHeader title="Getting started" subtitle="Three steps and your team can start marking attendance from WhatsApp." />
			<div className="grid gap-px bg-line sm:grid-cols-3">
				{steps.map((s, i) => (
					<Link key={i} href={s.href} className="flex items-center gap-3 bg-surface px-5 py-4 text-[13.5px] hover:bg-surface-2/60">
						{s.done ? <CheckCircle2 className="size-5 text-in" /> : <Circle className="size-5 text-line-strong" />}
						<span className={cx(s.done && 'text-muted line-through')}>{s.label}</span>
					</Link>
				))}
			</div>
		</Card>
	);
}

export default function DashboardPage() {
	const { can, base, me } = useAdmin();
	const allowed = can('dashboard.view');
	const { data, error, loading } = useApiData(() => (allowed ? api<Dashboard>('/admin/dashboard') : Promise.resolve(null)), [allowed]);
	const greeting = (() => {
		const h = new Date().getHours();
		return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
	})();

	if (!allowed) {
		return (
			<>
				<PageHeader eyebrow={me.tenant.name} title={`${greeting}, ${me.user.name.split(' ')[0]}`} description="Your access is limited to the areas in the menu." />
			</>
		);
	}

	return (
		<>
			{data ? <Hero data={data} name={me.user.name.split(' ')[0]} greeting={greeting} /> : <PageHeader eyebrow="Today" title={`${greeting}, ${me.user.name.split(' ')[0]}`} description="Live attendance across your organisation." />}
			<GettingStarted />
			{error && <ErrorNote message={error} />}
			{loading || !data ? (
				<Loading />
			) : (
				<div className="space-y-6">
					<div className="rise flex flex-wrap gap-2">
						{can('employees.create') && <Link href={`${base}/employees/new`} className="btn btn-secondary btn-sm lift"><UserPlus className="size-4" /> Add employee</Link>}
						<Link href={`${base}/attendance`} className="btn btn-secondary btn-sm lift"><Clock3 className="size-4" /> Attendance</Link>
						<Link href={`${base}/requests`} className="btn btn-secondary btn-sm lift"><ClipboardCheck className="size-4" /> Requests</Link>
					</div>
					<div className="stagger grid grid-cols-2 gap-4 lg:grid-cols-4">
						<Stat label="Total employees" value={data.totals.totalEmployees} icon={Users} href={`${base}/employees`} />
						<Stat label="Present" value={data.totals.present} icon={CheckCircle2} tone="text-in" href={`${base}/attendance`} sub={data.totals.totalEmployees ? `${Math.round((data.totals.present / data.totals.totalEmployees) * 100)}%` : undefined} />
						<Stat label="Absent" value={data.totals.absent} icon={UserX} tone="text-out" href={`${base}/attendance`} sub={data.totals.notStarted ? `${data.totals.notStarted} not started` : undefined} />
						<Stat label="Late arrivals" value={data.totals.late} icon={Clock3} tone="text-warn" href={`${base}/attendance`} />
						<Stat label="Checked in" value={data.totals.checkedIn} icon={LogIn} tone="text-in" />
						<Stat label="Checked out" value={data.totals.checkedOut} icon={LogOut} />
						<Stat label="Pending leave" value={data.totals.pendingLeave} icon={ClipboardCheck} href={`${base}/requests?type=LEAVE`} sub={data.totals.onLeave ? `${data.totals.onLeave} on leave today` : undefined} />
						<Stat label="Permission · Missed punch · Week off" value={`${data.totals.pendingPermission} · ${data.totals.pendingMissedPunch} · ${data.totals.pendingWeekOff ?? 0}`} icon={ClipboardCheck} href={`${base}/requests`} />
					</div>

					{data.totals.failedMessages24h > 0 && (
						<Link href={`${base}/messages?status=FAILED`} className="flex items-center gap-3 rounded-xl border border-out/20 bg-out-soft px-4 py-3 text-[13.5px] text-out">
							<AlertTriangle className="size-4" /> {data.totals.failedMessages24h} message(s) failed to deliver in the last 24 hours. Review the delivery log.
						</Link>
					)}

					<div className="stagger grid gap-6 lg:grid-cols-[1.4fr_1fr]">
						<Card>
							<CardHeader title="Last 7 days" subtitle="Present vs absent on working days" />
							<Trend data={data.trend} />
						</Card>
						<Card>
							<CardHeader title={<span className="flex items-center gap-2"><span className="live-dot size-2 rounded-full bg-in" />Latest punches</span>} action={<Link href={`${base}/attendance`} className="text-[12.5px] text-muted hover:text-ink">View all</Link>} />
							{data.recent.length === 0 ? (
								<Empty title="No punches yet today" description="Punches from the WhatsApp portal appear here in real time." />
							) : (
								<ul className="stagger divide-y divide-line">
									{data.recent.map((r) => (
										<li key={r.id} className="flex items-center gap-3 px-5 py-3 transition hover:bg-surface-2/50">
											<span className={cx('grid size-8 place-items-center rounded-full text-[11px] font-semibold', r.type === 'IN' ? 'bg-in-soft text-in' : 'bg-surface-2 text-ink-2')}>{r.type}</span>
											<div className="min-w-0 flex-1">
												<div className="truncate text-[13.5px] font-medium">{r.employee}</div>
												<div className="truncate text-[12px] text-muted">{r.accepted ? `${r.code} · confidence ${r.confidence}` : r.reason}</div>
											</div>
											<div className="text-right">
												<div className="num text-[12.5px]">{fmtTime(r.at, data.timezone)}</div>
												{!r.accepted && <Badge tone="out">Rejected</Badge>}
											</div>
										</li>
									))}
								</ul>
							)}
						</Card>
					</div>

					<div className="stagger grid gap-6 lg:grid-cols-2">
						<Card>
							<CardHeader title="Department attendance" subtitle="Today" />
							<Bars rows={data.departments} />
						</Card>
						<Card>
							<CardHeader title="Location attendance" subtitle="Today" />
							<Bars rows={data.locations} />
						</Card>
					</div>
				</div>
			)}
		</>
	);
}
