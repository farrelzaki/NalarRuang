/**
 * [FR-23] Unduhan berkas Uji Lahan (fitur "unduh"). Efek samping DOM murni; tanpa server, berkas dibuat seluruhnya di peramban.
 * Dipakai oleh: `Pages/Peta.tsx` untuk proyek JSON (EKSTENSI dari berkasLahan), GeoJSON, DXF (dxfLahan), GLB 3D, dan
 * laporan CSV (laporanLahan).
 */

/**
 * Simpan Blob sebagai unduhan peramban (tautan sementara). Satu-satunya tempat yang membuat unduhan berkas Uji Lahan.
 * Caranya: buat URL objek `blob:` -> tautan <a download> tak terlihat -> klik programatik -> hapus tautan.
 * @param blob isi berkas beserta tipe MIME-nya
 * @param nama nama berkas yang disarankan ke peramban
 */
export function simpanBerkas(blob: Blob, nama: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nama;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Beri waktu peramban memulai unduhan sebelum alamat sementara dicabut.
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
