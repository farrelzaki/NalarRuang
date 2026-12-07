/**
 * PetaDasar.tsx — komponen peta Leaflet paling sederhana: basemap OSM + tombol zoom, tanpa layer data.
 * [FR-01] Bentuk awal basemap pan/zoom (scaffolding awal proyek).
 * Status: saat ini TIDAK diimpor di mana pun (dicek dengan Grep "PetaDasar"); halaman /peta memakai PetaPilihan.tsx,
 * yang memilih PetaMapLibre.tsx atau PetaExplorer.tsx. Berkas ini dibiarkan sebagai contoh minimal Leaflet.
 */
import { useEffect, useRef } from 'react';
import L from 'leaflet';

/**
 * Peta dasar Visual Explorer. Satu-satunya tempat yang boleh menyentuh `L` adalah folder Map/ (CLAUDE.md).
 * Basemap OSM standar tanpa pewarnaan ulang, zoom di kanan bawah (design-system.md 8.18, 13.2).
 */
// Leaflet memakai urutan [lat, lng] (kebalikan GeoJSON yang [lng, lat]).
const PUSAT_JABODETABEK: L.LatLngExpression = [-6.2, 106.82];

type Props = {
    className?: string;
};

/** Komponen peta dasar: membuat peta Leaflet sekali saat dipasang dan menghapusnya saat dilepas. */
export default function PetaDasar({ className }: Props) {
    const wadah = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!wadah.current) return;

        // Zoom 11 ~ seluruh Jabodetabek terlihat; ubin raster dari server OSM publik.
        const peta = L.map(wadah.current, { zoomControl: false }).setView(PUSAT_JABODETABEK, 11);
        L.control.zoom({ position: 'bottomright' }).addTo(peta);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }).addTo(peta);

        return () => {
            peta.remove();
        };
    }, []);

    return <div ref={wadah} className={className} role="region" aria-label="Peta Jabodetabek" />;
}
