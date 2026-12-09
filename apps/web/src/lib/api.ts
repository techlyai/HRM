export class ApiError extends Error {
	constructor(
		message: string,
		public status: number,
		public body: unknown,
	) {
		super(message);
	}
}

function messageOf(body: unknown, fallback: string): string {
	const m = (body as { message?: unknown })?.message;
	if (Array.isArray(m)) return m.join('. ');
	if (typeof m === 'string') return m;
	return fallback;
}

/** JSON fetch against the same-origin API. Mutations carry the anti-CSRF client header. */
export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
	const method = init.method ?? (init.body !== undefined || init.form ? 'POST' : 'GET');
	const headers: Record<string, string> = { Accept: 'application/json' };
	if (method !== 'GET') headers['X-HRM-Client'] = '1';
	if (init.body !== undefined) headers['Content-Type'] = 'application/json';
	const res = await fetch(`/api${path}`, {
		method,
		headers,
		credentials: 'same-origin',
		body: init.form ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
		cache: 'no-store',
	});
	const text = await res.text();
	let body: unknown = null;
	try {
		body = text ? JSON.parse(text) : null;
	} catch {
		body = text;
	}
	if (!res.ok) throw new ApiError(messageOf(body, `Request failed (${res.status})`), res.status, body);
	return body as T;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');
