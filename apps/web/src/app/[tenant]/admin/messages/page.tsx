'use client';

import { MessageSquareText, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Badge, Button, Card, CardHeader, Empty, ErrorNote, Loading, Modal, PageHeader, StatusBadge, Tabs, useApiData, useToast } from '@/components/ui';
import { useAdmin } from '@/components/admin-context';
import { api, errorText } from '@/lib/api';
import { fmtDateTime, titleCase } from '@/lib/format';

interface Msg {
	id: string;
	channel: 'WHATSAPP' | 'EMAIL';
	templateKey: string;
	recipient: string;
	subject: string | null;
	body: string;
	status: string;
	attempts: number;
	maxAttempts: number;
	lastError: string | null;
	provider: string | null;
	providerMessageId: string | null;
	scheduledFor: string;
	nextAttemptAt: string | null;
	sentAt: string | null;
	deliveredAt: string | null;
	createdAt: string;
}
interface Integrations {
	whatsapp: { configured: boolean; mode: string };
	email: { configured: boolean; host: string | null };
	storage: { driver: string };
	webhookUrl: string;
}

function Inner() {
	const params = useSearchParams();
	const { me, base } = useAdmin();
	const toast = useToast();
	const [status, setStatus] = useState(params.get('status') ?? '');
	const [channel, setChannel] = useState('');
	const [open, setOpen] = useState<Msg | null>(null);
	const { data, error, reload } = useApiData(() => api<Msg[]>(`/admin/messages?${new URLSearchParams({ status, channel })}`), [status, channel]);
	const integ = useApiData(() => (me.isSuper ? api<Integrations>('/admin/integrations') : Promise.resolve(null)), []);

	async function retry(m: Msg) {
		try {
			await api(`/admin/messages/${m.id}/retry`, { method: 'POST' });
			toast('ok', 'Queued for another attempt');
			reload();
		} catch (e) {
			toast('err', errorText(e));
		}
	}

	return (
		<>
			<PageHeader eyebrow="Configuration" title="Messages" description="Every WhatsApp and email the system sends, with retries and delivery receipts. Nothing fails silently." />
			{integ.data && (
				<div className="mb-5 grid gap-3 sm:grid-cols-3">
					<Card className="p-4">
						<div className="text-[12.5px] text-muted">WhatsApp</div>
						<div className="mt-1 flex items-center gap-2 text-[14px] font-medium">
							{integ.data.whatsapp.configured ? <Badge tone="in" dot>Cloud API connected</Badge> : integ.data.whatsapp.mode === 'development-log' ? <Badge tone="warn" dot>Development log only</Badge> : <Badge tone="out" dot>Not configured</Badge>}
						</div>
						<Link href={`${base}/whatsapp`} className="mt-2 inline-block text-[12px] font-medium text-accent hover:underline">{integ.data.whatsapp.configured ? 'Manage WhatsApp settings' : 'Connect WhatsApp →'}</Link>
					</Card>
					<Card className="p-4">
						<div className="text-[12.5px] text-muted">Email (SMTP)</div>
						<div className="mt-1">{integ.data.email.configured ? <Badge tone="in" dot>{integ.data.email.host}</Badge> : <Badge tone="out" dot>Not configured</Badge>}</div>
					</Card>
					<Card className="p-4">
						<div className="text-[12.5px] text-muted">Delivery webhook</div>
						<code className="mt-1 block truncate text-[12px]">{integ.data.webhookUrl}</code>
					</Card>
				</div>
			)}
			<div className="mb-4 flex flex-wrap justify-between gap-3">
				<Tabs value={status} onChange={setStatus} items={[{ value: '', label: 'All' }, { value: 'QUEUED', label: 'Queued' }, { value: 'SENT', label: 'Sent' }, { value: 'DELIVERED', label: 'Delivered' }, { value: 'READ', label: 'Read' }, { value: 'FAILED', label: 'Failed' }]} />
				<Tabs value={channel} onChange={setChannel} items={[{ value: '', label: 'All channels' }, { value: 'WHATSAPP', label: 'WhatsApp' }, { value: 'EMAIL', label: 'Email' }]} />
			</div>
			<Card className="overflow-hidden">
				{error && <div className="p-5"><ErrorNote message={error} /></div>}
				{!data ? (
					<Loading />
				) : data.length === 0 ? (
					<Empty icon={<MessageSquareText className="size-5" />} title="No messages" />
				) : (
					<div className="overflow-x-auto">
						<table className="table-pro">
							<thead><tr><th>Created</th><th>Channel</th><th>Template</th><th>Recipient</th><th>Status</th><th>Attempts</th><th /></tr></thead>
							<tbody>
								{data.map((m) => (
									<tr key={m.id} className="cursor-pointer" onClick={() => setOpen(m)}>
										<td className="text-[13px]">{fmtDateTime(m.createdAt)}</td>
										<td><Badge tone={m.channel === 'WHATSAPP' ? 'in' : 'info'}>{m.channel === 'WHATSAPP' ? 'WhatsApp' : 'Email'}</Badge></td>
										<td className="text-[13px]">{titleCase(m.templateKey)}</td>
										<td className="num text-[13px]">{m.recipient}</td>
										<td>
											<StatusBadge status={m.status} />
											{m.lastError && m.status !== 'SENT' && <div className="mt-1 max-w-[260px] truncate text-[11.5px] text-out">{m.lastError}</div>}
										</td>
										<td className="num">{m.attempts}/{m.maxAttempts}</td>
										<td className="text-right" onClick={(e) => e.stopPropagation()}>
											{m.status === 'FAILED' && <Button size="sm" variant="secondary" onClick={() => retry(m)}><RotateCcw className="size-3.5" /> Retry</Button>}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</Card>
			<Modal open={!!open} onClose={() => setOpen(null)} wide title={open ? titleCase(open.templateKey) : ''} description={open ? `${open.channel} → ${open.recipient}` : ''}>
				{open && (
					<div className="space-y-4 text-[13px]">
						{open.subject && <div><span className="text-muted">Subject: </span>{open.subject}</div>}
						<pre className="rounded-xl bg-surface-2 p-4 font-sans text-[13px] whitespace-pre-wrap">{open.body}</pre>
						<dl className="grid grid-cols-2 gap-3 text-[12.5px]">
							<div><dt className="text-muted">Status</dt><dd><StatusBadge status={open.status} /></dd></div>
							<div><dt className="text-muted">Provider</dt><dd>{open.provider ?? '—'} {open.providerMessageId && <span className="num text-muted">· {open.providerMessageId}</span>}</dd></div>
							<div><dt className="text-muted">Sent</dt><dd>{fmtDateTime(open.sentAt)}</dd></div>
							<div><dt className="text-muted">Delivered</dt><dd>{fmtDateTime(open.deliveredAt)}</dd></div>
							{open.nextAttemptAt && open.status === 'QUEUED' && <div><dt className="text-muted">Next attempt</dt><dd>{fmtDateTime(open.nextAttemptAt)}</dd></div>}
							{open.lastError && <div className="col-span-2"><dt className="text-muted">Last error</dt><dd className="text-out">{open.lastError}</dd></div>}
						</dl>
					</div>
				)}
			</Modal>
		</>
	);
}

export default function MessagesPage() {
	return <Suspense><Inner /></Suspense>;
}
