/**
 * Putar desain Uji Lahan (lahan, zona yang ditarik sendiri, gerbang/pintu) terhadap satu titik pusat. Logika murni, dites dengan
 * `npm run test:js`.
 *
 * Sudut dalam derajat searah jarum jam (seperti arah kompas). Perhitungan memakai bidang datar lokal (bujur dikali cos lintang),
 * cukup tepat untuk lahan sampai 20 ha: bentuk dan luas tidak berubah saat diputar.
 *
 * Berkas ini hanya mengimpor tipe, supaya bisa dites langsung oleh node.
 *
 * [FR-23] Alat putar lahan di Uji Lahan.
 * Dipakai oleh: `Map/GambarLahan.ts` (pegangan putar: pusatTitik, arahKe, sudutPutar, putarTitik) dan `Pages/Peta.tsx`
 * (putarDesain setelah lahan diputar, dicatat sebagai satu langkah undo 'putar'). Dites di `tests/js/putar.test.ts`.
 * [ALUR] seret pegangan putar -> GambarLahan menghitung sudut (sudutPutar) dan memutar sudut lahan -> Peta.tsx memanggil
 *        putarDesain untuk zona/akses/inti -> proyek berubah -> [API] POST /api/lahan dihitung ulang.
 */
import type { Polygon, Position } from 'geojson';
import type { AksesLahanMasuk, IntiLahanMasuk, ZonaLahan } from '@/types';

export type TitikLL = { lat: number; lng: number };

const RAD = Math.PI / 180;

/** Rata-rata titik sudut (cukup sebagai poros putar). */
export function pusatTitik(titik: TitikLL[]): TitikLL {
    const n = Math.max(1, titik.length);
    return { lat: titik.reduce((s, t) => s + t.lat, 0) / n, lng: titik.reduce((s, t) => s + t.lng, 0) / n };
}

/** Putar satu titik `derajat` searah jarum jam terhadap `pusat`. */
export function putarTitik(p: TitikLL, pusat: TitikLL, derajat: number): TitikLL {
    // [RUMUS] Ke bidang datar lokal: x = Δlng·cos(lat pusat), y = Δlat (keduanya dalam derajat lintang, jadi skala sama).
    const k = Math.cos(pusat.lat * RAD);
    const x = (p.lng - pusat.lng) * k;
    const y = p.lat - pusat.lat;
    // Searah jarum jam di peta (utara ke atas) = putar negatif di bidang matematika.
    const a = -derajat * RAD;
    // [RUMUS] Matriks rotasi 2D [cos −sin; sin cos], lalu kembali ke derajat bujur dengan membagi k.
    const xr = x * Math.cos(a) - y * Math.sin(a);
    const yr = x * Math.sin(a) + y * Math.cos(a);
    return { lat: pusat.lat + yr, lng: pusat.lng + xr / k };
}

// Putar satu posisi GeoJSON [lng, lat]; dibulatkan 7 desimal (~1 cm) supaya koordinat tetap ringkas.
const putarPosisi = (p: Position, pusat: TitikLL, derajat: number): Position => {
    const r = putarTitik({ lat: p[1], lng: p[0] }, pusat, derajat);
    return [Number(r.lng.toFixed(7)), Number(r.lat.toFixed(7))];
};

/** Putar semua cincin poligon GeoJSON (cincin luar dan lubang) terhadap `pusat`. */
export function putarPoligon(g: Polygon, pusat: TitikLL, derajat: number): Polygon {
    return { type: 'Polygon', coordinates: g.coordinates.map((cincin) => cincin.map((p) => putarPosisi(p, pusat, derajat))) };
}

/** Arah (derajat 0–360, searah jarum jam dari utara) dari pusat ke titik. */
export function arahKe(pusat: TitikLL, p: TitikLL): number {
    const x = (p.lng - pusat.lng) * Math.cos(pusat.lat * RAD);
    const y = p.lat - pusat.lat;
    // [RUMUS] atan2(x, y) (bukan atan2(y, x)) memberi sudut dari utara searah jarum jam; dinormalkan ke 0–360.
    return ((Math.atan2(x, y) / RAD) % 360 + 360) % 360;
}

/** Selisih sudut dinormalkan ke (-180, 180]; dibulatkan ke kelipatan `langkah` bila diberikan (Shift = 15°). */
export function sudutPutar(awal: number, kini: number, langkah?: number): number {
    let d = ((kini - awal) % 360 + 540) % 360 - 180;
    if (d === -180) d = 180;
    if (langkah) d = Math.round(d / langkah) * langkah;
    return d;
}

/** Arah deret parkir (0–179°) setelah diputar. Modulo 180 karena deret parkir tidak berarah (0° sama dengan 180°). */
export const putarArah = (arah: number, derajat: number): number => (((arah + derajat) % 180) + 180) % 180;

/**
 * Putar seluruh desain: zona pengguna (termasuk arah parkirnya bila dikunci) dan gerbang/pintu. Zona bawaan pola (null) dibiarkan:
 * server menghitungnya ulang dari lahan yang sudah diputar.
 * `inti` opsional: bila tidak dioper (undefined), kunci `inti` tidak ada di hasil; null = otomatis, tetap null.
 * Lahan sendiri tidak diputar di sini (sudah diputar oleh GambarLahan sebelum fungsi ini dipanggil).
 */
export function putarDesain(
    zona: ZonaLahan[] | null,
    akses: AksesLahanMasuk[],
    pusat: TitikLL,
    derajat: number,
    inti?: IntiLahanMasuk[] | null,
): { zona: ZonaLahan[] | null; akses: AksesLahanMasuk[]; inti?: IntiLahanMasuk[] | null } {
    const titikDiputar = (t: [number, number]): [number, number] => {
        const r = putarTitik({ lat: t[1], lng: t[0] }, pusat, derajat);
        return [Number(r.lng.toFixed(7)), Number(r.lat.toFixed(7))];
    };
    return {
        // Posisi lift/tangga yang digeser sendiri ikut diputar (null = otomatis, dibiarkan).
        ...(inti !== undefined ? { inti: inti?.map((p) => ({ ...p, titik: titikDiputar(p.titik) })) ?? null } : {}),
        zona: zona?.map((z) => {
            const arah = (z as ZonaLahan & { arah?: number }).arah;
            return { ...z, geometri: putarPoligon(z.geometri, pusat, derajat), ...(typeof arah === 'number' ? { arah: putarArah(arah, derajat) } : {}) };
        }) ?? null,
        akses: akses.map((a) => {
            const r = putarTitik({ lat: a.titik[1], lng: a.titik[0] }, pusat, derajat);
            return { ...a, titik: [Number(r.lng.toFixed(7)), Number(r.lat.toFixed(7))] as [number, number] };
        }),
    };
}
