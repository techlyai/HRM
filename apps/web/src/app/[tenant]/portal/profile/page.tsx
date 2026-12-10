'use client';

import { UserRound } from 'lucide-react';
import { usePortal } from '@/components/portal-context';
import { ModuleOff, PortalPageHeader } from '../_components/page-header';
import { ProfileView } from '../_components/views';

export default function Page() {
	const { me } = usePortal();
	return (
		<div className="rise">
			<PortalPageHeader title="My profile" subtitle="Your details and account security" icon={UserRound} />
			
			{me.modules.profile.enabled ? <ProfileView /> : <ModuleOff />}
		</div>
	);
}
