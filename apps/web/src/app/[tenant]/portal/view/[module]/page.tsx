'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { usePortal } from '@/components/portal-context';
import { Loading } from '@/components/ui';

/** Old /view/<module> links (bookmarks, earlier builds) forward to the new pages. */
const MOVED: Record<string, string> = {
	leave: 'requests/leave',
	permission: 'requests/permission',
	'missed-punch': 'requests/missed-punch',
	'week-off': 'requests/week-off',
	history: 'attendance/log',
	monthly: 'attendance',
	shift: 'attendance/shift',
	holidays: 'holidays',
	profile: 'profile',
	notifications: 'notifications',
};

export default function Moved() {
	const { module } = useParams<{ module: string }>();
	const { base } = usePortal();
	const router = useRouter();
	useEffect(() => router.replace(MOVED[module] ? `${base}/${MOVED[module]}` : `${base}/view`), [module, base, router]);
	return <Loading />;
}
