'use client';

import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { Circle, MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { useEffect } from 'react';

const pin = L.divIcon({
	className: '',
	html: '<div style="width:22px;height:22px;border-radius:50% 50% 50% 0;background:#1f3a2e;transform:rotate(-45deg);border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35)"></div>',
	iconSize: [22, 22],
	iconAnchor: [11, 22],
});

function Clicker({ onPick }: { onPick: (lat: number, lng: number) => void }) {
	useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) });
	return null;
}
function Recenter({ lat, lng }: { lat: number; lng: number }) {
	const map = useMap();
	useEffect(() => {
		map.setView([lat, lng], Math.max(map.getZoom(), 16));
	}, [lat, lng, map]);
	return null;
}

export default function GeofenceMap({ lat, lng, radius, onPick, others = [] }: { lat: number; lng: number; radius: number; onPick?: (lat: number, lng: number) => void; others?: { lat: number; lng: number; radius: number }[] }) {
	return (
		<MapContainer center={[lat, lng]} zoom={16} className="h-full w-full rounded-xl" scrollWheelZoom>
			<TileLayer attribution='&copy; OpenStreetMap contributors' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
			{others.map((o, i) => (
				<Circle key={i} center={[o.lat, o.lng]} radius={o.radius} pathOptions={{ color: '#8a8a80', weight: 1, fillOpacity: 0.08 }} />
			))}
			<Circle center={[lat, lng]} radius={radius} pathOptions={{ color: '#b08d3c', weight: 2, fillColor: '#b08d3c', fillOpacity: 0.15 }} />
			<Marker
				position={[lat, lng]}
				icon={pin}
				draggable={!!onPick}
				eventHandlers={{ dragend: (e) => onPick?.((e.target as L.Marker).getLatLng().lat, (e.target as L.Marker).getLatLng().lng) }}
			/>
			{onPick && <Clicker onPick={onPick} />}
			<Recenter lat={lat} lng={lng} />
		</MapContainer>
	);
}
