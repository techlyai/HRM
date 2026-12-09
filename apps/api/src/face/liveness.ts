/**
 * Face verification checks (pure, unit-tested).
 *
 * The browser runs a face landmark/descriptor model and performs a randomised active challenge
 * (turn left, turn right, blink in a random order). The server then checks that:
 *  - the frames answer the issued challenge in order and within its lifetime,
 *  - each pose metric matches the requested action,
 *  - the descriptors vary between frames (a printed photo or a single replayed frame gives near-identical vectors),
 *  - every frame matches the enrolled template.
 * This is a basic active-liveness layer. It is not certified presentation-attack detection; the provider
 * interface lets a certified liveness service replace it where stronger assurance is required.
 */

export type ChallengeStep = 'TURN_LEFT' | 'TURN_RIGHT' | 'BLINK';
export const STEPS: ChallengeStep[] = ['TURN_LEFT', 'TURN_RIGHT', 'BLINK'];
export const DESCRIPTOR_LENGTH = 128;

export interface Frame {
	step: ChallengeStep;
	descriptor: number[];
	/** Head yaw estimate in [-1, 1] (negative = turned left in the user's view) */
	yaw: number;
	/** Eye aspect ratio; drops sharply during a blink */
	ear: number;
	capturedAt: number;
}

export interface Challenge {
	id: string;
	employeeId: string;
	steps: ChallengeStep[];
	issuedAt: number;
	expiresAt: number;
	used: boolean;
}

export const euclidean = (a: number[], b: number[]) => Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0));

export function meanDescriptor(ds: number[][]): number[] {
	return ds[0].map((_, i) => ds.reduce((s, d) => s + d[i], 0) / ds.length);
}

export function shuffledSteps(rand: () => number = Math.random): ChallengeStep[] {
	const s = [...STEPS];
	for (let i = s.length - 1; i > 0; i--) {
		const j = Math.floor(rand() * (i + 1));
		[s[i], s[j]] = [s[j], s[i]];
	}
	return s;
}

export interface LivenessResult {
	passed: boolean;
	reason: string | null;
}

export function checkLiveness(challenge: Challenge | undefined, employeeId: string, frames: Frame[], now = Date.now()): LivenessResult {
	const fail = (reason: string): LivenessResult => ({ passed: false, reason });
	if (!challenge || challenge.employeeId !== employeeId) return fail('Unknown challenge');
	if (challenge.used) return fail('Challenge already used');
	if (now > challenge.expiresAt) return fail('Challenge expired');
	if (!Array.isArray(frames) || frames.length !== challenge.steps.length) return fail('Incomplete challenge');
	for (let i = 0; i < frames.length; i++) {
		const f = frames[i];
		if (f.step !== challenge.steps[i]) return fail('Challenge steps out of order');
		if (!Array.isArray(f.descriptor) || f.descriptor.length !== DESCRIPTOR_LENGTH || !f.descriptor.every(Number.isFinite)) {
			return fail('Invalid face data');
		}
		if (f.step === 'TURN_LEFT' && !(f.yaw <= -0.12)) return fail('Head turn (left) not detected');
		if (f.step === 'TURN_RIGHT' && !(f.yaw >= 0.12)) return fail('Head turn (right) not detected');
		if (f.step === 'BLINK' && !(f.ear < 0.21)) return fail('Blink not detected');
		if (f.capturedAt < challenge.issuedAt - 1000 || f.capturedAt > now + 5000) return fail('Frame timing invalid');
		if (i > 0 && f.capturedAt < frames[i - 1].capturedAt) return fail('Frame timing invalid');
	}
	if (frames[frames.length - 1].capturedAt - frames[0].capturedAt < 600) return fail('Challenge completed implausibly fast');
	let maxPair = 0;
	let minPair = Infinity;
	for (let i = 0; i < frames.length; i++)
		for (let j = i + 1; j < frames.length; j++) {
			const d = euclidean(frames[i].descriptor, frames[j].descriptor);
			maxPair = Math.max(maxPair, d);
			minPair = Math.min(minPair, d);
		}
	if (minPair < 0.005) return fail('Frames are identical (possible photo or replay)');
	if (maxPair > 0.75) return fail('Frames do not show the same face');
	return { passed: true, reason: null };
}

export interface MatchResult {
	matched: boolean;
	distance: number;
}

export function matchTemplate(template: number[], frames: Frame[], threshold: number): MatchResult {
	const distance = Math.max(...frames.map((f) => euclidean(template, f.descriptor)));
	return { matched: distance <= threshold, distance: Math.round(distance * 1000) / 1000 };
}
