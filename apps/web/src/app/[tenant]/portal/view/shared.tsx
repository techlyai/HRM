'use client';

import { ArrowLeft, LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { CustomField, usePortal } from '@/components/portal-context';
import { Field } from '@/components/ui';

export function BackHeader({ title, to, subtitle, icon: Icon }: { title: string; to?: string; subtitle?: string; icon?: LucideIcon }) {
	const { base } = usePortal();
	return (
		<div className="mb-6 flex items-center gap-3">
			<Link href={to ?? base} className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-surface text-ink-2 transition hover:bg-surface-2" aria-label="Back"><ArrowLeft className="size-[18px]" /></Link>
			{Icon && <span className="hidden size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent sm:grid"><Icon className="size-5" strokeWidth={1.8} /></span>}
			<div className="min-w-0">
				<h1 className="truncate text-[22px] leading-tight font-semibold tracking-[-0.02em]">{title}</h1>
				{subtitle && <p className="truncate text-[12.5px] text-muted">{subtitle}</p>}
			</div>
		</div>
	);
}

/** Renders the reason field and admin-configured custom fields for a request module. */
export function useDynamicFields(cfg: { fields: { reason: { enabled: boolean; required: boolean; label: string } }; customFields: CustomField[] }) {
	const [reason, setReason] = useState('');
	const [extra, setExtra] = useState<Record<string, string>>({});
	const fields = (
		<>
			{cfg.fields.reason.enabled && (
				<Field label={`${cfg.fields.reason.label}${cfg.fields.reason.required ? ' *' : ''}`}>
					<textarea className="input min-h-24" required={cfg.fields.reason.required} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
				</Field>
			)}
			{cfg.customFields.map((f) => {
				const v = extra[f.key] ?? '';
				const set = (val: string) => setExtra((x) => ({ ...x, [f.key]: val }));
				const label = `${f.label}${f.required ? ' *' : ''}`;
				return (
					<Field key={f.key} label={label}>
						{f.type === 'textarea' ? (
							<textarea className="input" required={f.required} value={v} onChange={(e) => set(e.target.value)} />
						) : f.type === 'select' ? (
							<select className="input" required={f.required} value={v} onChange={(e) => set(e.target.value)}>
								<option value="">Select</option>
								{f.options?.map((o) => <option key={o}>{o}</option>)}
							</select>
						) : (
							<input className="input" type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} required={f.required} value={v} onChange={(e) => set(e.target.value)} />
						)}
					</Field>
				);
			})}
		</>
	);
	const payload = () => ({
		reason: reason.trim() || null,
		extraFields: Object.fromEntries(
			cfg.customFields.filter((f) => (extra[f.key] ?? '') !== '').map((f) => [f.key, f.type === 'number' ? Number(extra[f.key]) : extra[f.key]]),
		),
	});
	const reset = () => (setReason(''), setExtra({}));
	return { fields, payload, reset };
}
