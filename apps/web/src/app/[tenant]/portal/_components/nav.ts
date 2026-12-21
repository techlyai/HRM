import { Bell, CalendarClock, CalendarDays, CalendarOff, CalendarRange, FileClock, History, Home, LucideIcon, PlaneTakeoff, Timer, UserRound } from 'lucide-react';
import type { PortalMe } from '@/components/portal-context';

export interface NavItem {
	href: string;
	label: string;
	icon: LucideIcon;
	/** Extra text shown on service tiles (VIEW page). */
	desc: string;
	badge?: number;
}
export interface NavGroup {
	label: string | null;
	items: NavItem[];
}

/** One source of truth for the employee portal's navigation: sidebar, VIEW page and mobile menu all read this. */
export function portalNav(me: PortalMe, base: string): NavGroup[] {
	const m = me.modules;
	const groups: { label: string | null; items: (NavItem & { on: boolean })[] }[] = [
		{ label: null, items: [{ href: base, label: 'Home', icon: Home, desc: 'Today at a glance', on: true }] },
		{
			label: 'Attendance',
			items: [
				{ href: `${base}/attendance`, label: 'Calendar', icon: CalendarRange, desc: 'Month view and summary', on: m.monthlyAttendance.enabled },
				{ href: `${base}/attendance/log`, label: 'Daily log', icon: History, desc: 'Every punch, day by day', on: m.attendanceHistory.enabled },
				{ href: `${base}/attendance/shift`, label: 'Shift & office', icon: CalendarClock, desc: 'Timings and location', on: m.shiftDetails.enabled },
			],
		},
		{
			label: 'Requests',
			items: [
				{ href: `${base}/requests/leave`, label: 'Leave', icon: PlaneTakeoff, desc: 'Apply and track leave', on: m.leave.enabled },
				{ href: `${base}/requests/permission`, label: 'Permission', icon: Timer, desc: 'A few hours away', on: m.permission.enabled },
				{ href: `${base}/requests/missed-punch`, label: 'Missed punch', icon: FileClock, desc: 'Forgot to mark IN or OUT', on: m.missedPunch.enabled },
				{ href: `${base}/requests/week-off`, label: 'Week off', icon: CalendarOff, desc: 'Ask for your day off this week', on: !!m.weekOff?.enabled },
			],
		},
		{
			label: 'Company',
			items: [
				{ href: `${base}/holidays`, label: 'Holidays', icon: CalendarDays, desc: 'Holiday calendar', on: m.holidayCalendar.enabled },
				{ href: `${base}/notifications`, label: 'Notifications', icon: Bell, desc: 'Updates on your requests', on: m.notifications.enabled, badge: me.unreadNotifications || undefined },
			],
		},
		{ label: 'Account', items: [{ href: `${base}/profile`, label: 'My profile', icon: UserRound, desc: 'Details, face and password', on: m.profile.enabled }] },
	];
	return groups
		.map((g) => ({ label: g.label, items: g.items.filter((i) => i.on).map(({ on: _on, ...i }) => i) }))
		.filter((g) => g.items.length > 0);
}

/** Request types an employee can raise, for the "New request" sheet and quick actions. */
export function requestTypes(me: PortalMe, base: string) {
	return portalNav(me, base).find((g) => g.label === 'Requests')?.items ?? [];
}

export function isActive(pathname: string, href: string, base: string) {
	if (href === base) return pathname === base;
	if (href === `${base}/attendance`) return pathname === href;
	return pathname === href || pathname.startsWith(`${href}/`);
}
