'use client';

import { CalendarRange } from 'lucide-react';
import { usePortal } from '@/components/portal-context';
import { ModuleOff, PortalPageHeader } from '../_components/page-header';
import { MonthlyView } from '../_components/views';
import { AttendanceTabs } from './_tabs';
export default function Page() {
	const { me } = usePortal();
	return (
		<div className="rise">
			<PortalPageHeader title="Attendance" subtitle="Your month at a glance" icon={CalendarRange} />
			<AttendanceTabs />
			{me.modules.monthlyAttendance.enabled ? <MonthlyView /> : <ModuleOff />}
		</div>
	);
}
