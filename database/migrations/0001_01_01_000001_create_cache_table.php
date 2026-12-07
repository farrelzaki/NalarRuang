<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Tabel cache bawaan Laravel (driver `database`, CACHE_STORE=database di .env.example).
 * Di NalarRuang dipakai antara lain oleh CommuteController untuk menyimpan respons Valhalla/OSRM/
 * Commute Data API (Cache::remember) agar server publik routing tidak dipanggil berulang untuk rute yang sama.
 * - cache       : pasangan kunci -> nilai terserialisasi + waktu kedaluwarsa (detik epoch).
 * - cache_locks : kunci atomik (Cache::lock) agar dua proses tidak menghitung hal yang sama bersamaan.
 * Catatan: beberapa kunci CommuteController di-cache selamanya (koordinat stasiun, warna koridor TransJakarta).
 * DemoPetaSeeder menghapus kunci koordinat stasiun dan graf rel KRL/MRT/LRT saat reseed, tetapi tidak warna
 * koridor maupun graf koridor TransJakarta; untuk itu jalankan `php artisan cache:clear` setelah reseed.
 */
return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        Schema::create('cache', function (Blueprint $table) {
            $table->string('key')->primary();
            $table->mediumText('value');
            $table->bigInteger('expiration')->index();
        });

        Schema::create('cache_locks', function (Blueprint $table) {
            $table->string('key')->primary();
            $table->string('owner');
            $table->bigInteger('expiration')->index();
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::dropIfExists('cache');
        Schema::dropIfExists('cache_locks');
    }
};
