/**
 * Pemuat MapLibre GL JS (fork open-source Mapbox GL JS, lisensi BSD-3-Clause).
 * Pustaka diambil dari CDN jsDelivr saat dibutuhkan, bukan dari npm, sehingga package.json tidak berubah.
 *
 * Peta dasar: OpenFreeMap (tile vektor OpenStreetMap, gratis, tanpa kunci API, tanpa kuota).
 * Tanpa WebGL atau dengan `?mesin=leaflet`, aplikasi memakai peta Leaflet.
 *
 * [FR-01] Penyedia basemap vektor. [CADANGAN] Menentukan kapan MapLibre boleh dipakai dan gagal dengan jelas
 * (Promise ditolak) supaya PetaPilihan bisa beralih ke Leaflet.
 * Dipakai oleh: PetaPilihan.tsx dan Pages/Peta.tsx (mapLibreBolehDipakai), PetaMapLibre.tsx (muatMapLibre, GAYA_PETA),
 * PetaExplorer.tsx (muatPluginLeaflet, GAYA_PETA: basemap Positron di dalam Leaflet).
 *
 * Isi: webglAda, mapLibreBolehDipakai, muatMapLibre (pemuat CDN + cache Promise), muatPluginLeaflet.
 */

export const VERSI_MAPLIBRE = '5.24.0';
const DASAR = `https://cdn.jsdelivr.net/npm/maplibre-gl@${VERSI_MAPLIBRE}/dist`;

/** Gaya peta dasar: Positron, terang dan bersih, dekat dengan desain "putih kayak bhumi". */
export const GAYA_PETA = 'https://tiles.openfreemap.org/styles/positron';

/** Objek global `maplibregl` dari CDN. Tipenya sengaja longgar: paket tipe tidak dipasang. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type MapLibreGL = any;

/** [CADANGAN] True bila browser bisa membuat konteks WebGL 2 atau 1 (syarat MapLibre). Galat apa pun dianggap tidak ada. */
export function webglAda(): boolean {
    try {
        const c = document.createElement('canvas');
        return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
    } catch {
        return false;
    }
}

/** Mesin yang diminta lewat URL: `?mesin=leaflet` memaksa Leaflet. */
function mesinDariUrl(): string | null {
    try {
        return new URLSearchParams(window.location.search).get('mesin');
    } catch {
        return null;
    }
}

/** Syarat memakai MapLibre: tidak dipaksa Leaflet lewat URL dan WebGL tersedia. */
export function mapLibreBolehDipakai(): boolean {
    return mesinDariUrl() !== 'leaflet' && webglAda();
}

// Cache Promise: banyak pemanggil (mis. remount komponen) hanya memicu satu unduhan skrip.
let janji: Promise<MapLibreGL> | null = null;

/**
 * Memuat CSS + JS MapLibre GL dari CDN jsDelivr satu kali, lalu mengembalikan objek global `maplibregl`.
 * @param batasMs batas waktu muat (bawaan 15 detik); lewat dari itu Promise ditolak.
 * Efek samping: menambah <link> dan <script> ke <head>.
 * [CADANGAN] Promise ditolak bila waktu habis / CDN gagal / objek global tidak ada -> pemanggil beralih ke Leaflet.
 */
export function muatMapLibre(batasMs = 15000): Promise<MapLibreGL> {
    const w = window as unknown as { maplibregl?: MapLibreGL };
    if (w.maplibregl) return Promise.resolve(w.maplibregl);
    if (janji) return janji;
    janji = new Promise<MapLibreGL>((selesai, gagal) => {
        // CSS cukup dipasang sekali (ditandai data-nr-maplibre).
        if (!document.querySelector('link[data-nr-maplibre]')) {
            const css = document.createElement('link');
            css.rel = 'stylesheet';
            css.href = `${DASAR}/maplibre-gl.css`;
            css.dataset.nrMaplibre = '1';
            document.head.appendChild(css);
        }
        const js = document.createElement('script');
        js.src = `${DASAR}/maplibre-gl.js`;
        js.async = true;
        const waktu = window.setTimeout(() => gagal(new Error('MapLibre GL JS terlalu lama dimuat.')), batasMs);
        js.onload = () => {
            window.clearTimeout(waktu);
            if (w.maplibregl) selesai(w.maplibregl);
            else gagal(new Error('MapLibre GL JS dimuat, tetapi objek maplibregl tidak ada.'));
        };
        js.onerror = () => {
            window.clearTimeout(waktu);
            gagal(new Error('MapLibre GL JS gagal dimuat dari CDN.'));
        };
        document.head.appendChild(js);
    }).catch((e) => {
        // Gagal: cache dikosongkan supaya percobaan berikutnya boleh mengunduh ulang, galat diteruskan ke pemanggil.
        janji = null;
        throw e;
    });
    return janji;
}

/** Plugin @maplibre/maplibre-gl-leaflet: menggambar gaya vektor MapLibre sebagai layer dasar Leaflet (mode Uji Lahan). */
export const VERSI_PLUGIN_LEAFLET = '0.1.4';
const PLUGIN_LEAFLET = `https://cdn.jsdelivr.net/npm/@maplibre/maplibre-gl-leaflet@${VERSI_PLUGIN_LEAFLET}/leaflet-maplibre-gl.js`;

let janjiPlugin: Promise<void> | null = null;

/**
 * Muat MapLibre lalu plugin Leaflet-nya dari CDN. Plugin memperluas objek Leaflet global, jadi objek Leaflet yang dipakai aplikasi
 * dipasang ke `window.L` lebih dulu (Leaflet dari npm tidak memasangnya sendiri).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function muatPluginLeaflet(leaflet: any, batasMs = 15000): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const w = window as unknown as { L?: any };
    // Plugin sudah terpasang (L.maplibreGL ada): tidak perlu memuat lagi.
    if (typeof leaflet.maplibreGL === 'function') return Promise.resolve();
    if (janjiPlugin) return janjiPlugin;
    janjiPlugin = muatMapLibre(batasMs)
        .then(
            () =>
                new Promise<void>((selesai, gagal) => {
                    if (!w.L) w.L = leaflet;
                    const js = document.createElement('script');
                    js.src = PLUGIN_LEAFLET;
                    js.async = true;
                    const waktu = window.setTimeout(() => gagal(new Error('Plugin MapLibre untuk Leaflet terlalu lama dimuat.')), batasMs);
                    js.onload = () => {
                        window.clearTimeout(waktu);
                        if (typeof leaflet.maplibreGL === 'function') selesai();
                        else gagal(new Error('Plugin MapLibre untuk Leaflet dimuat, tetapi L.maplibreGL tidak ada.'));
                    };
                    js.onerror = () => {
                        window.clearTimeout(waktu);
                        gagal(new Error('Plugin MapLibre untuk Leaflet gagal dimuat dari CDN.'));
                    };
                    document.head.appendChild(js);
                }),
        )
        .catch((e) => {
            // [CADANGAN] Pemanggil (PetaExplorer) menangkap galat ini lalu memakai ubin OSM raster.
            janjiPlugin = null;
            throw e;
        });
    return janjiPlugin;
}
