'use client';

import { Crosshair, MapPin, Plus } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import { useAdmin } from '@/components/admin-context';
import { Badge, Button, Card, CardHeader, Empty, ErrorNote, Field, Loading, PageHeader, Toggle, useApiData, useToast } from '@/components/ui';
import { api, errorText } from '@/lib/api';

const GeofenceMap = dynamic(() => import('./map'), { ssr: false, loading: () => <div className="grid h-full place-items-center text-[13px] text-muted">Loading map…</div> });

interface Loc {
	id: string;
	name: string;
	address: string | null;
	latitude: number;
	longitude: number;
	radiusMeters: number;
	maxAccuracyMeters: number;
	trustedIps: string | null;
	isActive: boolean;
	_count: { employees: number };
}
type Form = Omit<Loc, 'id' | '_count'>;
const BLANK: Form = { name: '', address: '', latitude: 12.9716, longitude: 77.5946, radiusMeters: 150, maxAccuracyMeters: 100, trustedIps: '', isActive: true };

export default function LocationsPage() {
	const { me } = useAdmin();
	const toast = useToast();
	const { data, error, reload } = useApiData(() => api<{ locations: Loc[] }>('/admin/org/reference'), []);
	const [editing, setEditing] = useState<{ id: string | null; f: Form } | null>(null);
	const [busy, setBusy] = useState(false);
	const [err, setErr] = useState<string | null>(null);

	if (!me.isSuper) return <ErrorNote message="Only the MD (Super Admin) can manage office locations." />;
	if (error) return <ErrorNote message={error} />;
	if (!data) return <Loading />;

	const f = editing?.f;
	const set = (patch: Partial<Form>) => setEditing((e) => (e ? { ...e, f: { ...e.f, ...patch } } : e));

	function useMyLocation() {
		if (!navigator.geolocation) return toast('err', 'Geolocation is not available in this browser');
		navigator.geolocation.getCurrentPosition(
			(p) => (set({ latitude: +p.coords.latitude.toFixed(6), longitude: +p.coords.longitude.toFixed(6) }), toast('ok', `Located within ±${Math.round(p.coords.accuracy)} m`)),
			(e) => toast('err', e.message),
			{ enableHighAccuracy: true, timeout: 15000 },
		);
	}

	async function save() {
		if (!editing) return;
		setBusy(true);
		setErr(null);
		const body = { ...editing.f, address: editing.f.address || null, trustedIps: editing.f.trustedIps || null };
		try {
			await api(editing.id ? `/admin/org/locations/${editing.id}` : '/admin/org/locations', { method: editing.id ? 'PATCH' : 'POST', body });
			toast('ok', 'Location saved');
			setEditing(null);
			reload();
		} catch (e) {
			setErr(errorText(e));
		} finally {
			setBusy(false);
		}
	}

	return (
		<>
			<PageHeader
				eyebrow="Configuration"
				title="Office locations"
				description="Each location is a geofence. Employees can only mark attendance inside their assigned office's radius."
				actions={!editing && <Button onClick={() => (setErr(null), setEditing({ id: null, f: BLANK }))}><Plus className="size-4" /> Add location</Button>}
			/>
			{editing && f ? (
				<Card className="mb-6 overflow-hidden">
					<div className="grid lg:grid-cols-[1fr_380px]">
						<div className="h-[440px] p-3 lg:h-auto lg:min-h-[520px]">
							<GeofenceMap
								lat={f.latitude}
								lng={f.longitude}
								radius={f.radiusMeters}
								onPick={(latitude, longitude) => set({ latitude: +latitude.toFixed(6), longitude: +longitude.toFixed(6) })}
								others={data.locations.filter((l) => l.id !== editing.id).map((l) => ({ lat: l.latitude, lng: l.longitude, radius: l.radiusMeters }))}
							/>
						</div>
						<div className="space-y-4 border-t border-line p-5 lg:border-t-0 lg:border-l">
							<h3 className="text-[15px] font-semibold">{editing.id ? 'Edit location' : 'New location'}</h3>
							<p className="text-[12.5px] text-muted">Click the map or drag the pin to the office entrance.</p>
							<Field label="Name"><input className="input" value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Head office" /></Field>
							<Field label="Address"><input className="input" value={f.address ?? ''} onChange={(e) => set({ address: e.target.value })} /></Field>
							<div className="grid grid-cols-2 gap-3">
								<Field label="Latitude"><input className="input num" type="number" step="0.000001" value={f.latitude} onChange={(e) => set({ latitude: Number(e.target.value) })} /></Field>
								<Field label="Longitude"><input className="input num" type="number" step="0.000001" value={f.longitude} onChange={(e) => set({ longitude: Number(e.target.value) })} /></Field>
							</div>
							<Button variant="secondary" size="sm" onClick={useMyLocation}><Crosshair className="size-4" /> Use my current location</Button>
							<Field label={`Geofence radius · ${f.radiusMeters} m`}>
								<input type="range" min={20} max={1000} step={10} value={f.radiusMeters} onChange={(e) => set({ radiusMeters: Number(e.target.value) })} className="w-full accent-[var(--color-accent)]" />
							</Field>
							<Field label="Max GPS accuracy (m)" hint="Readings less accurate than this are rejected."><input className="input" type="number" min={5} max={500} value={f.maxAccuracyMeters} onChange={(e) => set({ maxAccuracyMeters: Number(e.target.value) })} /></Field>
							<Field label="Trusted office IPs" hint="Optional. Comma-separated IPs or CIDR ranges of the office network; raises confidence."><input className="input num" value={f.trustedIps ?? ''} onChange={(e) => set({ trustedIps: e.target.value })} placeholder="203.0.113.10, 198.51.100.0/24" /></Field>
							<Toggle label="Active" description="Inactive locations cannot be assigned or punched at." checked={f.isActive} onChange={(v) => set({ isActive: v })} />
							{err && <ErrorNote message={err} />}
							<div className="flex justify-end gap-2 pt-2">
								<Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
								<Button onClick={save} loading={busy}>Save location</Button>
							</div>
						</div>
					</div>
				</Card>
			) : null}

			{data.locations.length === 0 && !editing ? (
				<Card><Empty icon={<MapPin className="size-5" />} title="No office locations" description="Add your first office to enable geofenced attendance." /></Card>
			) : (
				<div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
					{data.locations.map((l) => (
						<Card key={l.id} className="overflow-hidden">
							<div className="h-40 border-b border-line"><GeofenceMap lat={l.latitude} lng={l.longitude} radius={l.radiusMeters} /></div>
							<CardHeader title={l.name} subtitle={l.address ?? `${l.latitude.toFixed(5)}, ${l.longitude.toFixed(5)}`} action={l.isActive ? <Badge tone="in">Active</Badge> : <Badge>Inactive</Badge>} />
							<div className="flex items-center justify-between px-5 pb-4 text-[12.5px] text-muted">
								<span><span className="num text-ink">{l.radiusMeters} m</span> fence · ±{l.maxAccuracyMeters} m · {l._count.employees} employees</span>
								<button className="btn btn-ghost btn-sm" onClick={() => (setErr(null), setEditing({ id: l.id, f: { name: l.name, address: l.address, latitude: l.latitude, longitude: l.longitude, radiusMeters: l.radiusMeters, maxAccuracyMeters: l.maxAccuracyMeters, trustedIps: l.trustedIps, isActive: l.isActive } }), window.scrollTo({ top: 0, behavior: 'smooth' }))}>Edit</button>
							</div>
						</Card>
					))}
				</div>
			)}
		</>
	);
}
