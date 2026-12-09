'use client';

import { Copy, KeyRound, Plus, ShieldCheck, UserCog } from 'lucide-react';
import { useState } from 'react';
import { useAdmin } from '@/components/admin-context';
import { Badge, Button, Card, CardHeader, cx, ErrorNote, Field, Loading, Modal, PageHeader, Toggle, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { fmtDateTime, initials, titleCase } from '@/lib/format';

interface AdminUser {
	id: string;
	name: string;
	email: string;
	role: 'SUPER_ADMIN' | 'ADMIN';
	isActive: boolean;
	lastLoginAt?: string | null;
	createdAt: string;
	permissions: string[];
	employee: { employeeCode: string; firstName: string } | null;
}
interface Perm {
	key: string;
	label: string;
	group: string;
}

function PermissionGrid({ catalog, value, onChange, disabled }: { catalog: Perm[]; value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
	const groups = [...new Set(catalog.map((p) => p.group))];
	return (
		<div className="grid gap-4 sm:grid-cols-2">
			{groups.map((g) => (
				<div key={g} className="rounded-xl border border-line p-3.5">
					<div className="eyebrow mb-2">{titleCase(g)}</div>
					<div className="space-y-2">
						{catalog.filter((p) => p.group === g).map((p) => (
							<label key={p.key} className={cx('flex items-start gap-2.5 text-[13px]', disabled ? 'opacity-70' : 'cursor-pointer')}>
								<input type="checkbox" className="mt-0.5 accent-[var(--color-accent)]" disabled={disabled} checked={value.includes(p.key)} onChange={(e) => onChange(e.target.checked ? [...value, p.key] : value.filter((x) => x !== p.key))} />
								{p.label}
							</label>
						))}
					</div>
				</div>
			))}
		</div>
	);
}

export default function AdminsPage() {
	const { me } = useAdmin();
	const toast = useToast();
	const catalog = useApiData(() => api<Perm[]>('/admin/admins/catalog'), []);
	const { data, error, reload } = useApiData(() => api<AdminUser[]>('/admin/admins'), []);
	const [creating, setCreating] = useState(false);
	const [selected, setSelected] = useState<AdminUser | null>(null);
	const [secret, setSecret] = useState<{ email: string; password: string } | null>(null);

	if (!me.isSuper) return <ErrorNote message="Only the MD (Super Admin) can manage admins." />;
	if (error) return <ErrorNote message={error} />;
	if (!data || !catalog.data) return <Loading />;

	return (
		<>
			<PageHeader
				eyebrow="Configuration"
				title="Admins & access"
				description="Managers and admins see only what you grant them. Changes apply instantly, and every change is audited."
				actions={<Button onClick={() => setCreating(true)}><Plus className="size-4" /> Add admin</Button>}
			/>
			<Card>
				<ul className="divide-y divide-line">
					{data.map((u) => (
						<li key={u.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
							<span className={cx('grid size-10 place-items-center rounded-full text-[13px] font-semibold', u.role === 'SUPER_ADMIN' ? 'bg-gold/15 text-gold' : 'bg-accent-soft text-accent')}>{initials(u.name)}</span>
							<div className="min-w-0 flex-1">
								<div className="flex items-center gap-2">
									<span className="font-medium">{u.name}</span>
									{u.role === 'SUPER_ADMIN' ? <Badge tone="warn">MD · Super Admin</Badge> : <Badge>Manager · Admin</Badge>}
									{!u.isActive && <Badge tone="out">Revoked</Badge>}
								</div>
								<div className="text-[12.5px] text-muted">{u.email}{u.employee && ` · linked to ${u.employee.employeeCode}`}</div>
							</div>
							<div className="text-[12.5px] text-muted">{u.role === 'SUPER_ADMIN' ? 'All permissions' : `${u.permissions.length} of ${catalog.data!.length} permissions`}</div>
							{u.role === 'ADMIN' && <Button variant="secondary" size="sm" onClick={() => setSelected(u)}><UserCog className="size-4" /> Manage</Button>}
						</li>
					))}
				</ul>
			</Card>
			{creating && <CreateModal catalog={catalog.data} onClose={() => setCreating(false)} onDone={(email, password) => (setCreating(false), reload(), setSecret({ email, password }))} />}
			{selected && <ManageModal u={selected} catalog={catalog.data} onClose={() => setSelected(null)} onChanged={() => (reload(), toast('ok', 'Saved'))} onPassword={(password) => setSecret({ email: selected.email, password })} />}
			<Modal open={!!secret} onClose={() => setSecret(null)} title="Temporary password" description="Shown once. An invitation email has been queued; share the password privately." footer={<Button onClick={() => setSecret(null)}>Done</Button>}>
				{secret && (
					<div className="flex items-center justify-between gap-3 rounded-xl bg-surface-2 px-4 py-3">
						<div>
							<div className="text-[12px] text-muted">{secret.email}</div>
							<code className="num text-[18px] tracking-wider">{secret.password}</code>
						</div>
						<button className="btn btn-ghost btn-sm px-2" onClick={() => (navigator.clipboard.writeText(secret.password), toast('ok', 'Copied'))} aria-label="Copy"><Copy className="size-4" /></button>
					</div>
				)}
			</Modal>
		</>
	);
}

function CreateModal({ catalog, onClose, onDone }: { catalog: Perm[]; onClose: () => void; onDone: (email: string, password: string) => void }) {
	const emps = useApiData(() => api<{ rows: { id: string; firstName: string; lastName: string | null; employeeCode: string }[] }>('/admin/employees/options'), []);
	const [f, setF] = useState({ name: '', email: '', employeeId: '', permissions: ['dashboard.view', 'employees.view', 'attendance.view', 'requests.view'] });
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	async function save() {
		setBusy(true);
		setErr(null);
		try {
			const r = await api<{ temporaryPassword: string }>('/admin/admins', { body: { ...f, employeeId: f.employeeId || null } });
			onDone(f.email, r.temporaryPassword);
		} catch (e) {
			setErr(errorText(e));
		} finally {
			setBusy(false);
		}
	}
	return (
		<Modal open onClose={onClose} wide title="Add manager / admin" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy}>Create admin</Button></>}>
			<div className="space-y-5">
				<div className="grid gap-4 sm:grid-cols-3">
					<Field label="Full name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
					<Field label="Work email"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
					<Field label="Linked employee" hint="Makes them the reporting manager for approvals">
						<select className="input" value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}>
							<option value="">None</option>
							{emps.data?.rows.map((x) => <option key={x.id} value={x.id}>{x.firstName} {x.lastName ?? ''} · {x.employeeCode}</option>)}
						</select>
					</Field>
				</div>
				<PermissionGrid catalog={catalog} value={f.permissions} onChange={(permissions) => setF({ ...f, permissions })} />
				{err && <ErrorNote message={err} />}
			</div>
		</Modal>
	);
}

function ManageModal({ u, catalog, onClose, onChanged, onPassword }: { u: AdminUser; catalog: Perm[]; onClose: () => void; onChanged: () => void; onPassword: (p: string) => void }) {
	const [perms, setPerms] = useState(u.permissions);
	const [active, setActive] = useState(u.isActive);
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	async function save() {
		setBusy(true);
		setErr(null);
		try {
			await api(`/admin/admins/${u.id}/permissions`, { method: 'PUT', body: { permissions: perms } });
			if (active !== u.isActive) await api(`/admin/admins/${u.id}`, { method: 'PATCH', body: { isActive: active } });
			onChanged();
			onClose();
		} catch (e) {
			setErr(errorText(e));
		} finally {
			setBusy(false);
		}
	}
	async function reset() {
		try {
			const r = await api<{ temporaryPassword: string }>(`/admin/admins/${u.id}/reset-password`, { method: 'POST' });
			onClose();
			onPassword(r.temporaryPassword);
		} catch (e) {
			setErr(errorText(e));
		}
	}
	return (
		<Modal
			open
			onClose={onClose}
			wide
			title={u.name}
			description={`${u.email} · added ${fmtDateTime(u.createdAt)}`}
			footer={
				<>
					<Button variant="ghost" onClick={reset} className="mr-auto"><KeyRound className="size-4" /> Reset password</Button>
					<Button variant="secondary" onClick={onClose}>Cancel</Button>
					<Button onClick={save} loading={busy}><ShieldCheck className="size-4" /> Save access</Button>
				</>
			}
		>
			<div className="space-y-5">
				<div className="rounded-xl border border-line p-4">
					<Toggle label="Access active" description="Revoking signs them out immediately. Their history and audit trail remain." checked={active} onChange={setActive} />
				</div>
				<PermissionGrid catalog={catalog} value={perms} onChange={setPerms} disabled={!active} />
				{err && <ErrorNote message={err} />}
			</div>
		</Modal>
	);
}
