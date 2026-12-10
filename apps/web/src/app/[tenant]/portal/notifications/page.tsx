'use client';

import { Bell } from 'lucide-react';
import { usePortal } from '@/components/portal-context';
import { ModuleOff, PortalPageHeader } from '../_components/page-header';
import { NotificationsView } from '../_components/views';

export default function Page() {
	const { me } = usePortal();
	return (
		<div className="rise">
			<PortalPageHeader title="Notifications" subtitle="Updates on your requests" icon={Bell} />
			
			{me.modules.notifications.enabled ? <NotificationsView /> : <ModuleOff />}
		</div>
	);
}
