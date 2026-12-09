import { Channel } from '@prisma/client';

export interface TemplateDef {
	key: string;
	channel: Channel;
	subject?: string;
	body: string;
	waTemplateName?: string;
	description: string;
}

/** Built-in templates. A tenant can override subject/body/WhatsApp template name per key+channel. */
export const DEFAULT_TEMPLATES: TemplateDef[] = [
	{
		key: 'SHIFT_REMINDER',
		channel: 'WHATSAPP',
		waTemplateName: 'attendance_reminder',
		description: 'Sent before the shift starts with a one-time attendance link',
		body: 'Hi {{name}}, your shift at {{company}} starts at {{shift_start}}. Mark your attendance here: {{link}}',
	},
	{
		key: 'OUT_REMINDER',
		channel: 'WHATSAPP',
		waTemplateName: 'attendance_out_reminder',
		description: 'Sent at shift end with a one-time link to punch OUT',
		body: 'Hi {{name}}, your shift at {{company}} ends at {{shift_end}}. Punch OUT here: {{link}}',
	},
	{
		key: 'ATTENDANCE_LINK',
		channel: 'WHATSAPP',
		waTemplateName: 'attendance_link',
		description: 'On-demand attendance link requested by the employee',
		body: 'Hi {{name}}, here is your secure {{company}} attendance link, valid for {{valid_minutes}} minutes: {{link}}',
	},
	{
		key: 'REQUEST_DECISION',
		channel: 'WHATSAPP',
		waTemplateName: 'request_decision',
		description: 'Leave / permission / missed punch decision',
		body: 'Hi {{name}}, your {{request_type}} request for {{period}} was {{decision}}. {{note}}',
	},
	{
		key: 'REQUEST_DECISION',
		channel: 'EMAIL',
		subject: 'Your {{request_type}} request was {{decision}}',
		description: 'Leave / permission / missed punch decision',
		body: 'Hi {{name}},\n\nYour {{request_type}} request for {{period}} was {{decision}}.\n{{note}}\n\n{{company}}',
	},
	{
		key: 'WELCOME',
		channel: 'WHATSAPP',
		waTemplateName: 'employee_welcome',
		description: 'Sent after onboarding',
		body: 'Welcome to {{company}}, {{name}}! Your employee code is {{employee_code}}. You will receive attendance links on this number before each shift.',
	},
	{
		key: 'WELCOME',
		channel: 'EMAIL',
		subject: 'Welcome to {{company}}',
		description: 'Sent after onboarding',
		body: 'Hi {{name}},\n\nWelcome to {{company}}. Your employee code is {{employee_code}}.\nYou will receive a WhatsApp link before every shift to mark attendance. You can also open the employee portal at {{portal_link}}.\n\n{{company}}',
	},
	{
		key: 'ADMIN_INVITE',
		channel: 'EMAIL',
		subject: 'You have been added as an admin on {{company}}',
		description: 'Sent when the Super Admin creates an admin user',
		body: 'Hi {{name}},\n\n{{inviter}} added you as an admin on {{company}}.\nSign in at {{login_link}} with {{email}}. Your temporary password was shared with you separately by {{inviter}}.\n',
	},
];

export const TEMPLATE_KEYS = [...new Set(DEFAULT_TEMPLATES.map((t) => t.key))];

/** Replace {{var}} placeholders. Unknown variables become empty strings. */
export function render(text: string, vars: Record<string, string | number | null | undefined>): string {
	return text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_, k: string) => {
		const v = vars[k];
		return v === undefined || v === null ? '' : String(v);
	});
}

/** Variable names in order of first appearance; used as positional WhatsApp template parameters. */
export function placeholders(text: string): string[] {
	const seen: string[] = [];
	for (const m of text.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi)) if (!seen.includes(m[1])) seen.push(m[1]);
	return seen;
}
