'use client';

import { CalendarDays } from 'lucide-react';
import { usePortal } from '@/components/portal-context';
import { ModuleOff, PortalPageHeader } from '../_components/page-header';
import { HolidaysView } from '../_components/views';

export default function Page() {
	const { me } = usePortal();
	return (
		<div className="rise">
			<PortalPageHeader title="Holidays" subtitle="Company holiday calendar" icon={CalendarDays} />
			
			{me.modules.holidayCalendar.enabled ? <HolidaysView /> : <ModuleOff />}
		</div>
	);
}
