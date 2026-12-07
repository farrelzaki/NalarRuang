<?php

namespace App\Services;

use InvalidArgumentException;

/**
 * Area gambar pengguna (alat Area di bilah alat peta): urai, validasi, dan ubah ke WKT.
 * Format masukan `GET /api/inspect?area=`: "lng,lat;lng,lat;..." (minimal 3 titik, cincin boleh belum ditutup).
 * Logika murni tanpa basis data; batas luas dan cakupan Jabodetabek dicek di PostGIS oleh InspectController.
 *
 * [FR-08] [FR-09] PERAN DALAM SISTEM
 * - Dipakai App\Http\Controllers\Api\InspectController::area() ([API] GET /api/inspect?area=...): urai() memvalidasi
 *   teks dari klien, wkt() menyusun WKT untuk ST_GeomFromText(?, 4326), lalu konstanta LUAS_MIN_M2 / LUAS_MAKS_M2 /
 *   CAKUPAN_MIN dibandingkan dengan luas hasil PostGIS. Dites di tests/Unit/AreaPoligonTest.php.
 *
 * [ALUR] Pengguna menggambar area di peta -> klien kirim "lng,lat;..." -> urai() (gagal = InvalidArgumentException ->
 *   HTTP 422 dengan pesannya) -> wkt() -> PostGIS menghitung luas (geography, m²) & irisan kelurahan -> penilaian persona.
 *
 * DAFTAR ISI: konstanta batas, urai() (parsing + validasi), wkt() (cincin -> teks WKT), angka() (format koordinat).
 */
class AreaPoligon
{
    /** Titik sudut minimal sebuah poligon (segitiga). */
    public const TITIK_MIN = 3;

    /** Titik sudut maksimal yang diterima; lebih dari ini ditolak dengan pesan untuk pengguna. */
    public const TITIK_MAKS = 60;

    /** Luas maksimal area yang dinilai: sekitar 25 km² (kira-kira 5 x 5 km). */
    public const LUAS_MAKS_M2 = 25_000_000;

    /** Luas minimal: lebih kecil dari ini hampir pasti salah klik. */
    public const LUAS_MIN_M2 = 500;

    /** [RUMUS] Bagian area (0–1) yang harus berada di dalam kelurahan Jabodetabek: Σ luas irisan kelurahan / luas area >= 0,9. */
    public const CAKUPAN_MIN = 0.9;

    /** Kotak batas peta Jabodetabek [minLng, minLat, maxLng, maxLat], sama dengan batas peta di klien. */
    public const KOTAK = [106.15, -6.85, 107.35, -5.85];

    /**
     * Urai teks "lng,lat;lng,lat;..." menjadi cincin poligon yang sudah divalidasi.
     * Aturan: tiap pasangan harus dua angka hingga (finite), berada di dalam KOTAK Jabodetabek, titik kembar berurutan
     * dibuang, titik penutup yang sama dengan titik awal dibuang dulu, lalu jumlah titik dicek TITIK_MIN..TITIK_MAKS
     * dan cincin ditutup ulang. Validasi bentuk (garis memotong diri) dan luas dilakukan di PostGIS, bukan di sini.
     *
     * @return list<array{0: float, 1: float}> titik [lng, lat], cincin tertutup (titik pertama diulang di akhir)
     *
     * @throws InvalidArgumentException dengan pesan Bahasa Indonesia untuk pengguna
     */
    public static function urai(string $teks): array
    {
        $titik = [];
        // Pecah per ';' menjadi pasangan "lng,lat"; potongan kosong (mis. ';' di akhir) diabaikan.
        foreach (array_filter(array_map('trim', explode(';', $teks)), fn ($s) => $s !== '') as $pasangan) {
            $bagian = array_map('trim', explode(',', $pasangan));
            if (count($bagian) !== 2 || ! is_numeric($bagian[0]) || ! is_numeric($bagian[1])) {
                throw new InvalidArgumentException('Format area tidak dikenali. Gunakan "lng,lat;lng,lat;...".');
            }
            [$lng, $lat] = [(float) $bagian[0], (float) $bagian[1]];
            if (! is_finite($lng) || ! is_finite($lat)) {
                throw new InvalidArgumentException('Koordinat area tidak valid.');
            }
            if ($lng < self::KOTAK[0] || $lng > self::KOTAK[2] || $lat < self::KOTAK[1] || $lat > self::KOTAK[3]) {
                throw new InvalidArgumentException('Area harus berada di dalam Jabodetabek.');
            }
            // Titik yang sama dengan titik sebelumnya (dobel klik) tidak ditambahkan.
            $akhir = end($titik);
            if ($akhir === false || $akhir[0] !== $lng || $akhir[1] !== $lat) {
                $titik[] = [$lng, $lat];
            }
        }

        // Bila klien sudah menutup cincin, buang titik penutup supaya jumlah titik sudut dihitung benar.
        if (count($titik) > 1 && $titik[0] === $titik[count($titik) - 1]) {
            array_pop($titik);
        }
        if (count($titik) < self::TITIK_MIN) {
            throw new InvalidArgumentException('Area butuh minimal 3 titik sudut.');
        }
        if (count($titik) > self::TITIK_MAKS) {
            throw new InvalidArgumentException('Area maksimal '.self::TITIK_MAKS.' titik sudut.');
        }
        // Tutup cincin: format WKT/GeoJSON mewajibkan titik terakhir = titik pertama.
        $titik[] = $titik[0];

        return $titik;
    }

    /**
     * [POSTGIS] Ubah cincin [lng, lat] menjadi teks WKT "POLYGON((lng lat,...))" (urutan sumbu x=lng, y=lat).
     * Hasilnya dibaca InspectController lewat ST_GeomFromText(?, 4326) sebagai parameter terikat (bukan disambung ke SQL).
     *
     * @param list<array{0: float, 1: float}> $cincin
     */
    public static function wkt(array $cincin): string
    {
        return 'POLYGON(('.implode(',', array_map(fn ($p) => self::angka($p[0]).' '.self::angka($p[1]), $cincin)).'))';
    }

    /** Format koordinat 7 desimal (sekitar 1 cm) tanpa nol di belakang, mis. 106.8000000 -> "106.8". */
    private static function angka(float $x): string
    {
        return rtrim(rtrim(sprintf('%.7F', $x), '0'), '.');
    }
}
