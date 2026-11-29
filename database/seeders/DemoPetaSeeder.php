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
 */
class DemoPetaSeeder extends Seeder
{
    private const FOLDER = 'data/geojson/demo';

    public function run(): void
    {
        // Semua isi fitur_peta berasal dari data/, termasuk sisa layer Legalitas/persil lama yang ikut terhapus.
        DB::table('fitur_peta')->delete();
        DB::table('wilayah')->truncate();

        $this->imporWilayah();

        foreach (glob(base_path(self::FOLDER.'/fitur/*.geojson')) as $berkas) {
            $this->imporFitur($berkas);
        }

        // Poligon hasil vektorisasi raster kadang bersilangan sendiri; perbaiki agar ST_Intersects/ST_Area andal.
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
     */
    public static function hitungMetrikWilayah(): void
    {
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
        $pasangan = [];
        foreach (PersonaScoring::SUB as $p => $item) {
            foreach ($item as $k => [$grup, $syarat]) {
                if ($syarat !== null) {
                    $sql = str_replace('{f}', 'f.', $syarat);
                    $pasangan[] = "'{$p}.{$k}', (SELECT round(ST_Distance(f.geom::geography, m.c::geography)) FROM fitur_peta f WHERE {$sql} ORDER BY f.geom <-> m.c LIMIT 1)";
                }
            }
        }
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

    private function baca(string $berkas): array
    {
        $isi = json_decode((string) file_get_contents($berkas), true);
        if (! is_array($isi) || ! isset($isi['features'])) {
            throw new RuntimeException("GeoJSON tidak valid: {$berkas}");
        }

        return $isi['features'];
    }

    private function imporWilayah(): void
    {
        $fitur = $this->baca(base_path(self::FOLDER.'/wilayah.geojson'));

        foreach (array_chunk($fitur, 200) as $potongan) {
            foreach ($potongan as $f) {
                $p = $f['properties'];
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

    private function imporFitur(string $berkas): void
    {
        $fitur = $this->baca($berkas);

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
