import { distanceMeters } from '../../src/common/geo';
import { DEFAULT_SETTINGS } from '../../src/settings/settings.schema';
import { ipMatches, OUTSIDE_GEOFENCE_MESSAGE, verifyLocation } from '../../src/attendance/verification';

const fence = { id: 'loc', latitude: 12.9716, longitude: 77.5946, radiusMeters: 150, maxAccuracyMeters: 100, trustedIps: '203.0.113.10,198.51.100.*' };
const policy = DEFAULT_SETTINGS.geofence;
const now = new Date('2026-06-01T04:00:00Z');
/** Point `meters` north of the office (1 deg latitude ≈ 111,195 m). */
const north = (meters: number) => ({ latitude: fence.latitude + meters / 111_195, longitude: fence.longitude });
const base = { accuracy: 15.3, positionTimestamp: now.getTime() - 2000, deviceId: 'dev-1' };

describe('GPS geofence boundaries', () => {
	it('haversine distance is accurate to within a metre at office scale', () => {
		const p = north(150);
		expect(Math.abs(distanceMeters(fence.latitude, fence.longitude, p.latitude, p.longitude) - 150)).toBeLessThan(1);
	});

	it('accepts a punch well inside the fence', () => {
		const v = verifyLocation({ ...base, ...north(20) }, fence, policy, null, now);
		expect(v.accepted).toBe(true);
		expect(v.distanceMeters).toBeCloseTo(20, 0);
		expect(v.confidence).toBeGreaterThanOrEqual(policy.minConfidence);
	});

	it('accepts at 149 m and rejects at 151 m (radius 150 m)', () => {
		expect(verifyLocation({ ...base, ...north(149) }, fence, policy, null, now).accepted).toBe(true);
		const out = verifyLocation({ ...base, ...north(151) }, fence, policy, null, now);
		expect(out.accepted).toBe(false);
		expect(out.reason).toBe(OUTSIDE_GEOFENCE_MESSAGE);
		expect(out.flags).toContain('OUTSIDE_GEOFENCE');
	});

	it('shows the exact required message when outside', () => {
		const v = verifyLocation({ ...base, ...north(5000) }, fence, policy, null, now);
		expect(v.reason).toBe('You are outside your assigned office location. Please reach your office location to mark attendance.');
	});

	it('honours the Super Admin tolerance setting', () => {
		const v = verifyLocation({ ...base, ...north(170) }, fence, { ...policy, toleranceMeters: 30 }, null, now);
		expect(v.accepted).toBe(true);
	});

	it('flags a reading whose uncertainty crosses the boundary', () => {
		const v = verifyLocation({ ...base, ...north(140), accuracy: 40.2 }, fence, policy, null, now);
		expect(v.accepted).toBe(true);
		expect(v.flags).toContain('NEAR_BOUNDARY');
	});
});

describe('Invalid location input', () => {
	it('rejects when no office is assigned', () => {
		expect(verifyLocation({ ...base, ...north(1) }, null, policy, null, now).accepted).toBe(false);
	});

	it('rejects invalid coordinates (permission denied / NaN)', () => {
		const v = verifyLocation({ ...base, latitude: NaN, longitude: 200 }, fence, policy, null, now);
		expect(v.accepted).toBe(false);
		expect(v.flags).toContain('INVALID_COORDINATES');
	});

	it('rejects poor accuracy beyond the location limit', () => {
		const v = verifyLocation({ ...base, ...north(10), accuracy: 250 }, fence, policy, null, now);
		expect(v.accepted).toBe(false);
		expect(v.flags).toContain('LOW_ACCURACY');
	});

	it('rejects a stale GPS fix', () => {
		const v = verifyLocation({ ...base, ...north(10), positionTimestamp: now.getTime() - 10 * 60_000 }, fence, policy, null, now);
		expect(v.accepted).toBe(false);
		expect(v.flags).toContain('STALE_POSITION');
	});
});

describe('Layered fraud signals', () => {
	it('accepts a coarse fix whose whole uncertainty circle is inside the fence', () => {
		const wide = { ...fence, radiusMeters: 340 };
		const v = verifyLocation({ ...base, ...north(1), accuracy: 111 }, wide, policy, null, now);
		expect(v.accepted).toBe(true);
		expect(v.flags).toContain('LOW_ACCURACY_INSIDE');
		expect(v.confidence).toBeLessThan(100);
	});

	it('still rejects a coarse fix that could be outside the fence', () => {
		const wide = { ...fence, radiusMeters: 340 };
		const v = verifyLocation({ ...base, ...north(250), accuracy: 111 }, wide, policy, null, now);
		expect(v.accepted).toBe(false);
		expect(v.flags).toContain('LOW_ACCURACY');
	});

	it('penalises suspicious perfect accuracy', () => {
		const v = verifyLocation({ ...base, ...north(10), accuracy: 0 }, fence, policy, null, now);
		expect(v.flags).toContain('SUSPICIOUS_ACCURACY');
		expect(v.confidence).toBeLessThan(100);
	});

	it('detects impossible travel and identical replayed readings', () => {
		const prior = { latitude: 28.6139, longitude: 77.209, accuracyMeters: 10, serverTime: new Date(now.getTime() - 10 * 60_000), deviceId: 'dev-1' };
		const v = verifyLocation({ ...base, ...north(10) }, fence, policy, prior, now);
		expect(v.flags).toContain('IMPOSSIBLE_TRAVEL');

		const p = north(10);
		const same = { latitude: p.latitude, longitude: p.longitude, accuracyMeters: base.accuracy, serverTime: new Date(now.getTime() - 3600_000), deviceId: 'dev-1' };
		const v2 = verifyLocation({ ...base, ...p }, fence, policy, same, now);
		expect(v2.flags).toContain('IDENTICAL_READING');
	});

	it('flags a new device, and blocks it when policy says so', () => {
		const prior = { latitude: null, longitude: null, accuracyMeters: null, serverTime: new Date(now.getTime() - 3600_000), deviceId: 'dev-old' };
		expect(verifyLocation({ ...base, ...north(10) }, fence, policy, prior, now).flags).toContain('NEW_DEVICE');
		expect(verifyLocation({ ...base, ...north(10) }, fence, { ...policy, blockNewDevice: true }, prior, now).accepted).toBe(false);
	});

	it('rejects when combined signals drop confidence below the minimum', () => {
		const prior = { latitude: 28.6139, longitude: 77.209, accuracyMeters: 10, serverTime: new Date(now.getTime() - 60_000), deviceId: 'other' };
		const v = verifyLocation({ ...north(10), accuracy: 0, positionTimestamp: null, deviceId: 'dev-1' }, fence, policy, prior, now);
		expect(v.accepted).toBe(false);
		expect(v.flags).toContain('LOW_CONFIDENCE');
	});

	it('raises confidence on the office network and with face verification', () => {
		const plain = verifyLocation({ ...base, ...north(10), accuracy: 70 }, fence, policy, null, now);
		const boosted = verifyLocation({ ...base, ...north(10), accuracy: 70, ip: '198.51.100.7', faceVerified: true }, fence, policy, null, now);
		expect(boosted.confidence).toBeGreaterThan(plain.confidence);
		expect(boosted.flags).toEqual(expect.arrayContaining(['OFFICE_NETWORK', 'FACE_VERIFIED']));
	});

	it('requires face verification when the policy demands it', () => {
		const v = verifyLocation({ ...base, ...north(10), faceRequired: true, faceVerified: false }, fence, policy, null, now);
		expect(v.accepted).toBe(false);
		expect(v.flags).toContain('FACE_NOT_VERIFIED');
	});

	it('matches trusted IP rules', () => {
		expect(ipMatches('::ffff:203.0.113.10', fence.trustedIps)).toBe(true);
		expect(ipMatches('198.51.100.99', fence.trustedIps)).toBe(true);
		expect(ipMatches('192.0.2.1', fence.trustedIps)).toBe(false);
	});
});
