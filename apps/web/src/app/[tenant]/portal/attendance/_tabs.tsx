'use client';

import { usePathname } from 'next/navigation';
import { usePortal } from '@/components/portal-context';
import { SegmentLinks } from '../_components/page-header';

export function AttendanceTabs() {
	const { me, base } = usePortal();
	const items = [
		{ href: `${base}/attendance`, label: 'Calendar', on: me.modules.monthlyAttendance.enabled },
		{ href: `${base}/attendance/log`, label: 'Daily log', on: me.modules.attendanceHistory.enabled },
		{ href: `${base}/attendance/shift`, label: 'Shift & office', on: me.modules.shiftDetails.enabled },
	].filter((i) => i.on);
	return <SegmentLinks items={items} active={usePathname()} />;
}
