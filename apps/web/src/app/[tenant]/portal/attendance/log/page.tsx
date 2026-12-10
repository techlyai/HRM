'use client';

import { History } from 'lucide-react';
import { usePortal } from '@/components/portal-context';
import { ModuleOff, PortalPageHeader } from '../../_components/page-header';
import { HistoryView } from '../../_components/views';
import { AttendanceTabs } from '../_tabs';
export default function Page() {
	const { me } = usePortal();
	return (
		<div className="rise">
			<PortalPageHeader title="Attendance" subtitle="Every punch from the last 30 days" icon={History} />
			<AttendanceTabs />
			{me.modules.attendanceHistory.enabled ? <HistoryView /> : <ModuleOff />}
		</div>
	);
}
