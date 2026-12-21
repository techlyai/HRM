'use client';

import { Check, ClipboardCheck, X } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Badge, Button, Card, Empty, ErrorNote, Field, Loading, Modal, PageHeader, StatusBadge, Tabs, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { fmtDate, fmtDateTime, titleCase } from '@/lib/format';

interface Req {
	id: string;
	type: 'LEAVE' | 'PERMISSION' | 'MISSED_PUNCH' | 'WEEK_OFF';
	status: string;
	fromDate: string;
	toDate: string;
	fromTime: string | null;
	toTime: string | null;
	punchType: string | null;
	days: number | null;
	minutes: number | null;
	reason: string | null;
	extraFields: Record<string, string | number>;
	currentStep: number;
	steps: string[];
	canAct: boolean;
	createdAt: string;
	leaveType: { name: string; code: string } | null;
	employee: { employeeCode: string; firstName: string; lastName: string | null; department: { name: string } | null };
	actions: { id: string; action: string; note: string | null; createdAt: string; step: number }[];
}

const TYPE_LABEL = { LEAVE: 'Leave', PERMISSION: 'Permission', MISSED_PUNCH: 'Missed punch', WEEK_OFF: 'Week off' };

function period(r: Req) {
	const from = r.fromDate.slice(0, 10);
	const to = r.toDate.slice(0, 10);
	if (r.type === 'PERMISSION') return `${fmtDate(from)} · ${r.fromTime}–${r.toTime} (${r.minutes}m)`;
	if (r.type === 'MISSED_PUNCH') return `${fmtDate(from)} · ${r.punchType} at ${r.fromTime}`;
	if (r.type === 'WEEK_OFF') return `${fmtDate(from, { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' })} · Week off`;
	return `${fmtDate(from)}${from !== to ? ` – ${fmtDate(to)}` : ''} · ${r.days} day${r.days === 1 ? '' : 's'}`;
}

function RequestsInner() {
	const params = useSearchParams();
	const toast = useToast();
	const [view, setView] = useState<'mine' | 'PENDING' | 'ALL'>('mine');
	const [type, setType] = useState(params.get('type') ?? '');
	const [deciding, setDeciding] = useState<{ r: Req; action: 'APPROVE' | 'REJECT' } | null>(null);
	const q = new URLSearchParams({ type, ...(view === 'mine' ? { status: 'PENDING', mine: '1' } : view === 'PENDING' ? { status: 'PENDING' } : {}) });
	const { data, error, loading, reload } = useApiData(() => api<Req[]>(`/admin/requests?${q}`), [view, type]);

	return (
		<>
			<PageHeader eyebrow="People" title="Requests" description="Leave, permission, missed punch and week off requests move through the approval steps configured by the MD." />
			<div className="mb-4 flex flex-wrap items-center justify-between gap-3">
				<Tabs value={view} onChange={setView} items={[{ value: 'mine', label: 'Awaiting me' }, { value: 'PENDING', label: 'All pending' }, { value: 'ALL', label: 'History' }]} />
				<Tabs value={type} onChange={setType} items={[{ value: '', label: 'All types' }, { value: 'LEAVE', label: 'Leave' }, { value: 'PERMISSION', label: 'Permission' }, { value: 'MISSED_PUNCH', label: 'Missed punch' }, { value: 'WEEK_OFF', label: 'Week off' }]} />
			</div>
			{error && <ErrorNote message={error} />}
			{loading && !data ? (
				<Loading />
			) : !data?.length ? (
				<Card><Empty icon={<ClipboardCheck className="size-5" />} title={view === 'mine' ? 'Nothing waiting for you' : 'No requests'} description="New requests from the employee portal appear here." /></Card>
			) : (
				<div className="grid gap-3">
					{data.map((r) => (
						<Card key={r.id} className="p-5">
							<div className="flex flex-wrap items-start gap-4">
								<div className="min-w-0 flex-1">
									<div className="flex flex-wrap items-center gap-2">
										<Badge tone="accent">{TYPE_LABEL[r.type]}{r.leaveType ? ` · ${r.leaveType.code}` : ''}</Badge>
										<StatusBadge status={r.status} />
										{r.status === 'PENDING' && r.steps.length > 1 && <span className="text-[12px] text-muted">Step {r.currentStep + 1} of {r.steps.length}: {titleCase(r.steps[r.currentStep] ?? '')}</span>}
									</div>
									<div className="mt-2.5 text-[15px] font-semibold">
										{r.employee.firstName} {r.employee.lastName ?? ''} <span className="num ml-1 text-[12.5px] font-normal text-muted">{r.employee.employeeCode}{r.employee.department ? ` · ${r.employee.department.name}` : ''}</span>
									</div>
									<div className="mt-1 text-[13.5px]">{period(r)}</div>
									{r.reason && <p className="mt-2 max-w-2xl text-[13.5px] text-ink-2">“{r.reason}”</p>}
									{Object.keys(r.extraFields ?? {}).length > 0 && (
										<dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px]">
											{Object.entries(r.extraFields).map(([k, v]) => (
												<div key={k}><dt className="inline text-muted">{titleCase(k)}: </dt><dd className="inline">{String(v)}</dd></div>
											))}
										</dl>
									)}
									<div className="mt-3 text-[12px] text-muted">
										Submitted {fmtDateTime(r.createdAt)}
										{r.actions.filter((a) => a.action !== 'SUBMITTED').map((a) => ` · ${titleCase(a.action)} ${fmtDateTime(a.createdAt)}${a.note ? ` (“${a.note}”)` : ''}`).join('')}
									</div>
								</div>
								{r.canAct && (
									<div className="flex gap-2">
										<Button variant="secondary" onClick={() => setDeciding({ r, action: 'REJECT' })}><X className="size-4" /> Reject</Button>
										<Button onClick={() => setDeciding({ r, action: 'APPROVE' })}><Check className="size-4" /> Approve</Button>
									</div>
								)}
							</div>
						</Card>
					))}
				</div>
			)}
			{deciding && (
				<DecisionModal
					r={deciding.r}
					action={deciding.action}
					onClose={() => setDeciding(null)}
					onDone={(status) => (setDeciding(null), reload(), toast('ok', status === 'PENDING' ? 'Approved and sent to the next step' : `Request ${status.toLowerCase()}`))}
				/>
			)}
		</>
	);
}

function DecisionModal({ r, action, onClose, onDone }: { r: Req; action: 'APPROVE' | 'REJECT'; onClose: () => void; onDone: (status: string) => void }) {
	const [note, setNote] = useState('');
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	async function go() {
		setBusy(true);
		setErr(null);
		try {
			const res = await api<{ status: string }>(`/admin/requests/${r.id}/decision`, { body: { action, note: note || undefined } });
			onDone(res.status);
		} catch (e) {
			setErr(errorText(e));
		} finally {
			setBusy(false);
		}
	}
	return (
		<Modal
			open
			onClose={onClose}
			title={`${action === 'APPROVE' ? 'Approve' : 'Reject'} ${TYPE_LABEL[r.type].toLowerCase()} request`}
			description={`${r.employee.firstName} ${r.employee.lastName ?? ''} · ${period(r)}`}
			footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant={action === 'APPROVE' ? 'primary' : 'danger'} onClick={go} loading={busy}>{action === 'APPROVE' ? 'Approve' : 'Reject'}</Button></>}
		>
			<div className="space-y-4">
				{r.type === 'MISSED_PUNCH' && action === 'APPROVE' && <p className="text-[13px] text-muted">Approval adds the punch to the attendance ledger and recalculates the day.</p>}
				{r.type === 'WEEK_OFF' && action === 'APPROVE' && <p className="text-[13px] text-muted">Approval marks this day as a week off in attendance and reports, instead of absent.</p>}
				<Field label="Note to employee (optional)"><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
				{err && <ErrorNote message={err} />}
			</div>
		</Modal>
	);
}

export default function RequestsPage() {
	return (
		<Suspense>
			<RequestsInner />
		</Suspense>
	);
}
