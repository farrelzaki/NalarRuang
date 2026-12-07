<?php

namespace App\Http\Middleware;

use Illuminate\Http\Request;
use Inertia\Middleware;

/**
 * Middleware Inertia: menjembatani Laravel dan React. Kunjungan pertama merender resources/views/app.blade.php;
 * navigasi berikutnya dikirim sebagai JSON props ke halaman di resources/js/Pages/ (Landing, Peta).
 * Didaftarkan pada grup middleware `web` di bootstrap/app.php (rute di routes/web.php).
 *
 * [BR-6] Selain props bawaan Inertia, props bersama hanya `nama` aplikasi: persona TIDAK pernah dibagikan dari server.
 */
class HandleInertiaRequests extends Middleware
{
    /**
     * Template akar yang dimuat pada kunjungan halaman pertama.
     */
    protected $rootView = 'app';

    /**
     * Versi aset untuk memaksa muat ulang saat build berubah.
     */
    public function version(Request $request): ?string
    {
        return parent::version($request);
    }

    /**
     * Props yang dibagikan ke semua halaman. Jangan menaruh preferensi persona di sini:
     * persona hanya hidup di sessionStorage klien (CLAUDE.md aturan 2).
     *
     * [BR-6] Titik penjaminan: server tidak membagikan maupun menyimpan persona. Persona hanya ikut sebagai
     * parameter persona[] di tiap permintaan (/api/search, /api/inspect, POST /api/lahan), dipakai menghitung, lalu dibuang.
     *
     * @return array<string, mixed>
     */
    public function share(Request $request): array
    {
        return [
            ...parent::share($request),
            'nama' => config('app.name'),
        ];
    }
}
