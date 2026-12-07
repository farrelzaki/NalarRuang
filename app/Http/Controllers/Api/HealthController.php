<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * GET /api/health — cek koneksi basis data dan versi PostGIS.
 * Dipakai saat setup dan staging (WBS 1.2.4, 1.2.5); bukan bagian kontrak fitur.
 *
 * [API] GET /api/health [FR-12]. Respons sehat: {status: "ok", database: "pgsql", postgis: "3.6.x"} (HTTP 200).
 * Basis data mati atau ekstensi PostGIS belum aktif -> {status: "error", database: "pgsql", postgis: null} (HTTP 503),
 * pesan galatnya hanya dicatat di log (tidak dikirim ke klien).
 * Berbeda dengan /up (health check bawaan Laravel di bootstrap/app.php) yang tidak menyentuh basis data.
 */
class HealthController extends Controller
{
    /** Controller satu aksi: dipetakan langsung di routes/api.php. */
    public function __invoke(): JsonResponse
    {
        try {
            // [POSTGIS] postgis_lib_version() gagal bila ekstensi belum dibuat (migrasi aktifkan_postgis).
            $postgis = DB::selectOne('select postgis_lib_version() as versi')->versi;

            return response()->json([
                'status' => 'ok',
                'database' => DB::connection()->getDriverName(),
                'postgis' => $postgis,
            ]);
        } catch (Throwable $e) {
            Log::warning(__METHOD__.': '.$e->getMessage());
            return response()->json([
                'status' => 'error',
                'database' => DB::connection()->getDriverName(),
                'postgis' => null,
            ], 503);
        }
    }
}
