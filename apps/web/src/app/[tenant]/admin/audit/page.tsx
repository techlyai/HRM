'use client';

import { ScrollText } from 'lucide-react';
import { Fragment, useState } from 'react';
import { useAdmin } from '@/components/admin-context';
import { Card, Empty, ErrorNote, Loading, PageHeader, useApiData } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';

interface Entry {
	id: string;
	actorLabel: string;
	action: string;
	entity: string;
	entityId: string | null;
	before: unknown;
	after: unknown;
	ip: string | null;
	createdAt: string;
}

export default function AuditPage() {
	const { me } = useAdmin();
	const [action, setAction] = useState('');
	const [open, setOpen] = useState<string | null>(null);
	const { data, error } = useApiData(() => (me.isSuper ? api<Entry[]>(`/admin/audit?${new URLSearchParams({ action, limit: '500' })}`) : Promise.resolve([])), [action]);
	if (!me.isSuper) return <ErrorNote message="Only the MD (Super Admin) can view the audit log." />;
	return (
		<>
			<PageHeader eyebrow="Configuration" title="Audit log" description="An append-only record of every administrative action. Entries cannot be edited or deleted, even by the database user." />
			<Card className="overflow-hidden">
				<div className="border-b border-line px-5 py-3.5">
					<input className="input max-w-sm" placeholder="Filter by action, e.g. employee, settings, punch" value={action} onChange={(e) => setAction(e.target.value)} />
				</div>
				{error && <div className="p-5"><ErrorNote message={error} /></div>}
				{!data ? (
					<Loading />
				) : data.length === 0 ? (
					<Empty icon={<ScrollText className="size-5" />} title="No entries" />
				) : (
					<div className="overflow-x-auto">
						<table className="table-pro">
							<thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>IP</th></tr></thead>
							<tbody>
								{data.map((e) => (
									<Fragment key={e.id}>
										<tr className="cursor-pointer" onClick={() => setOpen(open === e.id ? null : e.id)}>
											<td className="text-[13px] whitespace-nowrap">{fmtDateTime(e.createdAt)}</td>
											<td>{e.actorLabel}</td>
											<td><code className="rounded bg-surface-2 px-1.5 py-0.5 text-[12px]">{e.action}</code></td>
											<td className="text-[12.5px] text-muted">{e.entity}{e.entityId && <span className="num"> · {e.entityId.slice(0, 8)}</span>}</td>
											<td className="num text-[12.5px] text-muted">{e.ip ?? '—'}</td>
										</tr>
										{open === e.id && (
											<tr>
												<td colSpan={5} className="bg-surface-2/50">
													<div className="grid gap-3 md:grid-cols-2">
														{(['before', 'after'] as const).map((k) => (
															<div key={k}>
																<div className="eyebrow mb-1">{k}</div>
																<pre className="max-h-64 overflow-auto rounded-lg bg-surface p-3 text-[11.5px]">{e[k] == null ? '—' : JSON.stringify(e[k], null, 2)}</pre>
															</div>
														))}
													</div>
												</td>
											</tr>
										)}
									</Fragment>
								))}
							</tbody>
						</table>
					</div>
				)}
			</Card>
		</>
	);
}
