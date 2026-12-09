'use client';

/** Verhoeff check, mirrors the server's Aadhaar validation. */
const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
export function isValidAadhaar(n: string) {
	if (!/^[2-9]\d{11}$/.test(n)) return false;
	let c = 0;
	n.split('').reverse().forEach((ch, i) => (c = D[c][P[i % 8][Number(ch)]]));
	return c === 0;
}

export interface OcrResult {
	text: string;
	aadhaarNumber: string | null;
	name: string | null;
	dateOfBirth: string | null;
	gender: string | null;
}

/**
 * Optional OCR (runs in the browser with Tesseract; the image is not uploaded for OCR).
 * Results are suggestions only: the admin must confirm every field before saving.
 */
export async function extractAadhaar(file: File, onProgress?: (p: number) => void): Promise<OcrResult> {
	const { createWorker } = await import('tesseract.js');
	const worker = await createWorker('eng', 1, { logger: (m: { status: string; progress: number }) => m.status === 'recognizing text' && onProgress?.(m.progress) });
	try {
		const { data } = await worker.recognize(file);
		const text = data.text;
		const candidates = [...text.matchAll(/(\d{4})\s?(\d{4})\s?(\d{4})/g)].map((m) => m[1] + m[2] + m[3]);
		const aadhaarNumber = candidates.find(isValidAadhaar) ?? null;
		const dobMatch = text.match(/(\d{2})[\/\-](\d{2})[\/\-](\d{4})/);
		const dateOfBirth = dobMatch ? `${dobMatch[3]}-${dobMatch[2]}-${dobMatch[1]}` : null;
		const gender = /\bfemale\b/i.test(text) ? 'FEMALE' : /\bmale\b/i.test(text) ? 'MALE' : null;
		// The name is usually the line just above the DOB line on the front of the card.
		const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
		const dobIdx = lines.findIndex((l) => /DOB|Birth|\d{2}\/\d{2}\/\d{4}/i.test(l));
		const nameLine = dobIdx > 0 ? lines[dobIdx - 1] : null;
		const name = nameLine && /^[A-Za-z .]{3,60}$/.test(nameLine) ? nameLine.replace(/\s+/g, ' ') : null;
		return { text, aadhaarNumber, name, dateOfBirth, gender };
	} finally {
		await worker.terminate();
	}
}
