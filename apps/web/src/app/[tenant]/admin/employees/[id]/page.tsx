'use client';

import { ArrowLeft, KeyRound, MessageCircle, Pencil, ScanFace, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useAdmin } from '@/components/admin-context';
import { Badge, Button, Card, CardHeader, ErrorNote, Field, Loading, Modal, PageHeader, StatusBadge, Tabs, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { fmtDate, initials, titleCase } from '@/lib/format';
import { DocumentsPanel, Doc } from '../documents';
import { EmployeeForm, toPayload, useReference } from '../form';

interface Employee {
	id: string;
	employeeCode: string;
	aadhaarName: string;
	aadhaarLast4: string | null;
	firstName: string;
	lastName: string | null;
	dateOfBirth: string | null;
	gender: string | null;
	phone: string;
	email: string | null;
	addressLine: string | null;
	city: string | null;
	state: string | null;
	postalCode: string | null;
	joiningDate: string;
	employmentType: string;
	status: string;
	departmentId: string | null;
	designationId: string | null;
	shiftId: string | null;
	officeLocationId: string | null;
	reportingManagerId: string | null;
	department: { name: string } | null;
	designation: { name: string } | null;
	shift: { name: string; startTime: string; endTime: string; graceMinutes: number } | null;
	officeLocation: { name: string; address: string | null; radiusMeters: number } | null;
	reportingManager: { id: string; firstName: string; lastName: string | null; employeeCode: string } | null;
	documents: Doc[];
	faceProfile: { enrolledAt: string; retentionUntil: string } | null;
	faceConsentAt: string | null;
	hasPortalPassword: boolean;
	createdAt: string;
}

interface Report {
	rows: Record<string, string>[];
}

function Info({ label, value }: { label: string; value: React.ReactNode }) {
	return (
		<div>
			<dt className="text-[12px] text-muted">{label}</dt>
			<dd className="mt-0.5 text-[13.5px]">{value || <span className="text-muted">—</span>}</dd>
		</div>
	);
}

export default function EmployeeDetail() {
	const { id } = useParams<{ id: string }>();
	const { base, can } = useAdmin();
	const toast = useToast();
	const [tab, setTab] = useState<'profile' | 'attendance' | 'documents' | 'face'>('profile');
	const [edit, setEdit] = useState(false);
	const [pw, setPw] = useState<string | null>(null);
	const { data: e, error, reload } = useApiData(() => api<Employee>(`/admin/employees/${id}`), [id]);
	const month = new Date().toISOString().slice(0, 7);
	const att = useApiData(
		() => (tab === 'attendance' && can('reports.view') ? api<Report>(`/admin/reports/employee?employeeId=${id}&from=${month}-01&to=${new Date().toISOString().slice(0, 10)}`) : Promise.resolve(null)),
		[tab, id],
	);

	if (error) return <ErrorNote message={error} />;
	if (!e) return <Loading />;
	const name = [e.firstName, e.lastName].filter(Boolean).join(' ');

	async function sendLink() {
		try {
			const r = await api<{ queued: boolean }>(`/admin/employees/${id}/send-attendance-link`, { method: 'POST' });
			toast(r.queued ? 'ok' : 'err', r.queued ? 'Attendance link queued on WhatsApp' : 'WhatsApp template is disabled');
		} catch (err) {
			toast('err', errorText(err));
		}
	}
	async function resetPw() {
		try {
			const r = await api<{ temporaryPassword: string }>(`/admin/employees/${id}/reset-portal-password`, { method: 'POST' });
			setPw(r.temporaryPassword);
		} catch (err) {
			toast('err', errorText(err));
		}
	}
	async function deleteFace() {
		if (!confirm('Delete this employee’s face template? They will need to enrol again.')) return;
		try {
			await api(`/admin/face/${id}/delete`, { method: 'POST' });
			toast('ok', 'Face template deleted');
			reload();
		} catch (err) {
			toast('err', errorText(err));
		}
	}

	return (
		<>
			<Link href={`${base}/employees`} className="no-print mb-5 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
				<ArrowLeft className="size-4" /> Employees
			</Link>
			<div className="mb-7 flex flex-wrap items-center gap-5">
				<div className="grid size-16 place-items-center rounded-2xl bg-accent-soft text-[20px] font-semibold text-accent">{initials(name)}</div>
				<div className="min-w-0 flex-1">
					<div className="flex flex-wrap items-center gap-2.5">
						<h1 className="text-[24px] font-semibold tracking-[-0.02em]">{name}</h1>
						<StatusBadge status={e.status} />
					</div>
					<div className="mt-1 text-[13.5px] text-muted">
						<span className="num text-ink">{e.employeeCode}</span> · {e.designation?.name ?? titleCase(e.employmentType)} {e.department && `· ${e.department.name}`}
					</div>
				</div>
				<div className="no-print flex flex-wrap gap-2">
					{can('attendance.view') && e.status !== 'INACTIVE' && (
						<Button variant="secondary" onClick={sendLink}>
							<MessageCircle className="size-4" /> Send attendance link
						</Button>
					)}
					{can('employees.edit') && (
						<>
							<Button variant="secondary" onClick={resetPw}>
								<KeyRound className="size-4" /> Reset portal password
							</Button>
							<Button onClick={() => setEdit(true)}>
								<Pencil className="size-4" /> Edit
							</Button>
						</>
					)}
				</div>
			</div>

			<div className="mb-5">
				<Tabs
					value={tab}
					onChange={setTab}
					items={[
						{ value: 'profile', label: 'Profile' },
						{ value: 'attendance', label: 'Attendance' },
						{ value: 'documents', label: 'Documents', count: e.documents.length },
						{ value: 'face', label: 'Face verification' },
					]}
				/>
			</div>

			{tab === 'profile' && (
				<div className="grid gap-6 lg:grid-cols-2">
					<Card>
						<CardHeader title="Identity & contact" />
						<dl className="grid grid-cols-2 gap-x-6 gap-y-5 p-5">
							<Info label="Name as per Aadhaar" value={e.aadhaarName} />
							<Info label="Aadhaar" value={e.aadhaarLast4 ? <span className="num">XXXX XXXX {e.aadhaarLast4}</span> : null} />
							<Info label="Mobile (WhatsApp)" value={<span className="num">{e.phone}</span>} />
							<Info label="Email" value={e.email} />
							<Info label="Date of birth" value={e.dateOfBirth && fmtDate(e.dateOfBirth.slice(0, 10))} />
							<Info label="Gender" value={e.gender && titleCase(e.gender)} />
							<div className="col-span-2">
								<Info label="Address" value={[e.addressLine, e.city, e.state, e.postalCode].filter(Boolean).join(', ')} />
							</div>
						</dl>
					</Card>
					<Card>
						<CardHeader title="Employment" />
						<dl className="grid grid-cols-2 gap-x-6 gap-y-5 p-5">
							<Info label="Joining date" value={fmtDate(e.joiningDate.slice(0, 10))} />
							<Info label="Employment type" value={titleCase(e.employmentType)} />
							<Info label="Reporting manager" value={e.reportingManager && `${e.reportingManager.firstName} ${e.reportingManager.lastName ?? ''} (${e.reportingManager.employeeCode})`} />
							<Info label="Shift" value={e.shift && <span>{e.shift.name} · <span className="num">{e.shift.startTime}–{e.shift.endTime}</span> · {e.shift.graceMinutes}m grace</span>} />
							<Info label="Office location" value={e.officeLocation ? `${e.officeLocation.name} · ${e.officeLocation.radiusMeters} m fence` : <span className="text-out">Not assigned — attendance will be rejected</span>} />
							<Info label="Portal password" value={e.hasPortalPassword ? 'Set' : 'Not set'} />
						</dl>
					</Card>
				</div>
			)}

			{tab === 'attendance' && (
				<Card>
					<CardHeader title="This month" subtitle="Day-by-day register" />
					{!can('reports.view') ? (
						<p className="p-5 text-[13px] text-muted">You need the reports permission to view this.</p>
					) : !att.data ? (
						<Loading />
					) : (
						<div className="overflow-x-auto">
							<table className="table-pro">
								<thead>
									<tr><th>Date</th><th>In</th><th>Out</th><th>Worked</th><th>Late</th><th>Status</th></tr>
								</thead>
								<tbody>
									{[...att.data.rows].reverse().map((r) => (
										<tr key={r.date}>
											<td>{fmtDate(r.date, { weekday: 'short', day: 'numeric', month: 'short' })}</td>
											<td className="num">{r.in}</td>
											<td className="num">{r.out}</td>
											<td className="num">{r.worked}</td>
											<td className="num">{r.late}</td>
											<td><StatusBadge status={r.status.replace(' ', '_')} /></td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</Card>
			)}

			{tab === 'documents' && (
				<Card>
					<CardHeader title="Documents" subtitle="Downloads use short-lived signed links and are recorded in the audit log." />
					<DocumentsPanel employeeId={e.id} docs={e.documents} onChange={reload} canManage={can('employees.documents')} />
				</Card>
			)}

			{tab === 'face' && (
				<Card className="p-6">
					<div className="flex items-start gap-4">
						<div className="grid size-11 place-items-center rounded-xl bg-surface-2 text-muted">
							<ScanFace className="size-5" />
						</div>
						<div className="flex-1">
							<div className="flex items-center gap-2">
								<h3 className="text-[15px] font-semibold">Face verification</h3>
								{e.faceProfile ? <Badge tone="in">Enrolled</Badge> : <Badge>Not enrolled</Badge>}
							</div>
							<p className="mt-1 max-w-xl text-[13px] text-muted">
								Employees enrol themselves from the portal after giving consent. Only an encrypted face template is stored, never photos. Employees who do not enrol can still mark attendance with GPS or raise a missed punch.
							</p>
							{e.faceProfile && (
								<dl className="mt-4 grid max-w-md grid-cols-2 gap-4">
									<Info label="Consent given" value={fmtDate(e.faceConsentAt)} />
									<Info label="Delete after" value={fmtDate(e.faceProfile.retentionUntil)} />
								</dl>
							)}
						</div>
						{e.faceProfile && can('face.manage') && (
							<Button variant="secondary" onClick={deleteFace}>
								<Trash2 className="size-4" /> Delete template
							</Button>
						)}
					</div>
				</Card>
			)}

			{edit && <EditModal e={e} onClose={() => setEdit(false)} onSaved={() => (setEdit(false), reload(), toast('ok', 'Employee updated'))} />}
			<Modal open={!!pw} onClose={() => setPw(null)} title="New temporary password" description="Shown once. Existing portal sessions were signed out." footer={<Button onClick={() => setPw(null)}>Done</Button>}>
				<code className="num block rounded-xl bg-surface-2 px-4 py-3 text-center text-[22px] tracking-wider">{pw}</code>
			</Modal>
		</>
	);
}

function EditModal({ e, onClose, onSaved }: { e: Employee; onClose: () => void; onSaved: () => void }) {
	const { ref, managers } = useReference();
	const [f, setF] = useState<EmployeeForm & { status: string }>({
		aadhaarName: e.aadhaarName, aadhaarNumber: '', firstName: e.firstName, lastName: e.lastName ?? '', dateOfBirth: e.dateOfBirth?.slice(0, 10) ?? '',
		gender: e.gender ?? '', phone: e.phone, email: e.email ?? '', addressLine: e.addressLine ?? '', city: e.city ?? '', state: e.state ?? '',
		postalCode: e.postalCode ?? '', departmentId: e.departmentId ?? '', designationId: e.designationId ?? '', joiningDate: e.joiningDate.slice(0, 10),
		reportingManagerId: e.reportingManagerId ?? '', shiftId: e.shiftId ?? '', officeLocationId: e.officeLocationId ?? '', employmentType: e.employmentType, status: e.status,
	});
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const set = (k: keyof typeof f) => (ev: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: ev.target.value }));
	const r = ref.data;

	async function save() {
		if (f.status === 'INACTIVE' && e.status !== 'INACTIVE' && !confirm('Deactivating ends portal access and deletes any face template. Attendance history is kept. Continue?')) return;
		setBusy(true);
		setErr(null);
		try {
			await api(`/admin/employees/${e.id}`, { method: 'PATCH', body: toPayload(f) });
			onSaved();
		} catch (x) {
			setErr(errorText(x));
		} finally {
			setBusy(false);
		}
	}

	return (
		<Modal open onClose={onClose} wide title={`Edit ${e.employeeCode}`} description="The employee code cannot be changed." footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy}>Save changes</Button></>}>
			<div className="grid gap-4 sm:grid-cols-2">
				<Field label="Name as per Aadhaar"><input className="input" value={f.aadhaarName} onChange={set('aadhaarName')} /></Field>
				<Field label="Replace Aadhaar number" hint="Leave blank to keep the current one"><input className="input num" value={f.aadhaarNumber} onChange={set('aadhaarNumber')} /></Field>
				<Field label="First name"><input className="input" value={f.firstName} onChange={set('firstName')} /></Field>
				<Field label="Last name"><input className="input" value={f.lastName} onChange={set('lastName')} /></Field>
				<Field label="WhatsApp mobile"><input className="input num" value={f.phone} onChange={set('phone')} /></Field>
				<Field label="Email"><input className="input" value={f.email} onChange={set('email')} /></Field>
				<Field label="Department">
					<select className="input" value={f.departmentId} onChange={set('departmentId')}>
						<option value="">—</option>
						{r?.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
					</select>
				</Field>
				<Field label="Designation">
					<select className="input" value={f.designationId} onChange={set('designationId')}>
						<option value="">—</option>
						{r?.designations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
					</select>
				</Field>
				<Field label="Shift">
					<select className="input" value={f.shiftId} onChange={set('shiftId')}>
						<option value="">—</option>
						{r?.shifts.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.startTime}–{s.endTime}</option>)}
					</select>
				</Field>
				<Field label="Office location">
					<select className="input" value={f.officeLocationId} onChange={set('officeLocationId')}>
						<option value="">—</option>
						{r?.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
					</select>
				</Field>
				<Field label="Reporting manager">
					<select className="input" value={f.reportingManagerId} onChange={set('reportingManagerId')}>
						<option value="">—</option>
						{managers.data?.rows.filter((m) => m.id !== e.id).map((m) => <option key={m.id} value={m.id}>{m.firstName} {m.lastName ?? ''} · {m.employeeCode}</option>)}
					</select>
				</Field>
				<Field label="Status">
					<select className="input" value={f.status} onChange={set('status')}>
						<option value="ACTIVE">Active</option>
						<option value="ON_NOTICE">On notice</option>
						<option value="INACTIVE">Inactive</option>
					</select>
				</Field>
				<Field label="Address" className="sm:col-span-2"><input className="input" value={f.addressLine} onChange={set('addressLine')} /></Field>
			</div>
			{err && <div className="mt-4"><ErrorNote message={err} /></div>}
		</Modal>
	);
}
