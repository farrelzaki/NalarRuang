<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Semua fitur keenam layer dalam satu tabel (FR-03, FR-04).
 * layer_id: historis_risiko, ekosistem, inklusivitas, mobilitas, mesin_waktu, legalitas (docs/SISTEM.md bagian 2).
 * jenis: subtipe dalam layer, mis. banjir, rth, poi, akses, trotoar, krl, mrt, lrt, stasiun, halte, tol, proyek, legal.
 * Skema sementara untuk demo; disesuaikan dengan ERD WBS 1.2.2 (TBD-04).
 *
 * [FR-03] Tabel inti layer peta. Contoh pemakaian di kode: CommuteController membaca jenis 'stasiun'/'halte'
 * (kandidat naik/turun), jenis 'krl'/'mrt'/'lrt' dan layer_id 'jaringan_tj' (graf rel/koridor), serta
 * layer_id 'mobilitas' + jenis 'ganjil_genap' (poligon kawasan ganjil-genap).
 * [DATA] Diisi seeder dari GeoJSON hasil QGIS/OSM/InaRISK/GTFS (data/geojson/demo).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('fitur_peta', function (Blueprint $table) {
            $table->id();
            // Indeks biasa (B-tree) karena hampir semua query menyaring layer_id dan/atau jenis lebih dulu.
            $table->string('layer_id', 32)->index();
            $table->string('jenis', 32)->index();
            $table->string('nama')->nullable();
            // Atribut bebas per jenis (JSONB), mis. atribut->>'kode' (id stasiun Commute Data API),
            // atribut->>'koridor' dan atribut->>'warna' (koridor TransJakarta), atribut->>'moda'.
            $table->jsonb('atribut')->default('{}');
            // [FR-04] Tahun fitur untuk slider Mesin Waktu (proyek/infrastruktur per tahun).
            $table->unsignedSmallInteger('tahun')->nullable();
            // [DATA] Sumber/lisensi data fitur ini.
            $table->string('sumber')->nullable();
            // [POSTGIS] Geometri bebas tipe (titik, garis, poligon) dalam satu kolom, SRID 4326 (derajat lng/lat).
            $table->geometry('geom', srid: 4326);
            $table->timestamps();
        });

        // [POSTGIS] Indeks spasial GIST untuk ST_Intersects, ST_DWithin, bbox (&&), dan KNN (<->).
        DB::statement('CREATE INDEX fitur_peta_geom_gist ON fitur_peta USING GIST (geom)');
    }

    public function down(): void
    {
        Schema::dropIfExists('fitur_peta');
    }
};
