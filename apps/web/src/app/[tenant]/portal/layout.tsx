'use client';

import { useParams, useRouter } from 'next/navigation';
import { ReactNode, useCallback, useEffect, useState } from 'react';
import { PortalCtx, PortalMe } from '@/components/portal-context';
import { ErrorNote, Loading } from '@/components/ui';
import { api, ApiError, errorText } from '@/lib/api';
import { Login } from './_components/login';
import { PortalShell } from './_components/shell';

export default function PortalLayout({ children }: { children: ReactNode }) {
	const { tenant } = useParams<{ tenant: string }>();
	const router = useRouter();
	const [me, setMe] = useState<PortalMe | null>(null);
	const [state, setState] = useState<'loading' | 'login' | 'ready' | 'error'>('loading');
	const [loadErr, setLoadErr] = useState<string | null>(null);
	const base = `/${tenant}/portal`;

	const load = useCallback(() => {
		api<PortalMe>('/portal/me')
			.then((m) => {
				if (m.tenant.slug !== tenant) return router.replace(`/${m.tenant.slug}/portal`);
				setMe(m);
				setState('ready');
			})
			.catch((e) => {
				if (e instanceof ApiError && e.status === 401) setState('login');
				else (setLoadErr(errorText(e)), setState('error'));
			});
	}, [tenant, router]);
	useEffect(load, [load]);

	if (state === 'loading') return <Loading label="Opening your portal" />;
	if (state === 'error') return <div className="mx-auto max-w-md p-6"><ErrorNote message={loadErr ?? 'Something went wrong'} /></div>;
	if (state === 'login' || !me) return <Login tenant={tenant} onDone={load} />;

	async function logout() {
		await api('/portal/logout', { method: 'POST' }).catch(() => {});
		setMe(null);
		setState('login');
	}

	return (
		<PortalCtx.Provider value={{ me, reload: load, base }}>
			<PortalShell me={me} base={base} onLogout={logout}>
				{children}
			</PortalShell>
		</PortalCtx.Provider>
	);
}
