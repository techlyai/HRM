'use client';

import { ArrowLeft, Check, Copy, ScanLine, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { FormEvent, useRef, useState } from 'react';
import { useAdmin } from '@/components/admin-context';
import { Badge, Button, Card, CardHeader, ErrorNote, Field, PageHeader, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { DocumentsPanel, Doc } from '../documents';
import { EMPTY_FORM, EmployeeForm, toPayload, useReference } from '../form';
import { extractAadhaar } from '../ocr';

function Section({ n, title, subtitle, children }: { n: number; title: string; subtitle: string; children: React.ReactNode }) {
	return (
		<Card>
			<div className="grid gap-6 p-6 lg:grid-cols-[240px_1fr]">
				<div>
					<div className="num mb-2 text-[12px] text-gold">0{n}</div>
					<h3 className="text-[15px] font-semibold tracking-[-0.01em]">{title}</h3>
					<p className="mt-1 text-[13px] leading-relaxed text-muted">{subtitle}</p>
				</div>
				<div className="grid gap-4 sm:grid-cols-2">{children}</div>
			</div>
		</Card>
	);
}

export default function NewEmployeePage() {
	const { base, can } = useAdmin();
	const toast = useToast();
	const { ref, managers } = useReference();
	const [f, setF] = useState<EmployeeForm>(EMPTY_FORM);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [ocr, setOcr] = useState<{ progress: number; busy: boolean }>({ progress: 0, busy: false });
	const [created, setCreated] = useState<{ id: string; code: string; name: string; password: string } | null>(null);
	const [docs, setDocs] = useState<Doc[]>([]);
	const ocrInput = useRef<HTMLInputElement>(null);

	const set = (k: keyof EmployeeForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

	async function runOcr(file?: File) {
		if (!file) return;
		if (!/^image\/(png|jpeg)$/.test(file.type)) return toast('err', 'OCR works on JPG or PNG images of the card');
		setOcr({ progress: 0, busy: true });
		try {
			const r = await extractAadhaar(file, (p) => setOcr({ progress: p, busy: true }));
			setF((x) => ({
				...x,
				aadhaarNumber: r.aadhaarNumber ?? x.aadhaarNumber,
				aadhaarName: r.name ?? x.aadhaarName,
				firstName: x.firstName || r.name?.split(' ')[0] || '',
				lastName: x.lastName || r.name?.split(' ').slice(1).join(' ') || '',
				dateOfBirth: r.dateOfBirth ?? x.dateOfBirth,
				gender: r.gender ?? x.gender,
			}));
			toast(r.aadhaarNumber || r.name ? 'ok' : 'err', r.aadhaarNumber || r.name ? 'Details extracted. Please check every field before saving.' : 'Could not read the card clearly. Enter the details manually.');
		} catch (e) {
			toast('err', `OCR failed: ${errorText(e)}`);
		} finally {
			setOcr({ progress: 0, busy: false });
		}
	}

	async function submit(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			const r = await api<{ employee: { id: string; employeeCode: string; firstName: string; lastName: string | null }; temporaryPassword: string }>('/admin/employees', { body: toPayload(f) });
			setCreated({ id: r.employee.id, code: r.employee.employeeCode, name: [r.employee.firstName, r.employee.lastName].filter(Boolean).join(' '), password: r.temporaryPassword });
			window.scrollTo({ top: 0, behavior: 'smooth' });
		} catch (err) {
			setError(errorText(err));
		} finally {
			setBusy(false);
		}
	}

	async function reloadDocs() {
		if (!created) return;
		const e = await api<{ documents: Doc[] }>(`/admin/employees/${created.id}`);
		setDocs(e.documents);
	}

	if (created) {
		return (
			<>
				<PageHeader eyebrow="Onboarding complete" title={created.name} description="The employee record, code and portal access were created. A welcome message has been queued on WhatsApp and email." />
				<div className="grid gap-6 lg:grid-cols-[380px_1fr]">
					<Card className="p-6">
						<div className="eyebrow">Employee code</div>
						<div className="num mt-2 text-[40px] leading-none font-medium tracking-[-0.02em]">{created.code}</div>
						<div className="mt-6 rounded-xl border border-line bg-surface-2 p-4">
							<div className="flex items-center justify-between">
								<span className="text-[12.5px] font-medium text-ink-2">Temporary portal password</span>
								<Badge tone="warn">Shown once</Badge>
							</div>
							<div className="mt-2 flex items-center justify-between gap-3">
								<code className="num text-[18px] tracking-wider">{created.password}</code>
								<button className="btn btn-ghost btn-sm px-2" onClick={() => (navigator.clipboard.writeText(`${created.code} / ${created.password}`), toast('ok', 'Copied'))} aria-label="Copy">
									<Copy className="size-4" />
								</button>
							</div>
							<p className="mt-2 text-[12px] text-muted">Share it privately. Employees mostly use the WhatsApp link with their code; the password is a fallback.</p>
						</div>
						<div className="mt-6 flex flex-col gap-2">
							<Link href={`${base}/employees/${created.id}`} className="btn btn-primary">Open profile</Link>
							<button className="btn btn-secondary" onClick={() => (setCreated(null), setF(EMPTY_FORM), setDocs([]))}>Onboard another</button>
						</div>
					</Card>
					<Card>
						<CardHeader title="Documents" subtitle="Upload Aadhaar, PAN, offer letter and other documents now or later." />
						<DocumentsPanel employeeId={created.id} docs={docs} onChange={reloadDocs} canManage={can('employees.documents')} />
					</Card>
				</div>
			</>
		);
	}

	const r = ref.data;
	return (
		<form onSubmit={submit}>
			<PageHeader
				eyebrow="People"
				title="Onboard an employee"
				description="The employee code is generated automatically when you create the record."
				actions={
					<Link href={`${base}/employees`} className="btn btn-ghost">
						<ArrowLeft className="size-4" /> Back
					</Link>
				}
			/>
			<div className="space-y-5">
				<Section n={1} title="Verified identity" subtitle="Name exactly as printed on Aadhaar. The number is validated, encrypted at rest and only the last 4 digits are shown.">
					<div className="sm:col-span-2 flex items-center justify-between gap-3 rounded-xl border border-dashed border-line-strong bg-surface-2/50 px-4 py-3">
						<div className="flex items-center gap-3 text-[13px]">
							<ScanLine className="size-5 text-gold" strokeWidth={1.7} />
							<span>
								<span className="font-medium">Scan Aadhaar to prefill</span>
								<span className="block text-[12px] text-muted">Optional. OCR runs in your browser; you confirm every field.</span>
							</span>
						</div>
						<Button type="button" variant="secondary" size="sm" loading={ocr.busy} onClick={() => ocrInput.current?.click()}>
							{ocr.busy ? `Reading ${Math.round(ocr.progress * 100)}%` : 'Choose image'}
						</Button>
						<input ref={ocrInput} type="file" accept="image/png,image/jpeg" hidden onChange={(e) => runOcr(e.target.files?.[0])} />
					</div>
					<Field label="Name as per Aadhaar *"><input className="input" required value={f.aadhaarName} onChange={set('aadhaarName')} /></Field>
					<Field label="Aadhaar number" hint="12 digits, checksum validated"><input className="input num" inputMode="numeric" maxLength={14} value={f.aadhaarNumber} onChange={set('aadhaarNumber')} placeholder="XXXX XXXX XXXX" /></Field>
				</Section>

				<Section n={2} title="Personal & contact" subtitle="WhatsApp attendance links are sent to this mobile number.">
					<Field label="First name *"><input className="input" required value={f.firstName} onChange={set('firstName')} /></Field>
					<Field label="Last name"><input className="input" value={f.lastName} onChange={set('lastName')} /></Field>
					<Field label="Date of birth"><input className="input" type="date" value={f.dateOfBirth} onChange={set('dateOfBirth')} /></Field>
					<Field label="Gender">
						<select className="input" value={f.gender} onChange={set('gender')}>
							<option value="">Prefer not to say</option>
							<option value="FEMALE">Female</option>
							<option value="MALE">Male</option>
							<option value="OTHER">Other</option>
						</select>
					</Field>
					<Field label="WhatsApp mobile *" hint="10-digit Indian numbers get +91; include the country code otherwise."><input className="input num" required inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="98765 43210" /></Field>
					<Field label="Email"><input className="input" type="email" value={f.email} onChange={set('email')} /></Field>
					<Field label="Address" className="sm:col-span-2"><input className="input" value={f.addressLine} onChange={set('addressLine')} /></Field>
					<Field label="City"><input className="input" value={f.city} onChange={set('city')} /></Field>
					<div className="grid grid-cols-2 gap-4">
						<Field label="State"><input className="input" value={f.state} onChange={set('state')} /></Field>
						<Field label="PIN code"><input className="input num" value={f.postalCode} onChange={set('postalCode')} /></Field>
					</div>
				</Section>

				<Section n={3} title="Employment" subtitle="Shift and office location drive reminders, geofencing and late marking.">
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
					<Field label="Joining date *"><input className="input" type="date" required value={f.joiningDate} onChange={set('joiningDate')} /></Field>
					<Field label="Employment type">
						<select className="input" value={f.employmentType} onChange={set('employmentType')}>
							<option value="FULL_TIME">Full time</option>
							<option value="PART_TIME">Part time</option>
							<option value="CONTRACT">Contract</option>
							<option value="INTERN">Intern</option>
							<option value="CONSULTANT">Consultant</option>
						</select>
					</Field>
					<Field label="Reporting manager">
						<select className="input" value={f.reportingManagerId} onChange={set('reportingManagerId')}>
							<option value="">—</option>
							{managers.data?.rows.map((m) => <option key={m.id} value={m.id}>{m.firstName} {m.lastName ?? ''} · {m.employeeCode}</option>)}
						</select>
					</Field>
					<Field label="Shift *">
						<select className="input" required value={f.shiftId} onChange={set('shiftId')}>
							<option value="">Select shift</option>
							{r?.shifts.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.startTime}–{s.endTime}</option>)}
						</select>
					</Field>
					<Field label="Office location *" hint={r && r.locations.length === 0 ? 'No locations yet. The MD adds them under Office locations.' : undefined} className="sm:col-span-2">
						<select className="input" required value={f.officeLocationId} onChange={set('officeLocationId')}>
							<option value="">Select office</option>
							{r?.locations.filter((l) => l.isActive).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
						</select>
					</Field>
				</Section>
			</div>

			<div className="no-print sticky bottom-0 z-10 mt-6 -mx-4 border-t border-line bg-bg/90 px-4 py-4 backdrop-blur sm:-mx-8 sm:px-8">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<div className="flex items-center gap-2 text-[12.5px] text-muted">
						<ShieldCheck className="size-4" /> Creation is recorded in the audit log.
					</div>
					<div className="flex items-center gap-3">
						{error && <span className="max-w-md text-[13px] text-out">{error}</span>}
						<Button type="submit" loading={busy} className="h-11 px-6">
							<Check className="size-4" /> CREATE EMPLOYEE
						</Button>
					</div>
				</div>
			</div>
			{error && <div className="mt-3 sm:hidden"><ErrorNote message={error} /></div>}
		</form>
	);
}
