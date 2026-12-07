<?php

/*
 * =====================================================================================================
 * LayerController — data layer peta  [FR-03] [FR-04] [FR-20] [API] GET /api/layers, GET /api/layers/{layer_id}
 * =====================================================================================================
 * Peran: mengirim isi satu layer peta sebagai GeoJSON FeatureCollection. Enam layer SRS (Historis & Risiko,
 * Ekosistem Mikro, Inklusivitas, Mobilitas & Transit, Mesin Waktu, Kualitas Udara) ditambah RDTR DKI 2022.
 *
 * [ALUR] Saklar layer di panel kanan (Components/PanelKananPeta.tsx) -> onToggle di Pages/Peta.tsx
 *        -> api.layer(k) di resources/js/lib/api.ts -> rute routes/api.php -> show() di sini
 *        -> SELECT tabel `fitur_peta` (atau `wilayah` untuk kualitas udara) -> GeoJSON -> digambar Map/ (MapLibre/Leaflet).
 *        Peta.tsx menyimpan hasilnya di cache memori, jadi tiap layer biasanya diminta sekali per kunjungan.
 *
 * Sumber data [DATA]: tabel `fitur_peta` (kolom layer_id, jenis, nama, atribut jsonb, tahun, sumber, geom 4326)
 * yang diisi DemoPetaSeeder + DataNyataSeeder dari data/geojson/. Kualitas udara dari tabel `wilayah`.
 * Respons besar dikompres gzip oleh middleware KompresiGzip (bootstrap/app.php).
 *
 * Daftar isi: LAYER (daftar layer resmi), index(), udara() (layer Kualitas Udara), show() (layer lain).
 */

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * GET /api/layers dan GET /api/layers/{layer_id}
 */
class LayerController extends Controller
{
    /**
     * [FR-03] [FR-20] Daftar layer resmi: layer_id => nama tampilan + warna legenda.
     * Kunci di sini = nilai `layer_id` di URL dan di tabel fitur_peta (kecuali kualitas_udara, dari tabel wilayah).
     * Harus selaras dengan tipe LayerKey di klien (kontrak docs/SISTEM.md bagian 2).
     */
    public const LAYER = [
        'historis_risiko' => ['nama' => 'Historis & Risiko', 'warna' => '#ef4444'],
        'ekosistem'       => ['nama' => 'Ekosistem Mikro', 'warna' => '#22c55e'],
        'kualitas_udara'  => ['nama' => 'Kualitas Udara', 'warna' => '#0891b2'],
        'inklusivitas'    => ['nama' => 'Inklusivitas', 'warna' => '#0ea5e9'],
        'mobilitas'       => ['nama' => 'Mobilitas & Transit', 'warna' => '#f97316'],
        'mesin_waktu'     => ['nama' => 'Mesin Waktu', 'warna' => '#a855f7'],
        'rdtr'            => ['nama' => 'RDTR DKI Jakarta 2022', 'warna' => '#eab308'],
    ];

    /** [API] GET /api/layers — daftar layer [{layer_id, nama, warna}] (metadata saja, tanpa geometri). */
    public function index(): JsonResponse
    {
        return response()->json(collect(self::LAYER)->map(fn ($v, $k) => ['layer_id' => $k, ...$v])->values());
    }

    /**
     * Layer Kualitas Udara (T-057, persona Zen): poligon kelurahan berwarna menurut kelas udara.
     * Datanya tabel wilayah yang diisi DataNyataSeeder dari PM2.5 satelit SatPM V6.GL.03 2024
     * (ACAG Washington University, CC BY 4.0). Kelas relatif antarkelurahan, sama dengan skor bintang Zen.
     *
     * [FR-03] [DATA] Dipanggil show() untuk layer_id 'kualitas_udara'.
     */
    private function udara(Request $request): JsonResponse
    {
        $kondisi = ['kualitas_udara IS NOT NULL'];
        $nilai = [];
        if ($bbox = $request->query('bbox')) {
            $angka = array_map('floatval', explode(',', (string) $bbox));
            if (count($angka) === 4) {
                // [POSTGIS] `&&` = bounding box beririsan (cepat, memakai indeks GIST); envelope dalam derajat SRID 4326.
                $kondisi[] = 'geom && ST_MakeEnvelope(?, ?, ?, ?, 4326)';
                array_push($nilai, ...$angka);
            }
        }

        // [POSTGIS] Poligon kelurahan disederhanakan (toleransi 0,001 derajat ~110 m) dan dibulatkan 4 desimal
        // agar respons ringan; cukup untuk peta tematik tingkat kelurahan.
        $baris = DB::select(
            'SELECT id, nama, kecamatan, kota, kualitas_udara, atribut,
                    ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, 0.001), 4) AS geojson
             FROM wilayah WHERE '.implode(' AND ', $kondisi).' ORDER BY id',
            $nilai,
        );

        return response()->json([
            'type' => 'FeatureCollection',
            'features' => array_map(function ($b) {
                $attr = (array) json_decode($b->atribut ?? '{}', true);
                $pm25 = isset($attr['pm25']) ? (float) $attr['pm25'] : null;

                return [
                    'type' => 'Feature',
                    'id' => $b->id,
                    'geometry' => json_decode($b->geojson),
                    'properties' => [
                        'jenis' => 'udara',
                        'nama' => $b->nama,
                        'kecamatan' => $b->kecamatan,
                        'kota' => $b->kota,
                        'kategori' => $b->kualitas_udara,
                        'pm25' => $pm25,
                        // [RUMUS] Kelipatan baku mutu nasional PM2.5 tahunan 15 µg/m³ (PP 22/2021), 1 desimal.
                        'kali_baku_mutu' => $pm25 !== null ? round($pm25 / 15, 1) : null,
                        'tahun' => 2024,
                        'sumber' => $attr['sumber_udara'] ?? 'SatPM V6.GL.03 2024, ACAG Washington University (CC BY 4.0)',
                    ],
                ];
            }, $baris),
        ]);
    }

    /**
     * [API] GET /api/layers/{layer_id} [FR-03] — FeatureCollection satu layer.
     *
     * Query opsional:
     *   bbox  = minLng,minLat,maxLng,maxLat (derajat) untuk membatasi ke kotak tampilan; salah format -> 422.
     *   tahun = (hanya mesin_waktu) fitur dengan tahun <= nilai ini [FR-04]. Catatan: api.layer() di klien
     *           tidak mengirim bbox/tahun; slider Mesin Waktu menyaring di klien.
     * layer_id tidak dikenal -> 404; galat SQL -> 500 (dicatat di log).
     */
    public function show(Request $request, string $layerId): JsonResponse
    {
        if (! isset(self::LAYER[$layerId])) {
            return response()->json(['message' => 'Layer tidak dikenal.'], 404);
        }

        if ($layerId === 'kualitas_udara') {
            return $this->udara($request);
        }

        // Layer poligon besar yang membutuhkan BBOX Filtering
        $isLargePolygons = $layerId === 'rdtr';

        $kondisi = ['layer_id = ?'];
        $nilai = [$layerId];

        // BBOX Filtering untuk layer poligon berat
        if ($bbox = $request->query('bbox')) {
            $bagian = explode(',', (string) $bbox);
            if (count($bagian) !== 4 || count(array_filter($bagian, 'is_numeric')) !== 4) {
                return response()->json(['message' => 'Format bbox harus minLng,minLat,maxLng,maxLat (angka).'], 422);
            }
            $angka = array_map('floatval', $bagian);
            // [POSTGIS] Filter bounding box `&&` dengan indeks GIST; satuan derajat (SRID 4326).
            $kondisi[] = 'geom && ST_MakeEnvelope(?, ?, ?, ?, 4326)';
            array_push($nilai, $angka[0], $angka[1], $angka[2], $angka[3]);
        }

        // [FR-04] Mesin Waktu: proyek tanpa tahun selalu tampil; yang bertahun hanya bila <= tahun yang diminta.
        if ($layerId === 'mesin_waktu' && $request->filled('tahun')) {
            $request->validate(['tahun' => 'integer|between:2000,2100']);
            $kondisi[] = '(tahun IS NULL OR tahun <= ?)';
            $nilai[] = (int) $request->query('tahun');
        }

        // Limit hanya diterapkan pada poligon berat (1500) agar RAM tidak habis
        $limitSql = $isLargePolygons ? ' LIMIT 1500' : '';
        $orderSql = $isLargePolygons ? ' ORDER BY id DESC' : ' ORDER BY id ASC';

        // [POSTGIS] ST_Simplify toleransi 0,000005 derajat (~0,5 m) + GeoJSON 5 desimal (~1 m): bentuk tetap rapi,
        // ukuran respons berkurang.
        try {
            $baris = DB::select(
                'SELECT id, jenis, nama, atribut, tahun, sumber, 
                        ST_AsGeoJSON(ST_Simplify(geom, 0.000005), 5) AS geojson
                 FROM fitur_peta WHERE '.implode(' AND ', $kondisi) . $orderSql . $limitSql,
                $nilai,
            );
        } catch (\Throwable $e) {
            // Jangan membalas koleksi kosong: itu menyembunyikan galat SQL seolah layer memang tidak berisi data.
            Log::error(__METHOD__.": layer {$layerId}: ".$e->getMessage());

            return response()->json(['message' => 'Data layer gagal dimuat.'], 500);
        }

        if (! empty($baris)) {
            $tahunSekarang = (int) date('Y');

            return response()->json([
                'type' => 'FeatureCollection',
                'features' => array_map(function ($b) use ($layerId, $tahunSekarang) {
                    $attr = (array) json_decode($b->atribut ?? '{}', true);
                    // Tentukan apakah fitur ini "masa depan" (rencana/pembangunan) atau "eksisting", dari layer,
                    // jenis, tahun > tahun berjalan, atau kata kunci status. Hasilnya properti `status_jalur`
                    // (hanya layer mobilitas & mesin_waktu).
                    $statusRaw = strtolower(trim((string) ($attr['status_jalur'] ?? $attr['status'] ?? $attr['kondisi'] ?? '')));

                    $isFuture = $layerId === 'mesin_waktu'
                        || ($b->jenis ?? '') === 'proyek'
                        || ($b->tahun !== null && (int) $b->tahun > $tahunSekarang)
                        || str_contains($statusRaw, 'rencana')
                        || str_contains($statusRaw, 'pembangunan')
                        || str_contains($statusRaw, 'konstruksi')
                        || str_contains($statusRaw, 'masa_depan')
                        || str_contains($statusRaw, 'masa depan')
                        || str_contains($statusRaw, 'future')
                        || str_contains($statusRaw, 'planned');

                    $defaultProps = [
                        'jenis' => $b->jenis,
                        'nama' => $b->nama,
                        'tahun' => $b->tahun,
                        'sumber' => $b->sumber,
                    ];

                    if (in_array($layerId, ['mobilitas', 'mesin_waktu'], true)) {
                        $defaultProps['status_jalur'] = $isFuture ? 'masa_depan' : 'eksisting';
                    }

                    // Properti = kolom dasar + seluruh isi atribut jsonb (atribut menimpa bila kuncinya sama).
                    return [
                        'type' => 'Feature',
                        'id' => $b->id,
                        'geometry' => json_decode($b->geojson),
                        'properties' => array_merge($defaultProps, $attr),
                    ];
                }, $baris),
            ]);
        }

        return response()->json([
            'type' => 'FeatureCollection',
            'features' => [],
        ]);
    }
}