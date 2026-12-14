'use client';

import { CheckCircle2, Circle, Copy, ExternalLink, KeyRound, MessageCircle, Phone, PlugZap, Send, ShieldCheck, Webhook } from 'lucide-react';
import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { useAdmin } from '@/components/admin-context';
import { Badge, Button, Card, cx, ErrorNote, Field, Loading, PageHeader, Toggle, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { PasswordInput } from '@/components/password-input';

interface TemplateInfo {
	key: string;
	description: string;
	active: boolean;
	name: string | null;
	language: string;
	category: string;
	body: string;
	variables: { position: number; name: string; sample: string }[];
	preview: string;
}
interface WaSettings {
	connected: boolean;
	source: 'settings' | 'env' | 'none';
	provider: 'meta' | 'msg91';
	integratedNumber: string | null;
	msg91Url: string | null;
	msg91DefaultUrl: string;
	authKeySet: boolean;
	authKeyHint: string | null;
	enabled: boolean;
	mode: 'production' | 'development';
	phoneNumberId: string | null;
	businessAccountId: string | null;
	apiVersion: string;
	templateLanguage: string | null;
	publicUrl: string | null;
	effectivePublicUrl: string;
	publicUrlReachable: boolean;
	tokenSet: boolean;
	tokenHint: string | null;
	appSecretSet: boolean;
	webhookUrl: string;
	verifyToken: string | null;
	updatedAt: string | null;
	templates: TemplateInfo[];
}
interface VerifyResult {
	ok: boolean;
	error?: string;
	note?: string;
	phone?: { display_phone_number?: string; verified_name?: string; quality_rating?: string; name_status?: string; messaging_limit_tier?: string };
	templates?: { name: string; status: string; language: string }[] | null;
	templatesError?: string | null;
}

export default function WhatsAppPage() {
	const { me } = useAdmin();
	const toast = useToast();
	const { data, error, reload, setData } = useApiData(() => api<WaSettings>('/admin/integrations/whatsapp'), []);
	const [verify, setVerify] = useState<VerifyResult | null>(null);
	const [verifying, setVerifying] = useState(false);
	const [tested, setTested] = useState(false);

	if (!me.isSuper) return <ErrorNote message="Only the Super Admin can manage the WhatsApp connection." />;
	if (error) return <ErrorNote message={error} />;
	if (!data) return <Loading />;

	async function runVerify() {
		setVerifying(true);
		try {
			setVerify(await api<VerifyResult>('/admin/integrations/whatsapp/verify', { method: 'POST' }));
		} catch (e) {
			setVerify({ ok: false, error: errorText(e) });
		} finally {
			setVerifying(false);
		}
	}

	const approved = new Map((verify?.templates ?? []).map((t) => [`${t.name}`, t.status]));
	const needed = data.templates.filter((t) => t.active && t.name);
	const allApproved = verify?.templates ? needed.every((t) => approved.get(t.name!) === 'APPROVED') : false;
	const msg91 = data.provider === 'msg91';
	const steps: { done: boolean; label: string; hint: string }[] = msg91
		? [
				{ done: data.connected, label: 'MSG91 auth key and WhatsApp number saved', hint: 'Step 1 below' },
				{ done: tested, label: 'Templates approved in MSG91', hint: 'Create them in the MSG91 panel (step 3), then send a test' },
				{ done: data.publicUrlReachable, label: 'Public web address set', hint: 'Links must open on employees’ phones, not localhost' },
				{ done: tested, label: 'Test message received', hint: 'Step 2' },
			]
		: [
		{ done: data.connected, label: 'Access token and Phone number ID saved', hint: 'Section 1 below' },
		{ done: !!verify?.ok, label: 'Connection verified with Meta', hint: 'Press “Verify connection”' },
		{ done: allApproved, label: 'Message templates approved', hint: data.businessAccountId ? 'Create them in WhatsApp Manager (section 4)' : 'Add the WhatsApp Business Account ID to check this' },
		{ done: data.publicUrlReachable, label: 'Public web address set', hint: 'Links must open on employees’ phones, not localhost' },
		{ done: tested, label: 'Test message received', hint: 'Section 2' },
			];

	return (
		<>
			<PageHeader
				eyebrow="Configuration"
				title="WhatsApp"
				description="Connect your WhatsApp Business number to send attendance links, shift reminders and request decisions to employees."
				actions={
					data.connected ? (
						data.enabled ? <Badge tone="in" dot>Connected{data.source === 'env' ? ' (server file)' : ''}</Badge> : <Badge tone="warn" dot>Connected · sending paused</Badge>
					) : data.mode === 'development' ? (
						<Badge tone="warn" dot>Not connected · messages only logged</Badge>
					) : (
						<Badge tone="out" dot>Not connected</Badge>
					)
				}
			/>

			<div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
				<div className="space-y-5">
					<CredentialsCard data={data} onSaved={(d) => (setData(d), setVerify(null), toast('ok', 'WhatsApp settings saved'))} onRemoved={() => (reload(), setVerify(null))} />
					<VerifyTestCard data={data} verify={verify} verifying={verifying} onVerify={runVerify} onTested={() => setTested(true)} />
					{!msg91 && <WebhookCard data={data} />}
					<TemplatesCard data={data} approved={verify?.templates ? approved : null} templatesError={verify?.templatesError ?? null} />
				</div>

				<div className="space-y-5 xl:sticky xl:top-20">
					<Card className="p-5">
						<div className="text-[15px] font-semibold">Setup checklist</div>
						<ol className="mt-4 space-y-3.5">
							{steps.map((s, i) => (
								<li key={s.label} className="flex gap-3">
									{s.done ? <CheckCircle2 className="mt-0.5 size-[18px] shrink-0 text-in" /> : <Circle className="mt-0.5 size-[18px] shrink-0 text-line-strong" />}
									<div>
										<div className={cx('text-[13.5px]', s.done ? 'text-ink' : 'font-medium')}>
											{i + 1}. {s.label}
										</div>
										{!s.done && <div className="text-[12px] text-muted">{s.hint}</div>}
									</div>
								</li>
							))}
						</ol>
					</Card>
					{msg91 ? (
						<Card className="p-5">
							<div className="text-[15px] font-semibold">What you need from MSG91</div>
							<ul className="mt-3 space-y-2 text-[13px] leading-relaxed text-ink-2">
								<li>• An <b>MSG91 account</b> with the WhatsApp product</li>
								<li>• Your <b>WhatsApp number connected</b> in the MSG91 panel (they help with Meta approval)</li>
								<li>• The <b>auth key</b>: MSG91 panel → profile → Authkey</li>
								<li>• The <b>5 templates</b> below created and approved in the MSG91 panel</li>
							</ul>
							<div className="mt-4 space-y-1.5 text-[12.5px]">
								<ExtLink href="https://control.msg91.com">MSG91 panel</ExtLink>
								<ExtLink href="https://docs.msg91.com/whatsapp">MSG91 WhatsApp API docs</ExtLink>
							</div>
							<p className="mt-4 text-[12px] text-muted">Full guide: <code>docs/11-whatsapp-setup.md</code>.</p>
						</Card>
					) : (
					<Card className="p-5">
						<div className="text-[15px] font-semibold">What you need from Meta</div>
						<ul className="mt-3 space-y-2 text-[13px] leading-relaxed text-ink-2">
							<li>• A <b>Meta Business account</b>, ideally verified</li>
							<li>• A <b>phone number</b> not already used on the WhatsApp app</li>
							<li>• An app in <b>Meta for Developers</b> with WhatsApp added</li>
							<li>• A <b>permanent access token</b> from a System User</li>
							<li>• The <b>Phone number ID</b> and <b>WhatsApp Business Account ID</b></li>
							<li>• The <b>App secret</b> (for delivery receipts)</li>
						</ul>
						<div className="mt-4 space-y-1.5 text-[12.5px]">
							<ExtLink href="https://business.facebook.com/settings">Meta Business settings</ExtLink>
							<ExtLink href="https://developers.facebook.com/apps">Meta for Developers: your apps</ExtLink>
							<ExtLink href="https://business.facebook.com/wa/manage/message-templates/">WhatsApp Manager: message templates</ExtLink>
						</div>
						<p className="mt-4 text-[12px] text-muted">The full step-by-step guide is in <code>docs/11-whatsapp-setup.md</code> in the project.</p>
					</Card>
					)}
				</div>
			</div>
		</>
	);
}

function Section({ n, icon: Icon, title, subtitle, children, action }: { n: number; icon: typeof Phone; title: string; subtitle: string; children: ReactNode; action?: ReactNode }) {
	return (
		<Card className="p-5 sm:p-6">
			<div className="mb-5 flex flex-wrap items-start gap-3">
				<span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent"><Icon className="size-5" strokeWidth={1.8} /></span>
				<div className="min-w-0 flex-1">
					<div className="text-[11px] font-semibold tracking-[0.1em] text-muted uppercase">Step {n}</div>
					<h2 className="text-[16px] font-semibold">{title}</h2>
					<p className="text-[13px] text-muted">{subtitle}</p>
				</div>
				{action}
			</div>
			{children}
		</Card>
	);
}

const PROVIDERS = [
	{ value: 'msg91', title: 'MSG91', desc: 'Indian provider. Buy a plan, connect your number in their panel, paste the auth key. Easiest.', badge: 'Recommended' },
	{ value: 'meta', title: 'Meta directly', desc: 'WhatsApp Cloud API from Meta. No middleman fee, more setup steps.', badge: null },
] as const;

function CredentialsCard({ data, onSaved, onRemoved }: { data: WaSettings; onSaved: (d: WaSettings) => void; onRemoved: () => void }) {
	const toast = useToast();
	const [f, setF] = useState({
		provider: data.provider,
		enabled: data.enabled,
		authKey: '',
		integratedNumber: data.integratedNumber ?? '',
		msg91Url: data.msg91Url ?? '',
		phoneNumberId: data.phoneNumberId ?? '',
		businessAccountId: data.businessAccountId ?? '',
		apiVersion: data.apiVersion,
		templateLanguage: data.templateLanguage ?? '',
		publicUrl: data.publicUrl ?? '',
		token: '',
		appSecret: '',
	});
	const [err, setErr] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	useEffect(() => setF((x) => ({ ...x, token: '', appSecret: '', authKey: '' })), [data.updatedAt]);

	async function save(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setErr(null);
		try {
			onSaved(await api<WaSettings>('/admin/integrations/whatsapp', { method: 'PUT', body: f }));
		} catch (x) {
			setErr(errorText(x));
		} finally {
			setBusy(false);
		}
	}
	async function remove() {
		if (!confirm('Remove the saved WhatsApp keys? Messages will stop being sent until you connect again.')) return;
		try {
			await api('/admin/integrations/whatsapp', { method: 'DELETE' });
			toast('ok', 'WhatsApp disconnected');
			onRemoved();
		} catch (x) {
			toast('err', errorText(x));
		}
	}
	const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
	const msg91 = f.provider === 'msg91';

	return (
		<Section n={1} icon={KeyRound} title="Provider and API keys" subtitle="Choose how WhatsApp is connected, then paste the keys. Secrets are stored encrypted and never shown again.">
			<form onSubmit={save} className="space-y-4">
				<div className="grid gap-3 sm:grid-cols-2">
					{PROVIDERS.map((p) => (
						<label key={p.value} className={cx('relative flex cursor-pointer flex-col gap-1 rounded-xl border p-4 transition', f.provider === p.value ? 'border-accent bg-accent-soft/50 ring-1 ring-accent' : 'border-line hover:bg-surface-2')}>
							<input type="radio" className="sr-only" checked={f.provider === p.value} onChange={() => setF({ ...f, provider: p.value })} />
							<span className="flex items-center gap-2 text-[14.5px] font-semibold">
								{p.title}
								{p.badge && <Badge tone="in">{p.badge}</Badge>}
							</span>
							<span className="text-[12.5px] leading-snug text-muted">{p.desc}</span>
						</label>
					))}
				</div>

				{msg91 ? (
					<>
						<div className="grid gap-4 sm:grid-cols-2">
							<Field label={`MSG91 auth key${data.authKeySet ? '' : ' *'}`} hint={data.authKeyHint ? `Saved key ends in ${data.authKeyHint.slice(-4)}. Leave blank to keep it.` : 'MSG91 panel → your profile → Authkey'}>
								<PasswordInput className="input num" autoComplete="off" placeholder={data.authKeyHint ?? ''} value={f.authKey} onChange={set('authKey')} />
							</Field>
							<Field label="WhatsApp number *" hint="The number connected in MSG91, with country code">
								<input className="input num" inputMode="tel" placeholder="919876543210" value={f.integratedNumber} onChange={set('integratedNumber')} />
							</Field>
						</div>
					</>
				) : (
					<>
						<div className="grid gap-4 sm:grid-cols-2">
							<Field label="Phone number ID *" hint="WhatsApp → API Setup, under your number">
								<input className="input num" inputMode="numeric" placeholder="e.g. 123456789012345" value={f.phoneNumberId} onChange={set('phoneNumberId')} />
							</Field>
							<Field label="WhatsApp Business Account ID" hint="Needed to check template approval">
								<input className="input num" inputMode="numeric" placeholder="e.g. 102345678901234" value={f.businessAccountId} onChange={set('businessAccountId')} />
							</Field>
						</div>
						<Field label={`Permanent access token${data.tokenSet ? '' : ' *'}`} hint={data.tokenHint ? `Saved token ends in ${data.tokenHint.slice(-4)}. Leave blank to keep it.` : 'System User token with whatsapp_business_messaging and whatsapp_business_management'}>
							<PasswordInput className="input num" autoComplete="off" placeholder={data.tokenHint ?? 'EAAG…'} value={f.token} onChange={set('token')} />
						</Field>
						<Field label="App secret" hint={data.appSecretSet ? 'Saved. Leave blank to keep it.' : 'App settings → Basic. Used to check delivery receipts really come from Meta'}>
							<PasswordInput className="input num" autoComplete="off" placeholder={data.appSecretSet ? '••••••••' : ''} value={f.appSecret} onChange={set('appSecret')} />
						</Field>
					</>
				)}

				<Field label="Public web address" hint={`Links in messages open here. Now: ${data.effectivePublicUrl}`}>
					<input className="input" placeholder="https://hr.yourcompany.com" value={f.publicUrl} onChange={set('publicUrl')} />
				</Field>
				{!data.publicUrlReachable && (
					<div className="rounded-xl bg-warn-soft px-4 py-3 text-[12.5px] leading-relaxed text-warn">
						Links currently point to <b>{data.effectivePublicUrl}</b>, which will not open on an employee’s phone. Host the app on a public <b>https://</b> address and enter it here.
					</div>
				)}
				<details className="rounded-xl border border-line px-4 py-3 text-[13px]">
					<summary className="cursor-pointer font-medium">Advanced</summary>
					<div className="mt-3 grid gap-4 sm:grid-cols-2">
						{msg91 ? (
							<Field label="MSG91 send endpoint" hint="Change only if MSG91 support gives you a different address">
								<input className="input num" placeholder={data.msg91DefaultUrl} value={f.msg91Url} onChange={set('msg91Url')} />
							</Field>
						) : (
							<Field label="Graph API version"><input className="input num" value={f.apiVersion} onChange={set('apiVersion')} /></Field>
						)}
						<Field label="Template language" hint="Leave blank to use each template’s own (default en)"><input className="input num" placeholder="en or en_US" value={f.templateLanguage} onChange={set('templateLanguage')} /></Field>
					</div>
				</details>
				<Toggle checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} label="Send WhatsApp messages" description="Turn off to pause all WhatsApp sending without removing the keys." />
				{err && <ErrorNote message={err} />}
				<div className="flex flex-wrap items-center gap-2">
					<Button type="submit" loading={busy}>Save keys</Button>
					{data.source === 'settings' && <Button type="button" variant="ghost" className="text-out" onClick={remove}>Disconnect</Button>}
					{data.updatedAt && <span className="ml-auto text-[12px] text-muted">Last saved {fmtDateTime(data.updatedAt)}</span>}
				</div>
			</form>
		</Section>
	);
}

function VerifyTestCard({ data, verify, verifying, onVerify, onTested }: { data: WaSettings; verify: VerifyResult | null; verifying: boolean; onVerify: () => void; onTested: () => void }) {
	const [to, setTo] = useState('');
	const msg91 = data.provider === 'msg91';
	const [tpl, setTpl] = useState(msg91 ? (data.templates.find((t) => t.name)?.key ?? '') : 'hello_world');
	useEffect(() => setTpl(msg91 ? (data.templates.find((t) => t.name)?.key ?? '') : 'hello_world'), [msg91, data.templates]);
	const [busy, setBusy] = useState(false);
	const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

	async function send(e: FormEvent) {
		e.preventDefault();
		setBusy(true);
		setResult(null);
		try {
			const r = await api<{ ok: boolean; error?: string; template?: string }>('/admin/integrations/whatsapp/test', { body: { to, template: tpl } });
			setResult(r.ok ? { ok: true, text: `Sent using “${r.template}”. Check WhatsApp on ${to}.` } : { ok: false, text: r.error ?? 'Failed' });
			if (r.ok) onTested();
		} catch (x) {
			setResult({ ok: false, text: errorText(x) });
		} finally {
			setBusy(false);
		}
	}

	return (
		<Section n={2} icon={PlugZap} title={msg91 ? 'Send a test' : 'Verify and send a test'} subtitle={msg91 ? 'Sends a real message to your own number through MSG91, using an approved template.' : 'Checks the keys with Meta, then sends a real message to your own number.'} action={msg91 ? undefined : <Button variant="secondary" onClick={onVerify} loading={verifying} disabled={!data.connected}><ShieldCheck className="size-4" /> Verify connection</Button>}>
			{!data.connected && <p className="mb-4 text-[13px] text-muted">Save the keys in step 1 first.</p>}
			{verify && (
				<div className={cx('mb-5 rounded-xl px-4 py-3 text-[13px]', verify.ok ? 'bg-in-soft' : 'bg-out-soft text-out')}>
					{verify.ok && verify.note ? (
						<span className="text-ink">{verify.note}</span>
					) : verify.ok ? (
						<div className="grid gap-x-6 gap-y-1.5 text-ink sm:grid-cols-2">
							<KV k="Number" v={verify.phone?.display_phone_number} />
							<KV k="Display name" v={verify.phone?.verified_name} />
							<KV k="Name status" v={verify.phone?.name_status} />
							<KV k="Quality" v={verify.phone?.quality_rating} />
							<KV k="Daily limit" v={verify.phone?.messaging_limit_tier} />
						</div>
					) : (
						verify.error
					)}
				</div>
			)}
			<form onSubmit={send} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
				<Field label="Send to (your WhatsApp number)"><input className="input num" placeholder="+919876543210" value={to} onChange={(e) => setTo(e.target.value)} required /></Field>
				<Field label="Message">
					<select className="input" value={tpl} onChange={(e) => setTpl(e.target.value)}>
						{!msg91 && <option value="hello_world">hello_world (Meta’s sample, always approved)</option>}
						{data.templates.filter((t) => t.name).map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
					</select>
				</Field>
				<Button type="submit" loading={busy} disabled={!data.connected} className="h-10"><Send className="size-4" /> Send test</Button>
			</form>
			{result && <div className={cx('mt-3 rounded-xl px-4 py-3 text-[13px]', result.ok ? 'bg-in-soft text-in' : 'bg-out-soft text-out')}>{result.text}</div>}
			<p className="mt-3 text-[12px] text-muted">{msg91 ? 'The template must be approved in the MSG91 panel first, with the same name and wording as in step 4.' : 'While your Meta app is in development mode, first add your number under WhatsApp → API Setup → “To”.'}</p>
		</Section>
	);
}

function WebhookCard({ data }: { data: WaSettings }) {
	return (
		<Section n={3} icon={Webhook} title="Delivery receipts (optional)" subtitle="Lets the Messages page show Delivered and Read. Needs the public address.">
			<div className="space-y-3">
				<CopyRow label="Callback URL" value={data.webhookUrl} />
				<CopyRow label="Verify token" value={data.verifyToken ?? 'Save the keys first to generate one'} disabled={!data.verifyToken} />
			</div>
			<p className="mt-3 text-[12.5px] leading-relaxed text-muted">
				In Meta for Developers → your app → WhatsApp → Configuration → Webhook: paste both values, press <b>Verify and save</b>, then subscribe to the <b>messages</b> field. Also save the <b>App secret</b> in step 1.
			</p>
		</Section>
	);
}

function TemplatesCard({ data, approved, templatesError }: { data: WaSettings; approved: Map<string, string> | null; templatesError: string | null }) {
	return (
		<Section n={data.provider === 'msg91' ? 3 : 4} icon={MessageCircle} title={data.provider === 'msg91' ? 'Message templates to create in MSG91' : 'Message templates to create in Meta'} subtitle="WhatsApp only lets a business start a chat with approved templates. Create each one exactly as below.">
			<div className="mb-4 rounded-xl bg-surface-2 px-4 py-3 text-[12.5px] leading-relaxed text-ink-2">
				{data.provider === 'msg91' ? (
					<>MSG91 panel → WhatsApp → <b>Templates</b> → <b>Create template</b> → Category <b>Utility</b> → name and language as shown → paste the body → fill the sample values → Submit. MSG91 sends it to Meta for approval (minutes to a day).</>
				) : (
					<>WhatsApp Manager → Message templates → <b>Create template</b> → Category <b>Utility</b> → name and language as shown → paste the body → fill the sample values → Submit. Approval usually takes minutes to a day.</>
				)}
				{!approved && data.businessAccountId && ' Press “Verify connection” to see the approval status here.'}
				{templatesError && <div className="mt-1 text-out">{templatesError}</div>}
			</div>
			<div className="space-y-3">
				{data.templates.map((t) => {
					const st = t.name ? approved?.get(t.name) : undefined;
					return (
						<details key={t.key} className={cx('group rounded-xl border border-line', !t.active && 'opacity-60')}>
							<summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3">
								<code className="text-[13px] font-semibold">{t.name ?? '(no template name)'}</code>
								<span className="text-[12.5px] text-muted">{t.description}</span>
								<span className="ml-auto">
									{!t.active ? <Badge>Switched off</Badge> : data.provider === 'msg91' ? null : !approved ? <Badge>Not checked</Badge> : st === 'APPROVED' ? <Badge tone="in" dot>Approved</Badge> : st ? <Badge tone="warn" dot>{st.toLowerCase()}</Badge> : <Badge tone="out" dot>Not created</Badge>}
								</span>
							</summary>
							<div className="space-y-3 border-t border-line px-4 py-4">
								<div className="grid gap-3 text-[12.5px] sm:grid-cols-3">
									<CopyRow label="Name" value={t.name ?? ''} compact />
									<KV k="Category" v="Utility" />
									<KV k="Language" v={t.language} />
								</div>
								<CopyRow label="Body" value={t.body} multiline />
								<div>
									<div className="mb-1 text-[12px] text-muted">Sample values (Meta asks for these)</div>
									<div className="overflow-hidden rounded-lg border border-line text-[12.5px]">
										{t.variables.map((v) => (
											<div key={v.position} className="grid grid-cols-[56px_140px_1fr] gap-2 border-b border-line px-3 py-1.5 last:border-0">
												<code className="num">{`{{${v.position}}}`}</code>
												<span className="text-muted">{v.name}</span>
												<span className="truncate">{v.sample}</span>
											</div>
										))}
									</div>
								</div>
								<div className="rounded-lg bg-[#e7f8e9] px-3 py-2 text-[12.5px] text-[#1f2d24] dark:bg-[#1d2a22] dark:text-[#d9f2df]">
									<div className="mb-0.5 text-[11px] text-[#4b6b55]">Preview</div>
									{t.preview}
								</div>
							</div>
						</details>
					);
				})}
			</div>
			<p className="mt-3 text-[12px] text-muted">To change the wording, edit it under Policies &amp; settings → Message templates first, then submit the new version to Meta. The two must match.</p>
		</Section>
	);
}

function CopyRow({ label, value, multiline, compact, disabled }: { label: string; value: string; multiline?: boolean; compact?: boolean; disabled?: boolean }) {
	const toast = useToast();
	return (
		<div>
			<div className="mb-1 text-[12px] text-muted">{label}</div>
			<div className={cx('flex items-start gap-2 rounded-lg border border-line bg-surface-2/60', compact ? 'px-2 py-1' : 'px-3 py-2')}>
				<code className={cx('min-w-0 flex-1 text-[12.5px]', multiline ? 'whitespace-pre-wrap' : 'truncate')}>{value}</code>
				{!disabled && (
					<button type="button" className="shrink-0 text-muted hover:text-ink" aria-label={`Copy ${label}`} onClick={() => navigator.clipboard.writeText(value).then(() => toast('ok', `${label} copied`))}>
						<Copy className="size-3.5" />
					</button>
				)}
			</div>
		</div>
	);
}

function KV({ k, v }: { k: string; v?: string | null }) {
	return (
		<div>
			<span className="text-[12px] text-muted">{k}: </span>
			<span className="text-[13px] font-medium">{v || '—'}</span>
		</div>
	);
}

function ExtLink({ href, children }: { href: string; children: ReactNode }) {
	return (
		<a href={href} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 font-medium text-accent hover:underline">
			<ExternalLink className="size-3.5" /> {children}
		</a>
	);
}
