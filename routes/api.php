<?php

/*
 * =====================================================================================================
 * routes/api.php — daftar SEMUA endpoint RESTful NalarRuang  [FR-12] [API]
 * =====================================================================================================
 * Laravel memberi awalan /api otomatis (bootstrap/app.php, withRouting api:), jadi '/search' = GET /api/search.
 * Grup middleware `api` + KompresiGzip. Tanpa Sanctum/auth: aplikasi tanpa akun dan login.
 * Frontend memanggil semuanya lewat satu pintu: resources/js/lib/api.ts.
 *
 * Ringkasan (method  path                      -> controller            : fitur):
 *   GET    /api/health               -> HealthController      : cek DB + PostGIS (setup, bukan kontrak fitur)
 *   GET    /api/layers               -> LayerController@index : daftar layer [FR-03]
 *   GET    /api/layers/{layer_id}    -> LayerController@show  : GeoJSON satu layer [FR-03][FR-04]
 *   GET    /api/search               -> SearchController      : Top 3 rekomendasi [FR-05][FR-06][FR-15]
 *   GET    /api/inspect              -> InspectController     : Detail Lokasi titik/wilayah/area [FR-08][FR-09][FR-17]
 *   GET    /api/commute              -> CommuteController     : estimasi rute A-B [FR-10][FR-11]
 *   GET    /api/lokasi               -> LokasiController      : saran nama tempat [FR-05][FR-10]
 *   POST   /api/lahan                -> LahanController       : Uji Lahan [FR-23]
 *   POST   /api/perumahan            -> PerumahanController@simpan : pasang listing [FR-24]
 *   GET    /api/perumahan/cari       -> PerumahanController@cari   : listing dalam bbox [FR-24]
 *   DELETE /api/perumahan/{id}       -> PerumahanController@hapus  : hapus listing dengan token_kelola [FR-24]
 * Controller tanpa nama method (mis. SearchController::class) = controller satu aksi (method __invoke).
 */

use App\Http\Controllers\Api\CommuteController;
use App\Http\Controllers\Api\HealthController;
use App\Http\Controllers\Api\InspectController;
use App\Http\Controllers\Api\LahanController;
use App\Http\Controllers\Api\LayerController;
use App\Http\Controllers\Api\LokasiController;
use App\Http\Controllers\Api\PerumahanController;
use App\Http\Controllers\Api\SearchController;
use Illuminate\Support\Facades\Route;

// Endpoint fitur mengikuti kontrak API di docs/SISTEM.md bagian 2.
Route::get('/health', HealthController::class);
Route::get('/layers', [LayerController::class, 'index']);
Route::get('/layers/{layer_id}', [LayerController::class, 'show']);
Route::get('/search', SearchController::class);
Route::get('/inspect', InspectController::class);
Route::get('/commute', CommuteController::class);
Route::get('/lokasi', LokasiController::class);
Route::post('/lahan', LahanController::class);

// FR-24 (listing properti) — disetujui PM dan tim 26 Nov 2026; kontrak di docs/SISTEM.md bagian 2 (docs/RENCANA.md TBD-12).
Route::post('/perumahan', [PerumahanController::class, 'simpan']);
Route::get('/perumahan/cari', [PerumahanController::class, 'cari']);
Route::delete('/perumahan/{id}', [PerumahanController::class, 'hapus']);
