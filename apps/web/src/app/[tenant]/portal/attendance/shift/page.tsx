'use client';

import { CalendarClock } from 'lucide-react';
import { usePortal } from '@/components/portal-context';
import { ModuleOff, PortalPageHeader } from '../../_components/page-header';
import { ShiftView } from '../../_components/views';
import { AttendanceTabs } from '../_tabs';
export default function Page() {
	const { me } = usePortal();
	return (
		<div className="rise">
			<PortalPageHeader title="Attendance" subtitle="Your shift, office and manager" icon={CalendarClock} />
			<AttendanceTabs />
			{me.modules.shiftDetails.enabled ? <ShiftView /> : <ModuleOff />}
		</div>
	);
}
