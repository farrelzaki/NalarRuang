/** Gaya kartografi (design-system.md bagian 3.3, 9, 13.2). Hanya dipakai di folder Map/. */
/*
 * gaya.ts — satu sumber warna/tebal garis untuk semua layer peta, supaya Leaflet dan MapLibre tampil sama.
 * [FR-03] Warna enam layer (banjir, ekosistem/RTH, inklusivitas/trotoar, mobilitas KRL/MRT/LRT/BRT, Mesin Waktu, udara)
 * [FR-20] Warna di sini harus selaras dengan legenda. [FR-11] Gaya garis rute mobil/ojol/jalan kaki.
 * Dipakai oleh: PetaExplorer.tsx (objek PathOptions Leaflet langsung) dan PetaMapLibre.tsx (diambil warnanya
 * lalu disimpan ke properti fitur `_warna` di siapkanData).
 * Isi: warna (token CSS), banjir/banjirTingkat/genangan, rth, udaraKelas, warnaProyek + mesinWaktu,
 * ruteMobil/ruteOjol/ruteJalanKaki, gayaRdtr, isochrone, biruinAir, gelapkan.
 */
import type { PathOptions } from 'leaflet';

// Membaca token warna CSS (resources/css/app.css) saat dipanggil; bila token kosong pakai navy #0f1b3d.
const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#0f1b3d';

/** Palet warna peta dari token CSS `--map-*`. Fungsi (bukan konstanta) supaya token dibaca setelah CSS termuat. */
export const warna = {
    navy: () => css('--navy-900'),
    banjir: () => css('--map-banjir'),
    hijau: () => css('--map-hijau'),
    akses: () => css('--map-akses'),
    mrt: () => css('--map-mrt'),
    lrt: () => css('--map-lrt'),
    waktu: () => css('--map-waktu'),
    legal: () => css('--map-legal'),
    stasiun: () => css('--map-stasiun'),
    // Lin KRL yang dikenal punya token sendiri; lin lain jatuh ke --map-krl-lain.
    krl: (lin: string) => css(`--map-krl-${['bogor', 'rangkas', 'cikarang', 'tangerang', 'priok', 'bandara'].includes(lin) ? lin : 'lain'}`),
    /** LRT Jakarta, LRT Jabodebek Bekasi/Cibubur, Kalayang. */
    lrtLin: (lin: string) =>
        lin === 'lrt-bekasi' ? css('--map-lrt-bekasi') : lin === 'lrt-cibubur' ? css('--map-lrt-cibubur') : lin === 'kalayang' ? css('--map-kalayang') : css('--map-lrt'),
    /** Warna ruas rute umum: "bogor"/"rangkas"/"cikarang"/"lain" (KRL), "mrt", "lrt", "tj". */
    lin: (lin: string) =>
        lin === 'mrt' ? css('--map-mrt') : lin.startsWith('lrt') || lin === 'kalayang' ? warna.lrtLin(lin) : lin === 'tj' ? css('--navy-900') : lin.startsWith('#') ? lin : warna.krl(lin),
};

/** Gaya banjir lama per kelas teks (rendah/sedang/tinggi). Saat ini tidak dipanggil di folder Map/; peta memakai banjirTingkat. */
export const banjir = (kelas: string): PathOptions => ({
    color: warna.banjir(),
    weight: 1,
    opacity: 0.6,
    fillColor: warna.banjir(),
    fillOpacity: ({ rendah: 0.15, sedang: 0.3, tinggi: 0.45 } as Record<string, number>)[kelas] ?? 0.3,
});

/** Tampilan bahaya banjir InaRISK: tiga tingkat kepekatan (indeks 0,50–0,60 / 0,61–0,80 / 0,81–1,00). */
// [FR-03] [RUMUS] Tingkat 1/2/3 = indeks InaRISK 0,50–0,60 / 0,61–0,80 / 0,81–1,00; makin tinggi makin pekat merah dan isinya.
export const WARNA_BANJIR: Record<number, string> = { 1: '#f87171', 2: '#dc2626', 3: '#7f1d1d' };
export const banjirTingkat = (tingkat: number): PathOptions => ({
    color: WARNA_BANJIR[tingkat] ?? WARNA_BANJIR[2],
    weight: 0.5,
    opacity: 0.6,
    fillColor: WARNA_BANJIR[tingkat] ?? WARNA_BANJIR[2],
    fillOpacity: ({ 1: 0.3, 2: 0.4, 3: 0.55 } as Record<number, number>)[tingkat] ?? 0.4,
});

/** Genangan nyata banjir Januari 2020 (BNPB): biru, agar beda dari indeks bahaya InaRISK yang merah. */
export const genangan: PathOptions = { color: '#1d4ed8', weight: 1, opacity: 0.7, fillColor: '#1d4ed8', fillOpacity: 0.35 };
// Ekosistem Mikro: poligon ruang terbuka hijau. terpilih/top3: garis navy wilayah terpilih dan Top 3 [FR-06].
export const rth: PathOptions = { color: '#22c55e', weight: 1, opacity: 0.9, fillColor: '#22c55e', fillOpacity: 0.25 };
export const terpilih: PathOptions = { color: '#0f1b3d', weight: 2.5, opacity: 1, fillColor: '#0f1b3d', fillOpacity: 0.08 };
export const top3: PathOptions = { color: '#0f1b3d', weight: 2.5, opacity: 1, fillColor: '#0f1b3d', fillOpacity: 0.08 };
/** Kualitas udara per kelurahan (T-057): hijau relatif bersih, kuning sedang, oranye relatif tercemar, merah berbahaya. */
// [FR-03] Kategori dari data PM2.5 satelit (diisi DataNyataSeeder): sehat/kurang_sehat/tidak_sehat relatif per peringkat
// (40% / 40% / 20%), berbahaya mutlak bila rata-rata tahunan > 55 µg/m³. Kategori tak dikenal = abu-abu.
const WARNA_UDARA: Record<string, string> = { sehat: '#4ade80', kurang_sehat: '#facc15', tidak_sehat: '#f97316', berbahaya: '#b91c1c' };
export const udaraKelas = (kategori?: string): PathOptions => ({
    color: '#ffffff',
    weight: 0.6,
    opacity: 0.8,
    fillColor: WARNA_UDARA[String(kategori)] ?? '#94a3b8',
    fillOpacity: 0.45,
});
// casing: garis putih lebar di bawah rel agar jalur kereta menonjol; trotoar: garis biru putus-putus (Inklusivitas).
export const casing: PathOptions = { color: '#ffffff', weight: 6, opacity: 1 };
export const trotoar: PathOptions = { color: '#0ea5e9', weight: 2, opacity: 0.9, dashArray: '4 4' };

/** Menyamakan warna proyek masa depan dengan warna lin eksistingnya berdasarkan atribut/nama proyek. */
function warnaProyek(p?: Record<string, any> | null): string {
    if (!p) return warna.mrt();
    const moda = String(p.moda ?? '').toLowerCase();
    const lin = String(p.lin ?? '').toLowerCase();
    const nama = String(p.nama ?? '').toLowerCase();
    const gabung = `${moda} ${lin} ${nama}`;

    // Urutan pengecekan penting: tol dulu, lalu atribut `lin` eksplisit, baru tebakan dari kata kunci nama proyek.

    if (moda === 'tol' || /\btol\b/.test(nama)) return '#e892a2';
    if (lin) return warna.lin(lin);
    if (gabung.includes('mrt')) return warna.mrt();

    if (gabung.includes('lrt')) {
        if (gabung.includes('bekasi')) return warna.lrtLin('lrt-bekasi');
        if (gabung.includes('cibubur')) return warna.lrtLin('lrt-cibubur');
        if (gabung.includes('kalayang')) return warna.lrtLin('kalayang');
        return warna.lrtLin('lrt');
    }

    if (gabung.includes('brt') || gabung.includes('transjakarta')) {
        return String(p.warna ?? warna.navy());
    }

    if (gabung.includes('manggarai') || gabung.includes('jatinegara') || gabung.includes('cikarang') || gabung.includes('bekasi')) {
        return warna.krl('cikarang');
    }
    if (gabung.includes('bogor') || gabung.includes('nambo') || gabung.includes('citayam') || gabung.includes('depok')) {
        return warna.krl('bogor');
    }
    if (gabung.includes('rangkas') || gabung.includes('serpong') || gabung.includes('parung') || gabung.includes('maja')) {
        return warna.krl('rangkas');
    }
    if (gabung.includes('tangerang') || gabung.includes('duri')) {
        return warna.krl('tangerang');
    }
    if (gabung.includes('priok') || gabung.includes('ancol')) {
        return warna.krl('priok');
    }
    if (gabung.includes('bandara') || gabung.includes('soekarno')) {
        return warna.krl('bandara');
    }

    return warna.krl('lain');
}

/** Infrastruktur masa depan: garis putus-putus dengan warna sama seperti lin eksisting (T-059). */
// [FR-04] Dipakai layer Mesin Waktu di kedua mesin peta; argumen string = moda saja, objek = properti fitur proyek.
export const mesinWaktu = (propertiAtauModa?: string | Record<string, any> | null): PathOptions => {
    const color =
        typeof propertiAtauModa === 'string'
            ? propertiAtauModa === 'tol'
                ? '#e892a2'
                : warna.mrt()
            : warnaProyek(propertiAtauModa);
    return { color, weight: 5, opacity: 1, dashArray: '10 8' };
};

// [FR-11] Gaya garis rute Commute Simulator di Leaflet: mobil biru bertepi, ojol hijau titik-titik, jalan kaki navy titik-titik.
export const ruteMobil = { casing: { color: '#ffffff', weight: 8, opacity: 1 } as PathOptions, garis: { color: '#2563eb', weight: 5, opacity: 1 } as PathOptions };
export const ruteOjol: PathOptions = { color: '#16a34a', weight: 4, opacity: 1, dashArray: '1 8', lineCap: 'round' };
export const ruteJalanKaki: PathOptions = { color: '#0f1b3d', weight: 3, opacity: 1, dashArray: '0.1 7', lineCap: 'round' };

/** Styling Poligon RDTR berdasarkan fungsi zona */
export function gayaRdtr(zona?: string): PathOptions {
    const z = String(zona ?? '').toLowerCase();

    // Layer zonasi RDTR DKI 2022 (layer tambahan di luar enam layer FR-03). Pencocokan teks nama zona/kode RDTR: kuning hunian, merah komersial, hijau RTH, ungu industri, biru sarana; lain abu-abu.
    // Catatan: pola pendek 'r-', 'h-', 'i-' dicari sebagai substring di mana saja dalam teks zona.
    let fillColor = '#cbd5e1';
    if (z.includes('perumahan') || z.includes('permukiman') || z.includes('r-')) fillColor = '#fef08a';
    else if (z.includes('perdagangan') || z.includes('jasa') || z.includes('k-')) fillColor = '#f87171';
    else if (z.includes('hijau') || z.includes('rth') || z.includes('h-')) fillColor = '#4ade80';
    else if (z.includes('industri') || z.includes('i-')) fillColor = '#c084fc';
    else if (z.includes('sarana') || z.includes('spu')) fillColor = '#60a5fa';

    return {
        fillColor,
        fillOpacity: 0.45,
        color: '#475569',
        weight: 1,
        opacity: 0.8,
    };
}

/** Jangkauan waktu tempuh titik (isochrone, T-056): biru, beda dari seleksi wilayah navy. */
// [FR-08] Dipakai Leaflet (style langsung) dan MapLibre (layer nr-seleksi-jangkauan-*).
export const isochrone = { color: '#2563eb', weight: 2.25, opacity: 0.9, fillColor: '#3b82f6', fillOpacity: 0.2 };

/** Biru air dan sungai yang tegas (evaluasi tim 29 Nov 2026): positron bawaan nyaris abu-abu. */
export const BIRU_AIR = '#9fcdee';
export const BIRU_SUNGAI = '#4a9be0';

/** Mewarnai badan air dan sungai pada peta gaya OpenFreeMap (MapLibre utama maupun peta dasar Leaflet). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function biruinAir(m: any) {
    // Layer 'water' dan 'waterway' berasal dari gaya OpenFreeMap; dicek dulu agar aman bila gaya berubah.
    if (m?.getLayer?.('water')) m.setPaintProperty('water', 'fill-color', BIRU_AIR);
    if (m?.getLayer?.('waterway')) {
        m.setPaintProperty('waterway', 'line-color', BIRU_SUNGAI);
        m.setPaintProperty('waterway', 'line-width', ['interpolate', ['exponential', 1.4], ['zoom'], 8, 0.8, 12, 1.6, 16, 4, 18, 8]);
        m.setPaintProperty('waterway', 'line-opacity', 1);
    }
}

/** Warna tepi rute: versi lebih gelap dari warna garis, agar rute tetap terbaca di atas layer transit yang sewarna. */
export function gelapkan(hex: string, faktor = 0.55): string {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
    if (!m) return '#0f1b3d';
    // [RUMUS] Tiap kanal R, G, B dikali faktor (0,55 = 55% kecerahan semula). Input bukan hex 6 digit -> navy.
    const n = parseInt(m[1], 16);
    const k = (v: number) => Math.round(v * faktor).toString(16).padStart(2, '0');
    return `#${k((n >> 16) & 255)}${k((n >> 8) & 255)}${k(n & 255)}`;
}
