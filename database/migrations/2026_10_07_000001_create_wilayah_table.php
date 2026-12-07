<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Batas wilayah (kelurahan/desa) untuk Requirement Search dan penilaian wilayah (FR-06, FR-09).
 * Skema sementara untuk demo; disesuaikan dengan ERD WBS 1.2.2 (TBD-04).
 *
 * [DATA] Diisi DemoPetaSeeder dari GeoJSON batas desa BIG (data/geojson/demo), lalu sebagian kolom ditimpa
 * data nyata oleh DataNyataSeeder (mis. kualitas udara PM2.5).
 * [POSTGIS] Dipakai controller lain lewat ST_Contains/ST_Intersects, mis. PerumahanController::simpan
 * memeriksa apakah titik listing berada di salah satu poligon wilayah (= di dalam Jabodetabek).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('wilayah', function (Blueprint $table) {
            $table->id();
            // Nama kelurahan/desa; kecamatan dan kota disimpan terpisah untuk pencarian nama wilayah [FR-05].
            $table->string('nama');
            $table->string('kecamatan')->nullable();
            $table->string('kota')->nullable();
            $table->string('tipe_kawasan')->nullable();
            // Kategori kualitas udara (ISPU): sehat, kurang_sehat, tidak_sehat, berbahaya. Data contoh.
            $table->string('kualitas_udara')->nullable();
            // Atribut tambahan yang skemanya bebas (JSONB), agar tidak perlu migrasi baru tiap ada data baru.
            $table->jsonb('atribut')->default('{}');
            // [POSTGIS] Poligon batas wilayah, MultiPolygon di SRID 4326 (lng/lat derajat, WGS84).
            $table->geometry('geom', subtype: 'multipolygon', srid: 4326);
            $table->timestamps();
        });

        // [POSTGIS] Indeks spasial GIST: membuat ST_Contains/ST_Intersects/operator && cepat
        // (menyaring dulu berdasarkan bounding box sebelum cek geometri persis).
        DB::statement('CREATE INDEX wilayah_geom_gist ON wilayah USING GIST (geom)');
    }

    public function down(): void
    {
        Schema::dropIfExists('wilayah');
    }
};
