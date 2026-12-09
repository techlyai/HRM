import { Challenge, checkLiveness, Frame, matchTemplate, meanDescriptor, shuffledSteps } from '../../src/face/liveness';

const vec = (seed: number, jitter = 0) => Array.from({ length: 128 }, (_, i) => Math.sin(seed * 31 + i) * 0.1 + jitter * Math.cos(i * 7 + jitter * 100));
const t0 = 1_700_000_000_000;
const challenge = (over: Partial<Challenge> = {}): Challenge => ({
	id: 'c1', employeeId: 'e1', steps: ['TURN_LEFT', 'BLINK', 'TURN_RIGHT'], issuedAt: t0, expiresAt: t0 + 90_000, used: false, ...over,
});
const frames = (seed = 1): Frame[] => [
	{ step: 'TURN_LEFT', descriptor: vec(seed, 0.01), yaw: -0.3, ear: 0.3, capturedAt: t0 + 1000 },
	{ step: 'BLINK', descriptor: vec(seed, 0.02), yaw: 0, ear: 0.12, capturedAt: t0 + 2200 },
	{ step: 'TURN_RIGHT', descriptor: vec(seed, 0.03), yaw: 0.31, ear: 0.3, capturedAt: t0 + 3500 },
];

describe('Face liveness & verification failures', () => {
	it('passes a correct challenge response', () => {
		expect(checkLiveness(challenge(), 'e1', frames(), t0 + 4000)).toEqual({ passed: true, reason: null });
	});

	it('fails a static photo (identical descriptors in every frame)', () => {
		const f = frames().map((x) => ({ ...x, descriptor: vec(1) }));
		expect(checkLiveness(challenge(), 'e1', f, t0 + 4000).reason).toMatch(/identical/);
	});

	it('fails when steps are out of order or missing', () => {
		const f = frames();
		expect(checkLiveness(challenge(), 'e1', [f[1], f[0], f[2]], t0 + 4000).passed).toBe(false);
		expect(checkLiveness(challenge(), 'e1', f.slice(0, 2), t0 + 4000).passed).toBe(false);
	});

	it('fails when the requested pose is not performed', () => {
		const f = frames();
		f[0] = { ...f[0], yaw: 0.01 };
		expect(checkLiveness(challenge(), 'e1', f, t0 + 4000).reason).toMatch(/left/);
		const g = frames();
		g[1] = { ...g[1], ear: 0.3 };
		expect(checkLiveness(challenge(), 'e1', g, t0 + 4000).reason).toMatch(/Blink/);
	});

	it('fails expired, reused, foreign or implausibly fast challenges', () => {
		expect(checkLiveness(challenge(), 'e1', frames(), t0 + 100_000).reason).toMatch(/expired/);
		expect(checkLiveness(challenge({ used: true }), 'e1', frames(), t0 + 4000).reason).toMatch(/used/);
		expect(checkLiveness(challenge(), 'someone-else', frames(), t0 + 4000).passed).toBe(false);
		expect(checkLiveness(undefined, 'e1', frames(), t0 + 4000).passed).toBe(false);
		const fast = frames().map((x, i) => ({ ...x, capturedAt: t0 + 1000 + i * 100 }));
		expect(checkLiveness(challenge(), 'e1', fast, t0 + 4000).reason).toMatch(/fast/);
	});

	it('matches the enrolled person and rejects a different face', () => {
		const template = meanDescriptor(frames(1).map((f) => f.descriptor));
		expect(matchTemplate(template, frames(1), 0.5).matched).toBe(true);
		const other = matchTemplate(template, frames(7), 0.5);
		expect(other.matched).toBe(false);
		expect(other.distance).toBeGreaterThan(0.5);
	});

	it('randomises challenge order', () => {
		const orders = new Set(Array.from({ length: 50 }, () => shuffledSteps().join(',')));
		expect(orders.size).toBeGreaterThan(1);
	});
});
