'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { usePortal } from '@/components/portal-context';
import { Loading } from '@/components/ui';
import { requestTypes } from '../_components/nav';

export default function RequestsIndex() {
	const { me, base } = usePortal();
	const router = useRouter();
	const first = requestTypes(me, base)[0]?.href ?? base;
	useEffect(() => router.replace(first), [router, first]);
	return <Loading />;
}
