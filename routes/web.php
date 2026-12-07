<?php

use Illuminate\Support\Facades\Route;

/*
 * routes/web.php — rute HALAMAN (bukan data). Hanya dua halaman Inertia:
 *   /      -> resources/js/Pages/Landing.tsx  [FR-22] landing page
 *   /peta  -> resources/js/Pages/Peta.tsx     [FR-01] peta utama (semua fitur peta, panel, dan dialog persona)
 * Route::inertia langsung merender komponen halaman tanpa controller; datanya diambil klien dari /api/*.
 * Pintasan demo: /peta?persona=commuter,zen dan /peta?mesin=leaflet dibaca di klien, bukan di sini.
 */

Route::inertia('/', 'Landing')->name('landing');
Route::inertia('/peta', 'Peta')->name('peta');
// FR-24 (listing properti, disetujui PM dan tim 26 Nov 2026) — dulu di sini ada rute halaman demo terpisah.
// Catatan: rute /demo-perumahan itu sudah dipensiunkan (fase 5, commit d83c2708). [FR-24] kini ada di /peta:
// mode cari "Rumah" membuka panel listing; datanya dari [API] GET /api/perumahan/cari.
