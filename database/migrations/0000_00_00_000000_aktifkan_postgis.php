<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * [POSTGIS] Migrasi PERTAMA: aktifkan ekstensi PostGIS sebelum tabel lain dibuat.
 * Nama berkas berawalan 0000_00_00 supaya Laravel menjalankannya paling awal (urutan migrasi = urutan nama).
 * Tanpa ekstensi ini, kolom `geometry` dan fungsi ST_* (ST_Intersects, ST_DWithin, dst.) tidak dikenal.
 * Semua geometri disimpan di EPSG:4326 (docs/SISTEM.md bagian 2).
 * Butuh hak CREATE EXTENSION di basis data (lihat CLAUDE.md bagian Perintah).
 */
return new class extends Migration
{
    /** Pasang PostGIS; IF NOT EXISTS agar aman dijalankan ulang (mis. basis data yang ekstensinya sudah terpasang). */
    public function up(): void
    {
        DB::statement('CREATE EXTENSION IF NOT EXISTS postgis');
    }

    /** Lepas PostGIS saat rollback total (tabel spasial lain sudah lebih dulu dihapus oleh migrasinya). */
    public function down(): void
    {
        DB::statement('DROP EXTENSION IF EXISTS postgis');
    }
};
