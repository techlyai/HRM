import { formatEmployeeCode, isValidAadhaar, normalizePhone } from '../../src/employees/employees.service';
import { validateFormFields } from '../../src/requests/requests.service';
import { DEFAULT_SETTINGS, resolveSettings } from '../../src/settings/settings.schema';
import { placeholders, render } from '../../src/notifications/templates';
import { reminderWindows } from '../../src/notifications/reminder.scheduler';
import { backoffMs } from '../../src/notifications/notifications.service';
import { decrypt, encrypt } from '../../src/common/crypto';
import { sniffDocumentType } from '../../src/storage/storage.service';

describe('Identity & codes', () => {
	it('validates Aadhaar with the Verhoeff checksum', () => {
		expect(isValidAadhaar('234123412346')).toBe(true);
		expect(isValidAadhaar('234123412347')).toBe(false);
		expect(isValidAadhaar('123412341234')).toBe(false); // cannot start with 0/1
	});
	it('normalises phone numbers to E.164', () => {
		expect(normalizePhone('98765 43210')).toBe('+919876543210');
		expect(normalizePhone('+44 7700 900123')).toBe('+447700900123');
		expect(normalizePhone('12345')).toBeNull();
	});
	it('formats employee codes', () => {
		expect(formatEmployeeCode('EMP', 7)).toBe('EMP0007');
		expect(formatEmployeeCode('ACME', 12345)).toBe('ACME12345');
	});
	it('round-trips AES-GCM encryption and detects tampering', () => {
		const c = encrypt('234123412346');
		expect(decrypt(c)).toBe('234123412346');
		const parts = c.split('.');
		parts[3] = Buffer.from('tampered').toString('base64url');
		expect(() => decrypt(parts.join('.'))).toThrow();
	});
	it('detects document types from magic bytes, not names', () => {
		expect(sniffDocumentType(Buffer.from('%PDF-1.7 ...'))).toBe('application/pdf');
		expect(sniffDocumentType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
		expect(sniffDocumentType(Buffer.from('<html><script>'))).toBeNull();
	});
});

describe('Configurable settings & forms', () => {
	it('fills defaults for missing keys and drops unknown ones', () => {
		const s = resolveSettings({ modules: { leave: { enabled: false } }, rogue: true });
		expect(s.modules.leave.enabled).toBe(false);
		expect(s.modules.leave.maxDaysPerRequest).toBe(DEFAULT_SETTINGS.modules.leave.maxDaysPerRequest);
		expect((s as unknown as Record<string, unknown>).rogue).toBeUndefined();
	});
	it('enforces required and typed custom fields', () => {
		const cfg = {
			...DEFAULT_SETTINGS.modules.leave,
			customFields: [
				{ key: 'handover_to', label: 'Handover to', type: 'text' as const, required: true },
				{ key: 'contact', label: 'Contact', type: 'number' as const, required: false },
				{ key: 'mode', label: 'Mode', type: 'select' as const, required: false, options: ['Local', 'Travel'] },
			],
		};
		expect(() => validateFormFields(cfg, '', {})).toThrow();
		expect(() => validateFormFields(cfg, 'Family', { handover_to: 'Asha', mode: 'Moon' })).toThrow();
		expect(validateFormFields(cfg, 'Family', { handover_to: 'Asha', contact: '99', mode: 'Travel', junk: 'x' })).toEqual({
			reason: 'Family',
			extraFields: { handover_to: 'Asha', contact: 99, mode: 'Travel' },
		});
	});
});

describe('WhatsApp scheduling rules', () => {
	it('opens the IN reminder N minutes before shift start (tenant timezone)', () => {
		const [inW, outW] = reminderWindows('2026-06-01', { startTime: '09:30', endTime: '18:30' }, 'Asia/Kolkata', 5, true);
		expect(inW.dueAt.toISOString()).toBe('2026-06-01T03:55:00.000Z');
		expect(inW.until.toISOString()).toBe('2026-06-01T04:00:00.000Z');
		expect(outW.dueAt.toISOString()).toBe('2026-06-01T13:00:00.000Z');
	});
	it('handles night shifts that end the next day', () => {
		const [, outW] = reminderWindows('2026-06-01', { startTime: '22:00', endTime: '06:00' }, 'Asia/Kolkata', 5, true);
		expect(outW.dueAt.toISOString()).toBe('2026-06-02T00:30:00.000Z');
	});
	it('renders templates and lists positional parameters', () => {
		expect(render('Hi {{name}}, {{link}} {{missing}}', { name: 'Asha', link: 'x' })).toBe('Hi Asha, x ');
		expect(placeholders('{{a}} {{b}} {{a}}')).toEqual(['a', 'b']);
	});
	it('backs off exponentially between retries', () => {
		expect(backoffMs(1)).toBe(30_000);
		expect(backoffMs(2)).toBe(120_000);
		expect(backoffMs(3)).toBe(480_000);
	});
});
