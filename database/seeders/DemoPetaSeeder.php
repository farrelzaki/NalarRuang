<?php

namespace Database\Seeders;

use App\Services\PersonaScoring;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use RuntimeException;

/**
 * Impor data contoh demo dari data/geojson/demo/ ke PostGIS.
 * Geometri berasal dari data nyata (OSM, InaRISK); atribut yang ditandai "contoh" belum dari sumber resmi.
 *
 * [DATA] PERAN DALAM SISTEM
 * - Seeder UTAMA data peta. Dijalankan manual (`php artisan db:seed --class=DemoPetaSeeder`) atau otomatis oleh
 *   `php artisan nalar:muat-data` (routes/console.php, fase release Heroku). Mengisi dua tabel PostGIS:
 *   `wilayah` (poligon kelurahan, dasar FR-02/FR-05/FR-06/FR-09) dan `fitur_peta` (titik/garis/poligon enam layer FR-03).
 * - Sumber berkas: data/geojson/demo/wilayah.geojson dan data/geojson/demo/fitur/*.geojson (ekosistem, historis_risiko,
 *   inklusivitas, mobilitas, mesin_waktu, dst.), hasil data/scripts/tarik_data.py.
 *
 * [ALUR] kosongkan tabel -> imporWilayah() -> imporFitur() per berkas -> perbaiki geometri tidak valid ->
 *   DataNyataSeeder (data nyata menimpa nilai contoh, lalu memanggil hitungMetrikWilayah()) -> hapus cache CommuteController.
 *
 * DAFTAR ISI: run(), hitungMetrikWilayah() (metrik jarak per wilayah untuk pencarian), baca(), imporWilayah(), imporFitur().
 */
class DemoPetaSeeder extends Seeder
{
    /** Folder sumber GeoJSON demo, relatif terhadap akar proyek (base_path). */
    private const FOLDER = 'data/geojson/demo';

    /**
     * Muat ulang SELURUH data peta dari nol (idempoten: aman dijalankan berulang).
     * Efek samping: menghapus semua isi fitur_peta dan wilayah, lalu mengisinya lagi; menghapus cache rute rel.
     */
    public function run(): void
    {
        // Semua isi fitur_peta berasal dari data/, termasuk sisa layer Legalitas/persil lama yang ikut terhapus.
        // Tabel listing_perumahan (FR-24, unggahan penjual) TIDAK disentuh.
        DB::table('fitur_peta')->delete();
        DB::table('wilayah')->truncate();

        $this->imporWilayah();

        foreach (glob(base_path(self::FOLDER.'/fitur/*.geojson')) as $berkas) {
            $this->imporFitur($berkas);
        }

        // Poligon hasil vektorisasi raster kadang bersilangan sendiri; perbaiki agar ST_Intersects/ST_Area andal.
        // [POSTGIS] ST_MakeValid bisa menghasilkan GeometryCollection; ST_CollectionExtract(…, ST_Dimension + 1) mengambil
        // kembali tipe aslinya (1 = titik, 2 = garis, 3 = poligon). Wilayah dipaksa MultiPolygon sesuai tipe kolomnya.
        DB::statement("UPDATE fitur_peta SET geom = ST_CollectionExtract(ST_MakeValid(geom), ST_Dimension(geom) + 1) WHERE NOT ST_IsValid(geom)");
        DB::statement('UPDATE wilayah SET geom = ST_Multi(ST_CollectionExtract(ST_MakeValid(geom), 3)) WHERE NOT ST_IsValid(geom)');
        // Data nyata (udara, zonasi, Mesin Waktu, genangan, dst.) menimpa nilai contoh, lalu metrik wilayah dihitung.
        $this->call(DataNyataSeeder::class);

        // Cache turunan data peta (graf rel, koordinat stasiun) di CommuteController.
        foreach (['commute:koordinat-stasiun', 'commute:rel:krl', 'commute:rel:mrt', 'commute:rel:lrt', 'commute:rel-krl'] as $kunci) {
            Cache::forget($kunci);
        }
    }

    /**
     * Metrik per wilayah untuk Requirement Search, dihitung sekali saat impor (bukan tiap pencarian):
     * jarak pusat wilayah ke stasiun/tol/POI/RTH (>= 1.000 m²) terdekat, jumlah POI, porsi area bahaya banjir sedang-tinggi (InaRISK),
     * dan porsi area yang tergenang pada banjir Januari 2020 (BNPB).
     *
     * [FR-05] [FR-06] [FR-09] Hasilnya disimpan di kolom JSONB `wilayah.atribut` (kunci d_commuter, d_driver, d_social,
     * n_poi, d_rth, porsi_banjir, porsi_genangan, d_sub, zona_pusat, klb_pusat) lalu DIBACA SearchController untuk
     * pemeringkatan Top 3 (subpreferensi dinilai lewat PersonaScoring::skorCariSub()). Pra-hitung ini membuat pencarian
     * cukup membaca angka, tanpa query jarak ke ribuan fitur per permintaan.
     * Dipanggil DataNyataSeeder::run() di akhir, dan langsung oleh tests/Feature/ApiTest.php.
     */
    public static function hitungMetrikWilayah(): void
    {
        // [POSTGIS] Satu UPDATE untuk semua kelurahan. Penjelasan query di bawah (komentar ditaruh di sini, bukan di SQL):
        // - Titik acuan `m.c` = ST_PointOnSurface(geom): titik yang PASTI di dalam poligon (centroid bisa jatuh di luar
        //   poligon berbentuk C). Koordinatnya disimpan sebagai pusat_lat/pusat_lng.
        // - Jarak terdekat: `ORDER BY f.geom <-> m.c LIMIT 1` = pencarian KNN memakai indeks GIST (urut menurut jarak derajat
        //   SRID 4326), lalu ST_Distance(…::geography) menghitung jarak sebenarnya dalam METER untuk fitur pemenang itu.
        // - n_poi: jumlah POI di dalam poligon kelurahan (ST_Intersects).
        // - d_rth: hanya ruang hijau yang benar-benar bisa dipakai (bukan makam/lapangan golf) dan luas >= 1.000 m²
        //   (luas_m2 diisi DataNyataSeeder sebelum fungsi ini dipanggil).
        // - [RUMUS] porsi_banjir / porsi_genangan = Σ luas irisan (m², geography) poligon bahaya/genangan dengan kelurahan
        //   dibagi luas kelurahan (0–1). nullif mencegah bagi nol.
        DB::statement(<<<'SQL'
            UPDATE wilayah w SET atribut = w.atribut || jsonb_build_object(
                'pusat_lat', ST_Y(m.c), 'pusat_lng', ST_X(m.c),
                'd_commuter', (SELECT ST_Distance(f.geom::geography, m.c::geography) FROM fitur_peta f WHERE f.jenis = 'stasiun' ORDER BY f.geom <-> m.c LIMIT 1),
                'd_driver', (SELECT ST_Distance(f.geom::geography, m.c::geography) FROM fitur_peta f WHERE f.jenis = 'tol' ORDER BY f.geom <-> m.c LIMIT 1),
                'd_social', (SELECT ST_Distance(f.geom::geography, m.c::geography) FROM fitur_peta f WHERE f.jenis = 'poi' ORDER BY f.geom <-> m.c LIMIT 1),
                'n_poi', (SELECT count(*) FROM fitur_peta f WHERE f.jenis = 'poi' AND ST_Intersects(f.geom, w.geom)),
                'd_rth', (SELECT ST_Distance(f.geom::geography, m.c::geography) FROM fitur_peta f WHERE f.jenis = 'rth' AND coalesce(f.atribut->>'kategori', '') NOT IN ('cemetery', 'golf_course') AND coalesce((f.atribut->>'luas_m2')::float, 0) >= 1000 ORDER BY f.geom <-> m.c LIMIT 1),
                'porsi_banjir', coalesce((SELECT sum(ST_Area(ST_Intersection(f.geom, w.geom)::geography)) FROM fitur_peta f
                    WHERE f.jenis = 'banjir' AND f.atribut->>'kelas' IN ('sedang', 'tinggi') AND ST_Intersects(f.geom, w.geom)), 0)
                    / nullif(ST_Area(w.geom::geography), 0),
                'porsi_genangan', coalesce((SELECT sum(ST_Area(ST_Intersection(f.geom, w.geom)::geography)) FROM fitur_peta f
                    WHERE f.jenis = 'genangan' AND ST_Intersects(f.geom, w.geom)), 0)
                    / nullif(ST_Area(w.geom::geography), 0)
            )
            FROM (SELECT id, ST_PointOnSurface(geom) AS c FROM wilayah) m
            WHERE m.id = w.id
        SQL);

        // Fase 6: jarak pusat wilayah ke tiap subpreferensi (d_sub."persona.kunci"), serta zona dan KLB RDTR di pusatnya.
        // [SUBPREF] [FR-09] Tiap entri PersonaScoring::SUB berbentuk [grup, syarat SQL, label]; syarat memakai penanda {f}
        // yang diganti alias tabel "f.". Subpreferensi tanpa syarat SQL (mis. hindari_gg, udara, zona) dilewati. Syarat berasal
        // dari konstanta kode, bukan masukan pengguna, jadi aman disambung ke SQL.
        $pasangan = [];
        foreach (PersonaScoring::SUB as $p => $item) {
            foreach ($item as $k => [$grup, $syarat]) {
                if ($syarat !== null) {
                    $sql = str_replace('{f}', 'f.', $syarat);
                    // [POSTGIS] Pola KNN yang sama: fitur terdekat lewat <->, jarak meter dibulatkan lewat geography.
                    $pasangan[] = "'{$p}.{$k}', (SELECT round(ST_Distance(f.geom::geography, m.c::geography)) FROM fitur_peta f WHERE {$sql} ORDER BY f.geom <-> m.c LIMIT 1)";
                }
            }
        }
        // [POSTGIS] d_sub = objek JSON {"persona.kunci": meter} tanpa nilai null; zona_pusat & klb_pusat = atribut poligon
        // zonasi RDTR yang memuat titik pusat (ST_Intersects), dipakai persona Investor. Di luar DKI keduanya null.
        DB::statement('
            UPDATE wilayah w SET atribut = w.atribut || jsonb_build_object(
                \'d_sub\', jsonb_strip_nulls(jsonb_build_object('.implode(', ', $pasangan).')),
                \'zona_pusat\', (SELECT z.atribut->>\'zona\' FROM fitur_peta z WHERE z.layer_id = \'zonasi\' AND ST_Intersects(z.geom, m.c) LIMIT 1),
                \'klb_pusat\', (SELECT (z.atribut->>\'klb\')::float FROM fitur_peta z WHERE z.layer_id = \'zonasi\' AND ST_Intersects(z.geom, m.c) LIMIT 1)
            )
            FROM (SELECT id, ST_PointOnSurface(geom) AS c FROM wilayah) m
            WHERE m.id = w.id
        ');
    }

    /**
     * Baca satu berkas GeoJSON FeatureCollection dan kembalikan daftar `features`.
     *
     * @throws RuntimeException bila berkas bukan GeoJSON yang valid (seeding dihentikan, bukan diam-diam kosong)
     */
    private function baca(string $berkas): array
    {
        $isi = json_decode((string) file_get_contents($berkas), true);
        if (! is_array($isi) || ! isset($isi['features'])) {
            throw new RuntimeException("GeoJSON tidak valid: {$berkas}");
        }

        return $isi['features'];
    }

    /**
     * [DATA] Impor poligon kelurahan (batas desa BIG) ke tabel `wilayah`, satu INSERT per kelurahan.
     * Kolom tetap (nama, kecamatan, kota, tipe_kawasan, kualitas_udara) diisi dari properties; `atribut` (JSONB) diambil dari
     * properties.atribut (objek kosong bila tidak ada).
     */
    private function imporWilayah(): void
    {
        $fitur = $this->baca(base_path(self::FOLDER.'/wilayah.geojson'));

        foreach (array_chunk($fitur, 200) as $potongan) {
            foreach ($potongan as $f) {
                $p = $f['properties'];
                // [POSTGIS] GeoJSON -> geometri, SRID 4326 (WGS84 lon/lat, satu SRID penyimpanan), dipaksa MultiPolygon
                // (ST_Multi) karena sebagian kelurahan berupa Polygon tunggal.
                DB::insert(
                    'INSERT INTO wilayah (nama, kecamatan, kota, tipe_kawasan, kualitas_udara, atribut, geom, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?::jsonb, ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(?), 4326)), now(), now())',
                    [
                        $p['nama'],
                        $p['kecamatan'] ?? null,
                        $p['kota'] ?? null,
                        $p['tipe_kawasan'] ?? null,
                        $p['kualitas_udara'] ?? null,
                        json_encode($p['atribut'] ?? new \stdClass()),
                        json_encode($f['geometry']),
                    ],
                );
            }
        }
    }

    /**
     * [DATA] [FR-03] Impor satu berkas layer ke tabel `fitur_peta`. Tiap fitur membawa `layer_id` (layer peta, mis. 'ekosistem')
     * dan `jenis` (mis. 'stasiun', 'poi', 'banjir'), yang dipakai LayerController dan query jarak persona.
     * Satu transaksi per berkas: bila satu fitur gagal, berkas itu batal seluruhnya.
     */
    private function imporFitur(string $berkas): void
    {
        $fitur = $this->baca($berkas);

        // [POSTGIS] Geometri disimpan apa adanya (titik/garis/poligon) dengan SRID 4326.
        DB::transaction(function () use ($fitur) {
            foreach ($fitur as $f) {
                $p = $f['properties'];
                DB::insert(
                    'INSERT INTO fitur_peta (layer_id, jenis, nama, atribut, tahun, sumber, geom, created_at, updated_at)
                     VALUES (?, ?, ?, ?::jsonb, ?, ?, ST_SetSRID(ST_GeomFromGeoJSON(?), 4326), now(), now())',
                    [
                        $p['layer_id'],
                        $p['jenis'],
                        $p['nama'] ?? null,
                        json_encode($p['atribut'] ?? new \stdClass()),
                        $p['tahun'] ?? null,
                        $p['sumber'] ?? null,
                        json_encode($f['geometry']),
                    ],
                );
            }
        });
    }
}
