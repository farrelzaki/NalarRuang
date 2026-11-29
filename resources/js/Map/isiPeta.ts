/**
 * Isi peta yang tidak bergantung pada pustaka peta: teks popup, label jenis, warna titik.
 * Dipakai bersama oleh PetaExplorer (Leaflet) dan PetaMapLibre agar teksnya selalu sama.
 */
import type { Feature } from 'geojson';
import { bahasaAktif, pilihTeks } from '@/lib/bahasa';

export function esc(s: unknown): string {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export const tr = (id: string, en: string) => pilihTeks(bahasaAktif(), id, en);

export const ponsel = () => window.innerWidth < 768;

export function popupHtml(jenis: string, judul: string, isi: string, sumber: string): string {
    return `<div class="nr-popup" role="dialog" aria-label="${esc(judul)}">
        <div class="nr-popup__top"><div><div class="nr-eyebrow">${esc(jenis)}</div><h3 class="nr-popup__title">${esc(judul)}</h3></div></div>
        <p class="nr-popup__body" style="white-space: pre-line; line-height: 1.6; margin-top: 6px; margin-bottom: 8px;">${esc(isi)}</p>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-top:4px">
            <span class="nr-popup__src">${esc(sumber)}</span>
            <button type="button" class="nr-linkcaps" data-detail>${esc(tr('Lihat detail', 'View details'))}
                <svg class="nr-svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
            </button>
        </div></div>`;
}

const JENIS_LABEL: Record<string, [string, string]> = {
    banjir: ['Bahaya banjir', 'Flood hazard'], banjir_tampil: ['Kerawanan banjir', 'Flood susceptibility'], genangan: ['Genangan banjir 2020', '2020 flooding'], rth: ['Ruang terbuka hijau', 'Green open space'], poi: ['Tempat aktivitas', 'Activity spot'],
    akses: ['Akses disabilitas', 'Disability access'], trotoar: ['Trotoar', 'Sidewalk'], krl: ['Jalur KRL', 'KRL line'], mrt: ['Jalur MRT', 'MRT line'],
    lrt: ['Jalur LRT', 'LRT line'], stasiun: ['Stasiun', 'Station'], halte: ['Halte', 'Bus stop'], tol: ['Gerbang tol', 'Toll gate'],
    ganjil_genap: ['Ruas ganjil-genap', 'Odd-even road'], bus: ['Rute bus kota', 'City bus route'], udara: ['Kualitas udara', 'Air quality'],
    proyek: ['Proyek infrastruktur', 'Infrastructure project'], stasiun_rencana: ['Stasiun rencana', 'Planned station'],
    rdtr: ['Rencana Detail Tata Ruang', 'Detailed Spatial Plan'],
};

const ISTILAH_EN: Record<string, string> = {
    Kafe: 'Café', Restoran: 'Restaurant', 'Makanan cepat saji': 'Fast food', Mal: 'Mall', Perpustakaan: 'Library', rendah: 'low', sedang: 'medium', tinggi: 'high',
    'Dalam pembangunan': 'Under construction', 'dalam pembangunan': 'under construction', rencana: 'planned', Permukiman: 'Residential', permukiman: 'residential',
};
export const istilah = (v: unknown) => (bahasaAktif() === 'en' ? (ISTILAH_EN[String(v)] ?? String(v)) : String(v));

export function labelJenis(jenis: string): string {
    const l = JENIS_LABEL[jenis];
    return l ? tr(l[0], l[1]) : tr('Fitur', 'Feature');
}

export function deskripsi(p: Record<string, any>): string {
    switch (p.jenis) {
        case 'banjir': return tr(`Indeks bahaya banjir kelas ${p.kelas ?? '—'} menurut kajian InaRISK.`, `Flood hazard index: ${istilah(p.kelas ?? '—')} class, per the InaRISK assessment.`);
        case 'rth': return (p.nama ? `${p.nama}. ` : '') + tr('Ruang terbuka hijau publik.', 'Public green open space.');
        case 'poi': return p.kategori ? `${istilah(p.kategori)}.` : tr('Tempat makan dan nongkrong.', 'A place to eat and hang out.');
        case 'stasiun': return `${p.moda ? String(p.moda).toUpperCase() : tr('Stasiun', 'Station')}${p.lin ? ` · ${tr('Lin', 'Line')} ${p.lin}` : ''}.`;
        case 'krl': case 'mrt': case 'lrt': return p.nama ?? tr('Jalur kereta.', 'Railway line.');
        case 'udara': {
            const kelas: Record<string, [string, string]> = {
                sehat: ['relatif bersih', 'relatively clean'], kurang_sehat: ['sedang', 'moderate'], tidak_sehat: ['relatif tercemar', 'relatively polluted'], berbahaya: ['berbahaya', 'hazardous'],
            };
            const k = kelas[String(p.kategori)] ?? ['—', '—'];
            const pm = p.pm25 != null ? `PM2.5 ${Math.round(Number(p.pm25))} µg/m³ (${p.kali_baku_mutu}× ${tr('baku mutu tahunan', 'annual standard')} 15 µg/m³), ${p.tahun}` : '';
            const wilayah = [p.kecamatan, p.kota].filter(Boolean).join(', ');
            return `${tr('Udara', 'Air')} ${tr(k[0], k[1])}.${pm ? `
${pm}.` : ''}${wilayah ? `
${wilayah}.` : ''}`;
        }
        case 'bus': {
            const rute = [p.asal, p.tujuan].filter(Boolean).join(' – ');
            return `${p.operator ?? tr('Bus kota', 'City bus')}${p.koridor ? ` · ${tr('Koridor', 'Corridor')} ${p.koridor}` : ''}${rute ? `
${rute}` : ''}${p.jam_operasi ? `
${tr('Jam operasi', 'Operating hours')} ${p.jam_operasi}` : ''}${p.kota ? `
${p.kota}` : ''}`;
        }
        case 'brt': return `${tr('Koridor', 'Corridor')} ${p.koridor ?? ''}${p.nama ? ` · ${p.nama}` : ''}.`;
        case 'stasiun_rencana': return `${p.lin ? `${p.lin}. ` : ''}${Number(p.tahun) >= 2045 ? tr('Rencana jangka panjang JUTPI3 (2045).', 'Long-term JUTPI3 plan (2045).') : tr(`Rencana mulai ${p.tahun}.`, `Planned from ${p.tahun}.`)}`;
        case 'proyek': return `${p.status ? istilah(p.status) : tr('Proyek', 'Project')}${Number(p.tahun) >= 2045 ? tr(', rencana jangka panjang JUTPI3 (2045)', ', long-term JUTPI3 plan (2045)') : p.tahun ? `, target ${p.tahun}` : tr(', belum ada target tahun', ', no target year yet')}.`;
        case 'banjir_tampil': {
            const arti: Record<number, [string, string]> = { 1: ['Cukup rawan tergenang', 'Somewhat flood-prone'], 2: ['Rawan tergenang', 'Flood-prone'], 3: ['Sangat rawan tergenang', 'Highly flood-prone'] };
            const a = arti[Number(p.tingkat)] ?? arti[2];
            return tr(`${a[0]}: indeks bahaya InaRISK ${p.indeks}. Dihitung dari bentuk lahan (ketinggian, kemiringan, jarak ke sungai), bukan persen peluang dan bukan riwayat banjir.`,
                `${a[1]}: InaRISK hazard index ${String(p.indeks).replace(/,/g, '.')}. Derived from landform (elevation, slope, distance to rivers), not a probability or flood history.`);
        }
        case 'genangan': return tr('Tergenang saat banjir 1 Januari 2020, menurut peta BNPB.', 'Flooded on 1 January 2020, per the BNPB map.');
        case 'ganjil_genap': return tr('Ganjil-genap (Pergub DKI 88/2019): Senin–Jumat 06.00–10.00 & 16.00–21.00 WIB.', 'Odd-even plates (Jakarta Gov. Reg. 88/2019): Mon–Fri 06:00–10:00 & 16:00–21:00.');
        case 'akses': return tr('Fasilitas ditandai ramah kursi roda.', 'Facility marked as wheelchair-friendly.');
        case 'rdtr': return tr(`Rencana Detail Tata Ruang DKI Jakarta 2022 (${p.NAMOBJ ?? p.NAMZON_1 ?? p.ZONA ?? 'Zonasi'}).`, `Jakarta 2022 Detailed Spatial Plan (${istilah(p.NAMOBJ ?? p.NAMZON_1 ?? p.ZONA ?? 'Zoning')}).`);
        default: return p.nama ?? '';
    }
}

/** Warna titik fasilitas Ekosistem Mikro: oranye kafe & restoran, hijau taman, biru mal & belanja. */
export function warnaEkosistem(f: Feature): string {
    const p = f.properties ?? {};
    const kat = String(p.kategori ?? p.jenis ?? p.nama ?? '').toLowerCase();
    if (kat.includes('kafe') || kat.includes('cafe') || kat.includes('restoran') || kat.includes('restaurant') || kat.includes('kuliner') || kat.includes('makanan') || kat.includes('kopi') || kat.includes('coffee')) return '#d97706';
    if (kat.includes('taman') || kat.includes('rth') || kat.includes('park')) return '#22c55e';
    return '#0284c7';
}

/** Isi popup per fitur: [jenis, judul, isi, sumber]. Layer RDTR punya susunan sendiri. */
export type IsiPopup = [string, string, string, string];

export function isiPopupUmum(p: Record<string, any>): IsiPopup {
    return [labelJenis(p.jenis), p.nama ?? labelJenis(p.jenis), deskripsi(p), `${tr('Sumber', 'Source')}: ${p.sumber ?? 'OSM'}`];
}

export function isiPopupRdtr(p: Record<string, any>): IsiPopup {
    const namaZona = p.NAMZON_1 ?? p.namzon_1 ?? p.NAMOBJ ?? p.NAMZON ?? p.NAMSZN ?? p.ZONA ?? p.peruntukan ?? 'Zonasi RDTR';
    const kodeZona = p.KODSZN_1 ?? p.kodszn_1 ?? p.KODZON_1 ?? p.kodzon_1 ?? p.KODZON ?? p.KODE ?? '—';
    return [tr('Rencana Detail Tata Ruang', 'Detailed Spatial Plan'), namaZona, `${tr('Kode Zona', 'Zone Code')}: ${kodeZona}`, `${tr('Sumber', 'Source')}: Satu Data DKI Jakarta`];
}

/** Isi popup sesuai layer asal fitur. */
export function isiPopup(layer: string, p: Record<string, any>, idFitur?: unknown): IsiPopup {
    if (layer === 'rdtr') return isiPopupRdtr(p);
    return isiPopupUmum(p);
}

/** Atribusi sumber data yang tampil di pojok peta (HTML). */
export const ATRIBUSI_DATA =
    'Transit: <a href="https://data.commute.shiorilabs.id/">Commute Data Platform</a> (ODbL) · Banjir: InaRISK & BNPB · Zona: RDTR DKI 2022 · PM2.5: SatPM ACAG (CC BY 4.0) · Bus Bodetabek: Opentransum · Rencana 2045: JUTPI3 via <a href="https://modahub.petakpeta.com/atribusi">ModaHub</a> (CC BY-NC 4.0)';

/* ---------------- Geometri bilah alat (Titik dan Area) ---------------- */

const R_BUMI = 6_371_008.8;
const RAD = Math.PI / 180;

/** Lingkaran radius `meter` di sekitar titik, sebagai cincin [lng, lat] tertutup (cukup akurat untuk < 10 km). */
export function lingkaranCincin(pusat: { lat: number; lng: number }, meter: number, sisi = 64): [number, number][] {
    const dLat = (meter / R_BUMI) / RAD;
    const dLng = dLat / Math.cos(pusat.lat * RAD);
    const cincin: [number, number][] = [];
    for (let i = 0; i <= sisi; i++) {
        const a = (i / sisi) * 2 * Math.PI;
        cincin.push([pusat.lng + dLng * Math.cos(a), pusat.lat + dLat * Math.sin(a)]);
    }
    return cincin;
}

/** Perkiraan luas poligon (m²) dari titik sudutnya; proyeksi ekuirektangular di lintang tengah, galat < 1% untuk area < 25 km². */
export function luasPoligonM2(sudut: { lat: number; lng: number }[]): number {
    if (sudut.length < 3) return 0;
    const lat0 = (sudut.reduce((s, p) => s + p.lat, 0) / sudut.length) * RAD;
    const xy = sudut.map((p) => [p.lng * RAD * R_BUMI * Math.cos(lat0), p.lat * RAD * R_BUMI]);
    let s = 0;
    for (let i = 0; i < xy.length; i++) {
        const [x1, y1] = xy[i];
        const [x2, y2] = xy[(i + 1) % xy.length];
        s += x1 * y2 - x2 * y1;
    }
    return Math.abs(s) / 2;
}

/** "450 m²", "3,2 ha", atau "1,25 km²". */
export function teksLuas(m2: number): string {
    const angka = (n: number, d: number) => n.toLocaleString(bahasaAktif() === 'en' ? 'en-US' : 'id-ID', { maximumFractionDigits: d });
    if (m2 >= 1_000_000) return `${angka(m2 / 1_000_000, 2)} km²`;
    if (m2 >= 10_000) return `${angka(m2 / 10_000, 1)} ha`;
    return `${angka(m2, 0)} m²`;
}

/** Penanda listing rumah (FR-24): ikon rumah di pin; `aktif` disorot, `baru` = lokasi yang sedang dipasang. */
export function htmlPinListing(tipe: string, aktif: boolean, baru = false): string {
    const ikon = tipe === 'apartemen' ? '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M10 6h4M10 10h4M10 14h4M10 18h4"/>'
        : tipe === 'kos' ? '<path d="M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8"/><path d="M4 10V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/><path d="M12 4v6"/><path d="M2 18h20"/>'
        : '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>';
    const kelas = `nr-pin-listing${aktif ? ' is-aktif' : ''}${baru ? ' is-baru' : ''}`;
    return `<span class="${kelas}"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${baru ? '<circle cx="12" cy="12" r="4" fill="currentColor"/>' : ikon}</svg></span>`;
}
