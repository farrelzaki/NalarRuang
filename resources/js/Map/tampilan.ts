/**
 * Pusat dan zoom terakhir peta, dibagi antar-mesin (MapLibre dan Leaflet) supaya pergantian mesin
 * (mis. Uji Lahan yang hanya ada di Leaflet) tidak melempar pengguna kembali ke tampilan awal.
 * Zoom disimpan dalam skala Leaflet; MapLibre memakai zoom Leaflet − 1 (ubin 512 px).
 *
 * Dipakai oleh: PetaMapLibre.tsx dan PetaExplorer.tsx (simpan di event 'moveend', baca saat peta dibuat).
 * Hanya variabel modul di memori: tidak ke localStorage/sessionStorage/server, hilang saat halaman di-refresh.
 * [CADANGAN] Inilah yang membuat peralihan MapLibre -> Leaflet terasa mulus (posisi kamera tidak hilang).
 */
/** Posisi kamera: pusat (derajat WGS84) dan zoom dalam skala Leaflet (ubin 256 px). */
export type Tampilan = { lat: number; lng: number; zoomLeaflet: number };

// Satu nilai bersama untuk seluruh modul; null = peta belum pernah digeser, pakai pusat/zoom bawaan.
let terakhir: Tampilan | null = null;

/** Menyimpan posisi kamera terakhir (dipanggil di event 'moveend' kedua mesin peta). */
export const simpanTampilan = (t: Tampilan): void => {
    terakhir = t;
};

/** Posisi kamera terakhir, atau null bila belum ada; dibaca saat peta baru dibuat. */
export const tampilanTerakhir = (): Tampilan | null => terakhir;
