/**
 * Memilih mesin peta: MapLibre GL JS + OpenFreeMap bila browser mendukung WebGL, selain itu Leaflet.
 * Bila MapLibre gagal dimuat (CDN atau gaya peta tidak terjangkau, waktu habis), peta otomatis beralih ke Leaflet.
 * `?mesin=leaflet` selalu memaksa Leaflet, untuk membandingkan atau sebagai jalan keluar saat demo.
 * Pergantian mesin mempertahankan pusat dan zoom peta (`tampilan.ts`).
 *
 * [FR-01] Titik masuk peta dasar (pan/zoom) di halaman /peta. [CADANGAN] Inti mekanisme fallback MapLibre -> Leaflet.
 * Dipakai oleh: resources/js/Pages/Peta.tsx (satu-satunya pemanggil `<PetaPilihan>`).
 * [ALUR] Peta.tsx memberi props (layer, Top 3, rute, pin, dst.) -> PetaPilihan memilih mesin -> PetaMapLibre atau
 *        PetaExplorer menggambar; kejadian peta (klik, pilih Top 3) kembali ke Peta.tsx lewat callback `on...`.
 * Kedua mesin menerima props yang sama (`PropsPeta` dari PetaExplorer.tsx), jadi Peta.tsx tidak perlu tahu mesin mana yang aktif.
 */
import { useEffect, useState } from 'react';
import PetaExplorer, { type PropsPeta } from './PetaExplorer';
import PetaMapLibre from './PetaMapLibre';
import { mapLibreBolehDipakai } from './maplibre';

/** Nama mesin peta yang sedang aktif; dilaporkan ke Peta.tsx lewat `onMesin` (mis. tombol 2D/Miring/3D hanya untuk 'maplibre'). */
export type MesinPeta = 'maplibre' | 'leaflet';

/** Props PetaPilihan = props peta bersama + pengatur pemilihan mesin. */
type PropsPilihan = PropsPeta & {
    onMesin?: (mesin: MesinPeta) => void;
    /** Paksa Leaflet sementara (Uji Lahan FR-23 hanya ada di Leaflet); kembali ke MapLibre saat false. */
    paksaLeaflet?: boolean;
    /** MapLibre gagal dimuat dan peta kembali ke Leaflet; dipakai untuk membatalkan tampilan yang butuh MapLibre (3D Uji Lahan). */
    onMapLibreGagal?: () => void;
};

/**
 * Komponen pemilih mesin peta.
 * @param onMesin         dipanggil tiap mesin aktif berubah.
 * @param paksaLeaflet    true = pakai Leaflet sementara (mode alat gambar Uji Lahan).
 * @param onMapLibreGagal dipanggil sekali saat MapLibre gagal dan peta beralih permanen ke Leaflet.
 * @returns <PetaMapLibre> atau <PetaExplorer> dengan props yang sama.
 */
export default function PetaPilihan({ onMesin, paksaLeaflet, onMapLibreGagal, ...props }: PropsPilihan) {
    // [CADANGAN] Pilihan awal: MapLibre hanya bila WebGL ada dan URL tidak berisi ?mesin=leaflet (maplibre.ts).
    const [mesinDasar, setMesin] = useState<MesinPeta>(() => (mapLibreBolehDipakai() ? 'maplibre' : 'leaflet'));
    // paksaLeaflet hanya menimpa sementara; mesinDasar tetap diingat sehingga MapLibre kembali saat paksaan dilepas.
    const mesin: MesinPeta = paksaLeaflet ? 'leaflet' : mesinDasar;
    useEffect(() => onMesin?.(mesin), [mesin]);

    if (mesin === 'maplibre') {
        // [CADANGAN] PetaMapLibre memanggil onGagal (CDN gagal, gaya OpenFreeMap HTTP >= 400, waktu habis 20 dtk)
        // -> mesinDasar diganti 'leaflet' untuk sisa sesi halaman ini.
        return (
            <PetaMapLibre
                {...props}
                onGagal={(alasan) => {
                    console.warn(`[NalarRuang] Beralih ke peta Leaflet: ${alasan}`);
                    setMesin('leaflet');
                    onMapLibreGagal?.();
                }}
            />
        );
    }
    return <PetaExplorer {...props} />;
}
