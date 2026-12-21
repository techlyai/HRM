'use client';

import { CalendarOff, FileClock, PlaneTakeoff, Timer } from 'lucide-react';
import { useParams } from 'next/navigation';
import { Suspense } from 'react';
import { usePortal } from '@/components/portal-context';
import { Loading } from '@/components/ui';
import { requestTypes } from '../../_components/nav';
import { ModuleOff, PortalPageHeader, SegmentLinks } from '../../_components/page-header';
import { Kind, RequestModule } from '../../_components/request-module';

const META: Record<Kind, { key: 'leave' | 'permission' | 'missedPunch' | 'weekOff'; title: string; sub: string; icon: typeof Timer }> = {
	leave: { key: 'leave', title: 'Leave', sub: 'Apply for leave and track approvals', icon: PlaneTakeoff },
	permission: { key: 'permission', title: 'Permission', sub: 'A few hours away during work', icon: Timer },
	'missed-punch': { key: 'missedPunch', title: 'Missed punch', sub: 'Forgot to mark IN or OUT? Ask for it to be added', icon: FileClock },
	'week-off': { key: 'weekOff', title: 'Week off', sub: 'Ask for your day off this week and track approvals', icon: CalendarOff },
};

export default function RequestPage() {
	const { type } = useParams<{ type: string }>();
	const { me, base } = usePortal();
	const meta = META[type as Kind];
	if (!meta) return <ModuleOff />;
	const tabs = requestTypes(me, base).map((t) => ({ href: t.href, label: t.label }));
	return (
		<div className="rise">
			<PortalPageHeader title={meta.title} subtitle={meta.sub} icon={meta.icon} />
			<SegmentLinks items={tabs} active={`${base}/requests/${type}`} />
			{me.modules[meta.key]?.enabled ? (
				<Suspense fallback={<Loading />}>
					<RequestModule key={type} kind={type as Kind} />
				</Suspense>
			) : (
				<ModuleOff />
			)}
		</div>
	);
}
