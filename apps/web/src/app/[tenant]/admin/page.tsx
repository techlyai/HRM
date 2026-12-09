'use client';

import { AlertTriangle, ArrowUpRight, CheckCircle2, Circle, ClipboardCheck, Clock3, LogIn, LogOut, UserX, Users } from 'lucide-react';
import Link from 'next/link';
import { useAdmin } from '@/components/admin-context';
import { Badge, Card, CardHeader, cx, Empty, ErrorNote, Loading, PageHeader, useApiData } from '@/components/ui';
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
				<Icon className={cx('size-4', tone ?? 'text-muted')} strokeWidth={1.8} />
			</div>
			<div className="flex items-end justify-between">
				<span className="num text-[30px] leading-none font-medium tracking-[-0.02em]">{value}</span>
				{sub && <span className="text-[12px] text-muted">{sub}</span>}
				{href && <ArrowUpRight className="size-4 text-muted opacity-0 transition group-hover:opacity-100" />}
			</div>
		</div>
	);
	return <Card className="overflow-hidden">{href ? <Link href={href} className="block h-full hover:bg-surface-2/50">{body}</Link> : body}</Card>;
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
							<div className="h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${pct}%` }} />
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
				{data.map((d) => (
					<div key={d.date} className="flex flex-1 flex-col items-center gap-2" title={`${d.date}: ${d.present} present, ${d.absent} absent, ${d.late} late`}>
						<div className="flex w-full max-w-[38px] flex-1 flex-col justify-end gap-[3px]">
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
			<CardHeader title="Set up your workspace" subtitle="Three steps and your team can start marking attendance from WhatsApp." />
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
			<PageHeader eyebrow={data ? fmtDate(data.date, { weekday: 'long', day: 'numeric', month: 'long' }) : 'Today'} title={`${greeting}, ${me.user.name.split(' ')[0]}`} description="Live attendance across your organisation." />
			<GettingStarted />
			{error && <ErrorNote message={error} />}
			{loading || !data ? (
				<Loading />
			) : (
				<div className="space-y-6">
					<div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
						<Stat label="Total employees" value={data.totals.totalEmployees} icon={Users} href={`${base}/employees`} />
						<Stat label="Present" value={data.totals.present} icon={CheckCircle2} tone="text-in" href={`${base}/attendance`} sub={data.totals.totalEmployees ? `${Math.round((data.totals.present / data.totals.totalEmployees) * 100)}%` : undefined} />
						<Stat label="Absent" value={data.totals.absent} icon={UserX} tone="text-out" href={`${base}/attendance`} sub={data.totals.notStarted ? `${data.totals.notStarted} not started` : undefined} />
						<Stat label="Late arrivals" value={data.totals.late} icon={Clock3} tone="text-warn" href={`${base}/attendance`} />
						<Stat label="Checked in" value={data.totals.checkedIn} icon={LogIn} tone="text-in" />
						<Stat label="Checked out" value={data.totals.checkedOut} icon={LogOut} />
						<Stat label="Pending leave" value={data.totals.pendingLeave} icon={ClipboardCheck} href={`${base}/requests?type=LEAVE`} sub={data.totals.onLeave ? `${data.totals.onLeave} on leave today` : undefined} />
						<Stat label="Permission · Missed punch" value={`${data.totals.pendingPermission} · ${data.totals.pendingMissedPunch}`} icon={ClipboardCheck} href={`${base}/requests`} />
					</div>

					{data.totals.failedMessages24h > 0 && (
						<Link href={`${base}/messages?status=FAILED`} className="flex items-center gap-3 rounded-xl border border-out/20 bg-out-soft px-4 py-3 text-[13.5px] text-out">
							<AlertTriangle className="size-4" /> {data.totals.failedMessages24h} message(s) failed to deliver in the last 24 hours. Review the delivery log.
						</Link>
					)}

					<div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
						<Card>
							<CardHeader title="Last 7 days" subtitle="Present vs absent on working days" />
							<Trend data={data.trend} />
						</Card>
						<Card>
							<CardHeader title="Latest punches" action={<Link href={`${base}/attendance`} className="text-[12.5px] text-muted hover:text-ink">View all</Link>} />
							{data.recent.length === 0 ? (
								<Empty title="No punches yet today" description="Punches from the WhatsApp portal appear here in real time." />
							) : (
								<ul className="divide-y divide-line">
									{data.recent.map((r) => (
										<li key={r.id} className="flex items-center gap-3 px-5 py-3">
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

					<div className="grid gap-6 lg:grid-cols-2">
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
