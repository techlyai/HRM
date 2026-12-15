import { distanceMeters, isValidCoordinate } from '../common/geo';
import type { TenantSettings } from '../settings/settings.schema';

/**
 * Layered location verification. Browser GPS is self-reported and can be spoofed, so the geofence
 * check alone is never treated as proof. Each signal adjusts a 0-100 confidence score and adds a flag,
 * and both are stored with every punch so reviewers can see why a punch was trusted.
 *
 * Hard rejections (never accepted, regardless of score):
 *  - no / invalid coordinates, no office location assigned
 *  - reported accuracy worse than the location's maximum
 *  - outside the geofence (distance > radius + tolerance)
 *  - stale position (device fix older than allowed)
 *  - confidence below the tenant's minimum
 */

export const OUTSIDE_GEOFENCE_MESSAGE =
	'You are outside your assigned office location. Please reach your office location to mark attendance.';

export interface LocationInput {
	latitude: number;
	longitude: number;
	accuracy: number;
	/** Device timestamp of the GPS fix (ms since epoch), from GeolocationPosition.timestamp */
	positionTimestamp?: number | null;
	deviceId?: string | null;
	ip?: string | null;
	faceVerified?: boolean;
	faceRequired?: boolean;
}

export interface OfficeFence {
	id: string;
	latitude: number;
	longitude: number;
	radiusMeters: number;
	maxAccuracyMeters: number;
	trustedIps?: string | null;
}

export interface PriorPunch {
	latitude: number | null;
	longitude: number | null;
	accuracyMeters: number | null;
	serverTime: Date;
	deviceId: string | null;
}

export interface Verification {
	accepted: boolean;
	reason: string | null;
	confidence: number;
	flags: string[];
	distanceMeters: number | null;
}

export function ipMatches(ip: string | null | undefined, trusted: string | null | undefined): boolean {
	if (!ip || !trusted) return false;
	const clean = ip.replace(/^::ffff:/, '');
	return trusted
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean)
		.some((rule) => (rule.endsWith('*') ? clean.startsWith(rule.slice(0, -1)) : clean === rule));
}

export function verifyLocation(
	input: LocationInput,
	fence: OfficeFence | null,
	policy: TenantSettings['geofence'],
	prior: PriorPunch | null,
	now: Date = new Date(),
): Verification {
	const flags: string[] = [];
	const reject = (reason: string, distance: number | null = null, confidence = 0): Verification => ({
		accepted: false,
		reason,
		confidence,
		flags,
		distanceMeters: distance,
	});

	if (!fence) return reject('No active office location is assigned to you. Please contact your administrator.');
	if (!isValidCoordinate(input.latitude, input.longitude) || !Number.isFinite(input.accuracy) || input.accuracy < 0) {
		flags.push('INVALID_COORDINATES');
		return reject('Your location could not be read. Please enable location access and try again.');
	}

	const distance = Math.round(distanceMeters(input.latitude, input.longitude, fence.latitude, fence.longitude) * 10) / 10;
	const limit = fence.radiusMeters + policy.toleranceMeters;
	let score = 100;

	// 1. Accuracy. A coarse fix is still conclusive when its whole uncertainty circle lies
	// inside the fence (e.g. 1 m from the pin at ±111 m with a 340 m radius): accept it with a
	// lower score. Only reject when the reading is too coarse to tell inside from outside.
	const circleInside = distance + input.accuracy <= limit;
	if (input.accuracy > fence.maxAccuracyMeters && circleInside) {
		flags.push('LOW_ACCURACY_INSIDE');
		score -= 20;
	} else if (input.accuracy > fence.maxAccuracyMeters) {
		flags.push('LOW_ACCURACY');
		return reject(
			`Your location is not precise enough (±${Math.round(input.accuracy)} m). Move to an open area or turn on precise location and try again.`,
			distance,
		);
	}
	if (input.accuracy === 0 || (input.accuracy < 3 && Number.isInteger(input.accuracy))) {
		// Real receivers rarely report exactly 0 or a tiny round number; mock-location apps often do.
		flags.push('SUSPICIOUS_ACCURACY');
		score -= 25;
	} else if (input.accuracy > fence.maxAccuracyMeters * 0.6 && input.accuracy <= fence.maxAccuracyMeters) {
		flags.push('WEAK_ACCURACY');
		score -= 10;
	}

	// 2. Geofence
	if (distance > limit) {
		flags.push('OUTSIDE_GEOFENCE');
		return reject(OUTSIDE_GEOFENCE_MESSAGE, distance);
	}
	if (distance + input.accuracy > limit) {
		// The uncertainty circle crosses the fence edge.
		flags.push('NEAR_BOUNDARY');
		score -= 15;
	}

	// 3. Freshness of the fix
	if (input.positionTimestamp) {
		const ageSec = (now.getTime() - input.positionTimestamp) / 1000;
		if (ageSec > policy.maxPositionAgeSeconds) {
			flags.push('STALE_POSITION');
			return reject('Your location reading is out of date. Please refresh your location and try again.', distance);
		}
		if (ageSec < -120) {
			flags.push('CLOCK_SKEW');
			score -= 15;
		}
	} else {
		flags.push('NO_POSITION_TIMESTAMP');
		score -= 10;
	}

	// 4. Consistency with the previous accepted punch
	if (prior?.latitude != null && prior.longitude != null) {
		const meters = distanceMeters(prior.latitude, prior.longitude, input.latitude, input.longitude);
		const hours = Math.max((now.getTime() - prior.serverTime.getTime()) / 3_600_000, 1 / 3600);
		const kmh = meters / 1000 / hours;
		if (kmh > policy.maxTravelSpeedKmh && meters > 1000) {
			flags.push('IMPOSSIBLE_TRAVEL');
			score -= 40;
		}
		if (prior.latitude === input.latitude && prior.longitude === input.longitude && prior.accuracyMeters === input.accuracy) {
			// Bit-identical repeat readings are a strong sign of a replayed or fixed mock location.
			flags.push('IDENTICAL_READING');
			score -= 30;
		}
	}

	// 5. Device continuity
	if (!input.deviceId) {
		flags.push('NO_DEVICE_ID');
		score -= 10;
	} else if (prior?.deviceId && prior.deviceId !== input.deviceId) {
		flags.push('NEW_DEVICE');
		if (policy.blockNewDevice) {
			return reject('This device is not recognised for your attendance. Please contact your administrator.', distance);
		}
		score -= 15;
	}

	// 6. Positive signals
	if (ipMatches(input.ip, fence.trustedIps)) {
		flags.push('OFFICE_NETWORK');
		score += 15;
	}
	if (input.faceVerified) {
		flags.push('FACE_VERIFIED');
		score += 10;
	} else if (input.faceRequired) {
		flags.push('FACE_NOT_VERIFIED');
		return reject('Face verification is required before marking attendance.', distance);
	}

	const confidence = Math.max(0, Math.min(100, score));
	if (confidence < policy.minConfidence) {
		flags.push('LOW_CONFIDENCE');
		return reject(
			'We could not verify this attendance attempt. Please try again from your office, or raise a missed punch request.',
			distance,
			confidence,
		);
	}
	return { accepted: true, reason: null, confidence, flags, distanceMeters: distance };
}
