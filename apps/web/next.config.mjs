import { fileURLToPath } from 'node:url';

const API = process.env.API_ORIGIN ?? 'http://localhost:4000';

/** @type {import('next').NextConfig} */
const nextConfig = {
	reactStrictMode: true,
	// Docker images use the self-contained server; local `next start` keeps the normal build.
	...(process.env.NEXT_OUTPUT === 'standalone' ? { output: 'standalone', outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)) } : {}),
	poweredByHeader: false,
	async rewrites() {
		// The browser talks to one origin; session cookies stay first-party.
		return [{ source: '/api/:path*', destination: `${API}/api/:path*` }];
	},
	async headers() {
		return [
			{
				source: '/:path*',
				headers: [
					{ key: 'X-Frame-Options', value: 'DENY' },
					{ key: 'X-Content-Type-Options', value: 'nosniff' },
					{ key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
					{ key: 'Permissions-Policy', value: 'geolocation=(self), camera=(self), microphone=()' },
				],
			},
		];
	},
};

export default nextConfig;
