'use client';

import { Download, FileText, ImageIcon, UploadCloud } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button, cx, Empty, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { fmtDateTime, titleCase } from '@/lib/format';

export interface Doc {
	id: string;
	docType: string;
	originalName: string;
	mimeType: string;
	sizeBytes: number;
	createdAt: string;
	ocrText?: string | null;
}

const TYPES = ['AADHAAR', 'PAN', 'PHOTO', 'RESUME', 'OFFER_LETTER', 'EDUCATION', 'EXPERIENCE', 'BANK', 'OTHER'];

export function DocumentsPanel({ employeeId, docs, onChange, canManage }: { employeeId: string; docs: Doc[]; onChange: () => void; canManage: boolean }) {
	const toast = useToast();
	const input = useRef<HTMLInputElement>(null);
	const [type, setType] = useState('AADHAAR');
	const [busy, setBusy] = useState(false);
	const [drag, setDrag] = useState(false);

	async function upload(files: FileList | null) {
		if (!files?.length) return;
		setBusy(true);
		for (const file of Array.from(files)) {
			if (file.size > 10 * 1024 * 1024) {
				toast('err', `${file.name} is larger than 10 MB`);
				continue;
			}
			const form = new FormData();
			form.append('docType', type);
			form.append('file', file);
			try {
				await api(`/admin/employees/${employeeId}/documents`, { form });
				toast('ok', `${file.name} uploaded`);
			} catch (e) {
				toast('err', `${file.name}: ${errorText(e)}`);
			}
		}
		setBusy(false);
		onChange();
	}

	async function download(d: Doc) {
		try {
			const { url } = await api<{ url: string }>(`/admin/employees/${employeeId}/documents/${d.id}/url`);
			window.open(url, '_blank', 'noopener');
		} catch (e) {
			toast('err', errorText(e));
		}
	}

	return (
		<div>
			{canManage && (
				<div className="border-b border-line p-5">
					<div className="mb-3 flex items-center gap-2">
						<select className="input w-auto" value={type} onChange={(e) => setType(e.target.value)}>
							{TYPES.map((t) => (
								<option key={t} value={t}>{titleCase(t)}</option>
							))}
						</select>
						<span className="text-[12.5px] text-muted">PDF, JPG or PNG · max 10 MB · stored privately</span>
					</div>
					<div
						onDragOver={(e) => (e.preventDefault(), setDrag(true))}
						onDragLeave={() => setDrag(false)}
						onDrop={(e) => (e.preventDefault(), setDrag(false), upload(e.dataTransfer.files))}
						onClick={() => input.current?.click()}
						className={cx('flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-6 py-8 text-center transition', drag ? 'border-accent bg-accent-soft' : 'border-line-strong hover:bg-surface-2/60')}
					>
						<UploadCloud className="size-6 text-muted" strokeWidth={1.6} />
						<div className="mt-2 text-[13.5px] font-medium">{busy ? 'Uploading…' : 'Drop files here or click to choose'}</div>
						<input ref={input} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" multiple hidden onChange={(e) => upload(e.target.files)} />
					</div>
				</div>
			)}
			{docs.length === 0 ? (
				<Empty title="No documents" description="Identity and employment documents appear here." />
			) : (
				<ul className="divide-y divide-line">
					{docs.map((d) => (
						<li key={d.id} className="flex items-center gap-3 px-5 py-3">
							<span className="grid size-9 place-items-center rounded-lg bg-surface-2 text-muted">{d.mimeType === 'application/pdf' ? <FileText className="size-4" /> : <ImageIcon className="size-4" />}</span>
							<div className="min-w-0 flex-1">
								<div className="truncate text-[13.5px] font-medium">{d.originalName}</div>
								<div className="text-[12px] text-muted">
									{titleCase(d.docType)} · {(d.sizeBytes / 1024).toFixed(0)} KB · {fmtDateTime(d.createdAt)}
								</div>
							</div>
							{canManage && (
								<Button variant="ghost" size="sm" onClick={() => download(d)}>
									<Download className="size-4" /> Download
								</Button>
							)}
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
