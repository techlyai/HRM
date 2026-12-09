'use client';

import { Bell, CalendarClock, CalendarDays, CalendarRange, ChevronRight, Clock, FileClock, History, PlaneTakeoff, UserRound } from 'lucide-react';
import Link from 'next/link';
import { usePortal } from '@/components/portal-context';
import { BackHeader } from './shared';

const MODULES = [
	{ slug: 'missed-punch', key: 'missedPunch', label: 'Missed punch', desc: 'Forgot to mark IN or OUT', icon: FileClock },
	{ slug: 'leave', key: 'leave', label: 'Leave', desc: 'Apply and track leave', icon: PlaneTakeoff },
	{ slug: 'permission', key: 'permission', label: 'Permission', desc: 'Short time away during work', icon: Clock },
	{ slug: 'history', key: 'attendanceHistory', label: 'Attendance history', desc: 'Your recent punches', icon: History },
	{ slug: 'monthly', key: 'monthlyAttendance', label: 'Monthly attendance', desc: 'Calendar and summary', icon: CalendarRange },
	{ slug: 'shift', key: 'shiftDetails', label: 'Shift details', desc: 'Timings and office', icon: CalendarClock },
	{ slug: 'holidays', key: 'holidayCalendar', label: 'Holiday calendar', desc: 'Company holidays', icon: CalendarDays },
	{ slug: 'profile', key: 'profile', label: 'Profile', desc: 'Your details and security', icon: UserRound },
	{ slug: 'notifications', key: 'notifications', label: 'Notifications', desc: 'Updates on your requests', icon: Bell },
] as const;

export default function ViewHub() {
	const { me, base } = usePortal();
	const list = MODULES.filter((m) => me.modules[m.key].enabled);
	return (
		<div className="rise">
			<BackHeader title="View" />
			{list.length === 0 ? (
				<p className="text-[14px] text-muted">No modules are enabled for your company yet.</p>
			) : (
				<div className="card divide-y divide-line overflow-hidden">
					{list.map((m) => (
						<Link key={m.slug} href={`${base}/view/${m.slug}`} className="flex items-center gap-4 px-4 py-4 transition active:bg-surface-2">
							<span className="grid size-11 place-items-center rounded-2xl bg-accent-soft text-accent"><m.icon className="size-5" strokeWidth={1.8} /></span>
							<span className="min-w-0 flex-1">
								<span className="block text-[15px] font-medium">{m.label}</span>
								<span className="block text-[12.5px] text-muted">{m.desc}</span>
							</span>
							{m.key === 'notifications' && me.unreadNotifications > 0 && <span className="num rounded-full bg-out px-2 py-0.5 text-[11px] text-white">{me.unreadNotifications}</span>}
							<ChevronRight className="size-4 text-muted" />
						</Link>
					))}
				</div>
			)}
		</div>
	);
}
