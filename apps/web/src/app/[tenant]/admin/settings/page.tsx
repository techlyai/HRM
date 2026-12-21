'use client';

import { ArrowDown, ArrowUp, Plus, RotateCcw, Save, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAdmin } from '@/components/admin-context';
import { Badge, Button, Card, CardHeader, cx, ErrorNote, Field, Loading, Modal, PageHeader, Tabs, Toggle, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { titleCase } from '@/lib/format';

type Step = 'REPORTING_MANAGER' | 'ADMIN' | 'SUPER_ADMIN';
interface CustomField {
	key: string;
	label: string;
	type: 'text' | 'textarea' | 'number' | 'date' | 'select';
	required: boolean;
	options?: string[];
}
interface ReqModule {
	enabled: boolean;
	approvalSteps: Step[];
	fields: { reason: { enabled: boolean; required: boolean; label: string } };
	customFields: CustomField[];
	[k: string]: unknown;
}
interface Settings {
	modules: {
		leave: ReqModule & { maxDaysPerRequest: number; minNoticeDays: number; maxBackdateDays: number; allowHalfDay: boolean };
		permission: ReqModule & { maxMinutesPerRequest: number; maxPerMonth: number; maxBackdateDays: number };
		missedPunch: ReqModule & { maxPerMonth: number; maxBackdateDays: number };
		weekOff: ReqModule & { maxPerWeek: number; minNoticeDays: number; maxBackdateDays: number };
		attendanceHistory: { enabled: boolean };
		monthlyAttendance: { enabled: boolean };
		shiftDetails: { enabled: boolean };
		holidayCalendar: { enabled: boolean };
		profile: { enabled: boolean };
		notifications: { enabled: boolean };
	};
	geofence: { toleranceMeters: number; maxPositionAgeSeconds: number; minConfidence: number; maxTravelSpeedKmh: number; blockNewDevice: boolean };
	attendance: { minWorkMinutesForPresent: number; selfieRequired: boolean };
	whatsapp: { enabled: boolean; minutesBeforeShift: number; sendOutReminder: boolean; linkTtlMinutes: number };
	email: { enabled: boolean };
	face: { enabled: boolean; requiredForPunch: boolean; matchThreshold: number; retentionDays: number };
}

const STEP_LABEL: Record<Step, string> = { REPORTING_MANAGER: 'Reporting manager', ADMIN: 'Any admin with approval rights', SUPER_ADMIN: 'MD (Super Admin)' };
const SIMPLE_MODULES: { key: keyof Settings['modules']; label: string; desc: string }[] = [
	{ key: 'attendanceHistory', label: 'Attendance history', desc: 'Day-by-day punches and worked hours' },
	{ key: 'monthlyAttendance', label: 'Monthly attendance', desc: 'Calendar view with status per day' },
	{ key: 'shiftDetails', label: 'Shift details', desc: 'Assigned shift, timings and office' },
	{ key: 'holidayCalendar', label: 'Holiday calendar', desc: 'Upcoming company holidays' },
	{ key: 'profile', label: 'Profile', desc: 'Personal details and password' },
	{ key: 'notifications', label: 'Notifications', desc: 'Request decisions and announcements' },
];

function Num({ label, hint, value, onChange, min, max, step }: { label: string; hint?: string; value: number; onChange: (n: number) => void; min?: number; max?: number; step?: number }) {
	return (
		<Field label={label} hint={hint}>
			<input className="input num" type="number" value={value} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value))} />
		</Field>
	);
}

export default function SettingsPage() {
	const { me } = useAdmin();
	const toast = useToast();
	const [tab, setTab] = useState<'modules' | 'attendance' | 'notifications' | 'templates' | 'face'>('modules');
	const { data, error } = useApiData(() => api<Settings>('/admin/settings'), []);
	const [s, setS] = useState<Settings | null>(null);
	const [saving, setSaving] = useState(false);
	const [saveErr, setSaveErr] = useState<string | null>(null);
	useEffect(() => setS(data), [data]);

	if (!me.isSuper) return <ErrorNote message="Only the MD (Super Admin) can change policies." />;
	if (error) return <ErrorNote message={error} />;
	if (!s || !data) return <Loading />;
	const dirty = JSON.stringify(s) !== JSON.stringify(data);

	function patch<K extends keyof Settings>(k: K, v: Partial<Settings[K]>) {
		setS((x) => (x ? { ...x, [k]: { ...x[k], ...v } } : x));
	}
	function patchModule<K extends keyof Settings['modules']>(k: K, v: Partial<Settings['modules'][K]>) {
		setS((x) => (x ? { ...x, modules: { ...x.modules, [k]: { ...x.modules[k], ...v } } } : x));
	}

	async function save() {
		setSaving(true);
		setSaveErr(null);
		try {
			const saved = await api<Settings>('/admin/settings', { method: 'PUT', body: s });
			setS(saved);
			Object.assign(data!, saved);
			toast('ok', 'Settings saved. Employee portals update immediately.');
		} catch (e) {
			setSaveErr(errorText(e));
		} finally {
			setSaving(false);
		}
	}

	return (
		<>
			<PageHeader eyebrow="Configuration" title="Policies & settings" description="Control what employees see, how requests are approved, and how strictly attendance is verified." />
			<div className="mb-5">
				<Tabs value={tab} onChange={setTab} items={[{ value: 'modules', label: 'Employee modules' }, { value: 'attendance', label: 'Attendance & geofence' }, { value: 'notifications', label: 'WhatsApp & email' }, { value: 'templates', label: 'Message templates' }, { value: 'face', label: 'Face verification' }]} />
			</div>

			{tab === 'modules' && (
				<div className="space-y-5">
					<RequestModuleCard title="Leave requests" m={s.modules.leave} onChange={(v) => patchModule('leave', v)}>
						<Num label="Max days per request" value={s.modules.leave.maxDaysPerRequest} min={0.5} step={0.5} onChange={(n) => patchModule('leave', { maxDaysPerRequest: n })} />
						<Num label="Minimum notice (days)" value={s.modules.leave.minNoticeDays} min={0} onChange={(n) => patchModule('leave', { minNoticeDays: n })} />
						<Num label="Allow backdating (days)" value={s.modules.leave.maxBackdateDays} min={0} onChange={(n) => patchModule('leave', { maxBackdateDays: n })} />
						<div className="flex items-end pb-2"><Toggle label="Allow half-day leave" checked={s.modules.leave.allowHalfDay} onChange={(v) => patchModule('leave', { allowHalfDay: v })} /></div>
					</RequestModuleCard>
					<RequestModuleCard title="Permission requests" m={s.modules.permission} onChange={(v) => patchModule('permission', v)}>
						<Num label="Max minutes per request" value={s.modules.permission.maxMinutesPerRequest} min={15} onChange={(n) => patchModule('permission', { maxMinutesPerRequest: n })} />
						<Num label="Max per month" value={s.modules.permission.maxPerMonth} min={0} onChange={(n) => patchModule('permission', { maxPerMonth: n })} />
						<Num label="Allow backdating (days)" value={s.modules.permission.maxBackdateDays} min={0} onChange={(n) => patchModule('permission', { maxBackdateDays: n })} />
					</RequestModuleCard>
					<RequestModuleCard title="Missed punch requests" m={s.modules.missedPunch} onChange={(v) => patchModule('missedPunch', v)}>
						<Num label="Max per month" value={s.modules.missedPunch.maxPerMonth} min={0} onChange={(n) => patchModule('missedPunch', { maxPerMonth: n })} />
						<Num label="Allow backdating (days)" value={s.modules.missedPunch.maxBackdateDays} min={0} onChange={(n) => patchModule('missedPunch', { maxBackdateDays: n })} />
					</RequestModuleCard>
					<RequestModuleCard title="Week off requests" m={s.modules.weekOff} onChange={(v) => patchModule('weekOff', v)}>
						<Num label="Max per week" hint="Monday to Sunday, on top of the shift's fixed weekly off." value={s.modules.weekOff.maxPerWeek} min={1} max={7} onChange={(n) => patchModule('weekOff', { maxPerWeek: n })} />
						<Num label="Minimum notice (days)" value={s.modules.weekOff.minNoticeDays} min={0} onChange={(n) => patchModule('weekOff', { minNoticeDays: n })} />
						<Num label="Allow backdating (days)" value={s.modules.weekOff.maxBackdateDays} min={0} onChange={(n) => patchModule('weekOff', { maxBackdateDays: n })} />
					</RequestModuleCard>
					<Card>
						<CardHeader title="Information modules" subtitle="Shown under VIEW in the employee portal." />
						<div className="grid gap-px bg-line sm:grid-cols-2">
							{SIMPLE_MODULES.map((m) => (
								<div key={m.key} className="bg-surface p-5">
									<Toggle label={m.label} description={m.desc} checked={(s.modules[m.key] as { enabled: boolean }).enabled} onChange={(v) => patchModule(m.key, { enabled: v } as never)} />
								</div>
							))}
						</div>
					</Card>
				</div>
			)}

			{tab === 'attendance' && (
				<div className="grid gap-5 lg:grid-cols-2">
					<Card>
						<CardHeader title="Geofence & fraud checks" subtitle="Layered verification. Outside the fence is always rejected." />
						<div className="grid gap-4 p-5 sm:grid-cols-2">
							<Num label="Boundary tolerance (m)" hint="Extra slack beyond each office radius. Keep 0 for strict." value={s.geofence.toleranceMeters} min={0} max={200} onChange={(n) => patch('geofence', { toleranceMeters: n })} />
							<Num label="Max location age (sec)" hint="Older GPS fixes are rejected as stale." value={s.geofence.maxPositionAgeSeconds} min={10} max={600} onChange={(n) => patch('geofence', { maxPositionAgeSeconds: n })} />
							<Num label="Minimum confidence (0–100)" hint="Punches scoring lower are rejected." value={s.geofence.minConfidence} min={0} max={100} onChange={(n) => patch('geofence', { minConfidence: n })} />
							<Num label="Impossible travel (km/h)" hint="Flags jumps faster than this between punches." value={s.geofence.maxTravelSpeedKmh} min={50} max={2000} onChange={(n) => patch('geofence', { maxTravelSpeedKmh: n })} />
							<div className="sm:col-span-2">
								<Toggle label="Block punches from a new device" description="Reject when the phone differs from the employee's last accepted punch. Otherwise it is only flagged." checked={s.geofence.blockNewDevice} onChange={(v) => patch('geofence', { blockNewDevice: v })} />
							</div>
						</div>
					</Card>
					<Card>
						<CardHeader title="Day calculation" />
						<div className="p-5">
							<Num label="Minimum worked minutes for Present" hint="Less is marked Incomplete. Late marking uses each shift's grace minutes." value={s.attendance.minWorkMinutesForPresent} min={0} max={720} onChange={(n) => patch('attendance', { minWorkMinutesForPresent: n })} />
							<Toggle label="Take a photo with every check-in and check-out" description="Employees take a selfie with the front camera; you see it in Attendance → punch log." checked={s.attendance.selfieRequired} onChange={(v) => patch('attendance', { selfieRequired: v })} />
						</div>
					</Card>
				</div>
			)}

			{tab === 'notifications' && (
				<div className="grid gap-5 lg:grid-cols-2">
					<Card>
						<CardHeader title="WhatsApp attendance links" />
						<div className="space-y-5 p-5">
							<Toggle label="Send attendance links on WhatsApp" description="Each working day, before the shift starts. Skipped on holidays, weekly offs and approved leave." checked={s.whatsapp.enabled} onChange={(v) => patch('whatsapp', { enabled: v })} />
							<div className="grid gap-4 sm:grid-cols-2">
								<Num label="Minutes before shift" value={s.whatsapp.minutesBeforeShift} min={1} max={120} onChange={(n) => patch('whatsapp', { minutesBeforeShift: n })} />
								<Num label="Link valid for (minutes)" value={s.whatsapp.linkTtlMinutes} min={5} max={1440} onChange={(n) => patch('whatsapp', { linkTtlMinutes: n })} />
							</div>
							<Toggle label="Send OUT reminder at shift end" description="Only to employees who are checked in and have not checked out." checked={s.whatsapp.sendOutReminder} onChange={(v) => patch('whatsapp', { sendOutReminder: v })} />
						</div>
					</Card>
					<Card>
						<CardHeader title="Email" />
						<div className="p-5">
							<Toggle label="Send email notifications" description="Welcome, request decisions and admin invitations." checked={s.email.enabled} onChange={(v) => patch('email', { enabled: v })} />
						</div>
					</Card>
				</div>
			)}

			{tab === 'templates' && <Templates />}

			{tab === 'face' && (
				<Card className="max-w-3xl">
					<CardHeader title="Face verification" subtitle="Optional second factor. Employees consent before enrolling; only an encrypted face template is stored." />
					<div className="space-y-5 p-5">
						<Toggle label="Enable face verification" description="Employees can enrol from their profile in the portal." checked={s.face.enabled} onChange={(v) => patch('face', { enabled: v })} />
						<Toggle label="Require face verification to punch" description="Enrolled employees must pass a liveness challenge and face match on every punch." checked={s.face.requiredForPunch} disabled={!s.face.enabled} onChange={(v) => patch('face', { requiredForPunch: v })} />
						<div className="grid gap-4 sm:grid-cols-2">
							<Num label="Match threshold (distance)" hint="Lower is stricter. 0.5 is a balanced default." value={s.face.matchThreshold} min={0.3} max={0.7} step={0.01} onChange={(n) => patch('face', { matchThreshold: n })} />
							<Num label="Delete templates after (days)" value={s.face.retentionDays} min={30} max={3650} onChange={(n) => patch('face', { retentionDays: n })} />
						</div>
						<p className="rounded-lg bg-warn-soft px-3 py-2.5 text-[12.5px] text-warn">Liveness is an active challenge (turn head / blink) run in the browser. It deters photos but is not certified presentation-attack detection.</p>
					</div>
				</Card>
			)}

			{tab !== 'templates' && (
				<div className={cx('no-print sticky bottom-0 z-10 mt-6 -mx-4 border-t border-line bg-bg/90 px-4 py-3.5 backdrop-blur transition sm:-mx-8 sm:px-8', !dirty && 'opacity-60')}>
					<div className="flex items-center justify-end gap-3">
						{saveErr && <span className="text-[13px] text-out">{saveErr}</span>}
						{dirty && <Button variant="ghost" onClick={() => setS(data)}>Discard</Button>}
						<Button onClick={save} loading={saving} disabled={!dirty}><Save className="size-4" /> Save changes</Button>
					</div>
				</div>
			)}
		</>
	);
}

function RequestModuleCard({ title, m, onChange, children }: { title: string; m: ReqModule; onChange: (v: Partial<ReqModule>) => void; children: React.ReactNode }) {
	const [fieldModal, setFieldModal] = useState<number | 'new' | null>(null);
	const available = (Object.keys(STEP_LABEL) as Step[]).filter((x) => !m.approvalSteps.includes(x));
	const move = (i: number, d: -1 | 1) => {
		const next = [...m.approvalSteps];
		[next[i], next[i + d]] = [next[i + d], next[i]];
		onChange({ approvalSteps: next });
	};
	return (
		<Card>
			<CardHeader title={title} action={<Toggle checked={m.enabled} onChange={(v) => onChange({ enabled: v })} />} />
			<div className={cx('grid gap-6 p-5 lg:grid-cols-3', !m.enabled && 'pointer-events-none opacity-50')}>
				<div>
					<div className="label">Approval workflow</div>
					<ol className="space-y-1.5">
						{m.approvalSteps.map((st, i) => (
							<li key={st} className="flex items-center gap-2 rounded-lg border border-line bg-surface-2/50 px-3 py-2 text-[13px]">
								<span className="num grid size-5 place-items-center rounded-full bg-accent text-[10.5px] text-accent-ink">{i + 1}</span>
								<span className="flex-1">{STEP_LABEL[st]}</span>
								<button className="text-muted hover:text-ink disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up"><ArrowUp className="size-3.5" /></button>
								<button className="text-muted hover:text-ink disabled:opacity-30" disabled={i === m.approvalSteps.length - 1} onClick={() => move(i, 1)} aria-label="Move down"><ArrowDown className="size-3.5" /></button>
								<button className="text-muted hover:text-out disabled:opacity-30" disabled={m.approvalSteps.length === 1} onClick={() => onChange({ approvalSteps: m.approvalSteps.filter((x) => x !== st) })} aria-label="Remove"><X className="size-3.5" /></button>
							</li>
						))}
					</ol>
					{available.length > 0 && (
						<select className="input mt-2 h-8 text-[12.5px]" value="" onChange={(e) => e.target.value && onChange({ approvalSteps: [...m.approvalSteps, e.target.value as Step] })}>
							<option value="">+ Add approval step</option>
							{available.map((x) => <option key={x} value={x}>{STEP_LABEL[x]}</option>)}
						</select>
					)}
					<p className="mt-2 text-[11.5px] text-muted">Nobody can approve their own request. If an employee has no reporting manager, any admin with approval rights can act.</p>
				</div>
				<div>
					<div className="label">Form fields</div>
					<div className="space-y-3 rounded-lg border border-line p-3">
						<Toggle label={`"${m.fields.reason.label}" field`} checked={m.fields.reason.enabled} onChange={(v) => onChange({ fields: { reason: { ...m.fields.reason, enabled: v, required: v && m.fields.reason.required } } })} />
						<Toggle label="Required" checked={m.fields.reason.required} disabled={!m.fields.reason.enabled} onChange={(v) => onChange({ fields: { reason: { ...m.fields.reason, required: v } } })} />
						<input className="input h-8 text-[12.5px]" value={m.fields.reason.label} onChange={(e) => onChange({ fields: { reason: { ...m.fields.reason, label: e.target.value } } })} aria-label="Reason label" />
					</div>
					<div className="mt-3 space-y-1.5">
						{m.customFields.map((cf, i) => (
							<button key={cf.key} onClick={() => setFieldModal(i)} className="flex w-full items-center justify-between rounded-lg border border-line px-3 py-2 text-left text-[13px] hover:bg-surface-2/60">
								<span>{cf.label}</span>
								<span className="flex gap-1"><Badge>{cf.type}</Badge>{cf.required && <Badge tone="warn">Required</Badge>}</span>
							</button>
						))}
						{m.customFields.length < 10 && (
							<button onClick={() => setFieldModal('new')} className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-line-strong px-3 py-2 text-[12.5px] text-muted hover:text-ink">
								<Plus className="size-3.5" /> Add custom field
							</button>
						)}
					</div>
				</div>
				<div className="grid content-start gap-4 sm:grid-cols-2 lg:grid-cols-1">{children}</div>
			</div>
			{fieldModal !== null && (
				<CustomFieldModal
					initial={fieldModal === 'new' ? null : m.customFields[fieldModal]}
					existingKeys={m.customFields.filter((_, i) => i !== fieldModal).map((c) => c.key)}
					onClose={() => setFieldModal(null)}
					onDelete={fieldModal === 'new' ? undefined : () => (onChange({ customFields: m.customFields.filter((_, i) => i !== fieldModal) }), setFieldModal(null))}
					onSave={(cf) => (onChange({ customFields: fieldModal === 'new' ? [...m.customFields, cf] : m.customFields.map((x, i) => (i === fieldModal ? cf : x)) }), setFieldModal(null))}
				/>
			)}
		</Card>
	);
}

function CustomFieldModal({ initial, existingKeys, onClose, onSave, onDelete }: { initial: CustomField | null; existingKeys: string[]; onClose: () => void; onSave: (f: CustomField) => void; onDelete?: () => void }) {
	const [f, setF] = useState<CustomField>(initial ?? { key: '', label: '', type: 'text', required: false, options: [] });
	const [opts, setOpts] = useState((initial?.options ?? []).join(', '));
	const [err, setErr] = useState<string | null>(null);
	function submit() {
		const key = f.key || f.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'f_$1');
		if (!/^[a-z][a-z0-9_]{1,30}$/.test(key)) return setErr('Key must start with a letter and use lowercase letters, digits and underscores.');
		if (existingKeys.includes(key)) return setErr('Another field already uses this key.');
		if (!f.label.trim()) return setErr('Label is required.');
		const options = f.type === 'select' ? opts.split(',').map((o) => o.trim()).filter(Boolean) : undefined;
		if (f.type === 'select' && !options?.length) return setErr('Add at least one option.');
		onSave({ ...f, key, label: f.label.trim(), options });
	}
	return (
		<Modal
			open
			onClose={onClose}
			title={initial ? 'Edit custom field' : 'Add custom field'}
			footer={
				<>
					{onDelete && <Button variant="ghost" className="mr-auto text-out" onClick={onDelete}><Trash2 className="size-4" /> Remove</Button>}
					<Button variant="secondary" onClick={onClose}>Cancel</Button>
					<Button onClick={submit}>Apply</Button>
				</>
			}
		>
			<div className="space-y-4">
				<Field label="Label"><input className="input" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="Contact number during leave" /></Field>
				<Field label="Key" hint="Used in exports. Generated from the label if left blank."><input className="input num" value={f.key} disabled={!!initial} onChange={(e) => setF({ ...f, key: e.target.value })} /></Field>
				<Field label="Type">
					<select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as CustomField['type'] })}>
						{['text', 'textarea', 'number', 'date', 'select'].map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
					</select>
				</Field>
				{f.type === 'select' && <Field label="Options" hint="Comma-separated"><input className="input" value={opts} onChange={(e) => setOpts(e.target.value)} /></Field>}
				<Toggle label="Required" checked={f.required} onChange={(v) => setF({ ...f, required: v })} />
				<p className="text-[12px] text-muted">Remember to save settings after applying.</p>
				{err && <ErrorNote message={err} />}
			</div>
		</Modal>
	);
}

interface Template {
	key: string;
	channel: 'WHATSAPP' | 'EMAIL';
	description: string;
	subject: string | null;
	body: string;
	waTemplateName: string | null;
	waLanguage: string;
	isActive: boolean;
	customised: boolean;
}

function Templates() {
	const toast = useToast();
	const { data, error, reload } = useApiData(() => api<Template[]>('/admin/templates'), []);
	const [edit, setEdit] = useState<Template | null>(null);
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState<string | null>(null);
	if (error) return <ErrorNote message={error} />;
	if (!data) return <Loading />;
	async function save() {
		if (!edit) return;
		setBusy(true);
		setErr(null);
		try {
			await api('/admin/templates', { method: 'PUT', body: { key: edit.key, channel: edit.channel, subject: edit.subject, body: edit.body, waTemplateName: edit.waTemplateName || null, waLanguage: edit.waLanguage, isActive: edit.isActive } });
			toast('ok', 'Template saved');
			setEdit(null);
			reload();
		} catch (e) {
			setErr(errorText(e));
		} finally {
			setBusy(false);
		}
	}
	async function reset(t: Template) {
		await api(`/admin/templates/${t.key}/${t.channel}`, { method: 'DELETE' }).then(() => (toast('ok', 'Reset to default'), reload())).catch((e) => toast('err', errorText(e)));
	}
	return (
		<Card>
			<CardHeader title="Message templates" subtitle="Use {{placeholders}} such as {{name}}, {{link}}, {{shift_start}}. WhatsApp business-initiated messages must use a template approved in Meta Business Manager." />
			<ul className="divide-y divide-line">
				{data.map((t) => (
					<li key={`${t.key}-${t.channel}`} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
						<Badge tone={t.channel === 'WHATSAPP' ? 'in' : 'info'}>{t.channel === 'WHATSAPP' ? 'WhatsApp' : 'Email'}</Badge>
						<div className="min-w-0 flex-1">
							<div className="text-[13.5px] font-medium">{titleCase(t.key)} {t.customised && <Badge tone="accent" className="ml-1">Customised</Badge>} {!t.isActive && <Badge tone="out" className="ml-1">Off</Badge>}</div>
							<div className="truncate text-[12.5px] text-muted">{t.description}</div>
						</div>
						{t.customised && <Button variant="ghost" size="sm" onClick={() => reset(t)}><RotateCcw className="size-3.5" /> Reset</Button>}
						<Button variant="secondary" size="sm" onClick={() => (setErr(null), setEdit(t))}>Edit</Button>
					</li>
				))}
			</ul>
			{edit && (
				<Modal open onClose={() => setEdit(null)} wide title={`${titleCase(edit.key)} · ${edit.channel === 'WHATSAPP' ? 'WhatsApp' : 'Email'}`} description={edit.description} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button onClick={save} loading={busy}>Save template</Button></>}>
					<div className="space-y-4">
						<Toggle label="Send this message" checked={edit.isActive} onChange={(v) => setEdit({ ...edit, isActive: v })} />
						{edit.channel === 'EMAIL' && <Field label="Subject"><input className="input" value={edit.subject ?? ''} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} /></Field>}
						<Field label="Body"><textarea className="input min-h-40 font-mono text-[12.5px]" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field>
						{edit.channel === 'WHATSAPP' && (
							<div className="grid gap-4 sm:grid-cols-2">
								<Field label="Approved Meta template name" hint="Placeholders are sent as positional parameters in order of appearance."><input className="input num" value={edit.waTemplateName ?? ''} onChange={(e) => setEdit({ ...edit, waTemplateName: e.target.value })} /></Field>
								<Field label="Template language"><input className="input" value={edit.waLanguage} onChange={(e) => setEdit({ ...edit, waLanguage: e.target.value })} /></Field>
							</div>
						)}
						{err && <ErrorNote message={err} />}
					</div>
				</Modal>
			)}
		</Card>
	);
}
