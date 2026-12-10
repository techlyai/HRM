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
			<BackHeader title="View" subtitle="Requests, attendance records and your details" />
			{list.length === 0 ? (
				<p className="text-[14px] text-muted">No modules are enabled for your company yet.</p>
			) : (
				<div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
					{list.map((m) => (
						<Link key={m.slug} href={`${base}/view/${m.slug}`} className="card group relative flex flex-col gap-3 p-4 transition hover:-translate-y-0.5 hover:shadow-lg active:scale-[0.98]">
							<span className="grid size-11 place-items-center rounded-2xl bg-accent-soft text-accent transition group-hover:bg-accent group-hover:text-accent-ink"><m.icon className="size-5" strokeWidth={1.8} /></span>
							<span>
								<span className="block text-[14.5px] leading-snug font-semibold">{m.label}</span>
								<span className="mt-0.5 block text-[12px] leading-snug text-muted">{m.desc}</span>
							</span>
							{m.key === 'notifications' && me.unreadNotifications > 0 && <span className="num absolute top-3 right-3 rounded-full bg-out px-2 py-0.5 text-[11px] text-white">{me.unreadNotifications}</span>}
							<ChevronRight className="absolute right-3 bottom-4 size-4 text-muted opacity-0 transition group-hover:opacity-100" />
						</Link>
					))}
				</div>
			)}
		</div>
	);
}
