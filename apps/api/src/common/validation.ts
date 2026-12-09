import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

/** Parse a request body with zod and turn failures into a 400 with readable messages. */
export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
	const r = schema.safeParse(data);
	if (!r.success) {
		const msg = r.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message));
		throw new BadRequestException(msg);
	}
	return r.data;
}

export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm');
export const zId = z.string().uuid();
