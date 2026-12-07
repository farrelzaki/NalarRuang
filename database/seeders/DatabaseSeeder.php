<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;

/**
 * [DATA] Seeder bawaan Laravel (`php artisan db:seed` tanpa --class). SENGAJA KOSONG.
 *
 * Data peta tidak dimuat dari sini, melainkan lewat:
 * - `php artisan db:seed --class=DemoPetaSeeder` (lokal; DemoPetaSeeder memanggil DataNyataSeeder di akhir), atau
 * - `php artisan nalar:muat-data` (routes/console.php, fase release Heroku di Procfile) yang menjalankan DemoPetaSeeder
 *   hanya bila sidik (md5) berkas data yang dipantau di data/ atau database/seeders/*.php berubah (atau dengan --paksa).
 * Tidak ada tabel pengguna/akun yang perlu diisi: sistem tanpa login dan tidak menyimpan data pribadi ([BR-6]).
 */
class DatabaseSeeder extends Seeder
{
    /**
     * Impor data layer (GeoJSON hasil QGIS) ditambahkan di sini oleh pemilik database/seeders/ (docs/KOLABORASI.md).
     */
    public function run(): void
    {
        // Kosong: lihat kepala berkas untuk seeder yang benar-benar dipakai.
    }
}
