'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ErrorNote, Loading } from '@/components/ui';
import { errorText } from '@/lib/api';
import { getSetupStatus } from '@/lib/setup';

/** Entry point: first run goes to company setup, afterwards to sign-in. */
export default function Home() {
	const router = useRouter();
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		getSetupStatus()
			.then((s) => router.replace(s.configured ? '/login' : '/setup'))
			.catch((e) => setError(errorText(e)));
	}, [router]);

	if (error)
		return (
			<div className="mx-auto grid min-h-dvh max-w-md place-items-center px-6">
				<ErrorNote message={`Cannot reach the server. ${error}`} />
			</div>
		);
	return <Loading label="Opening" />;
}
