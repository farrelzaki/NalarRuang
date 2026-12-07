<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Kompres respons JSON API yang besar (layer peta bisa beberapa MB) bila klien menerima gzip.
 * `php artisan serve` tidak mengompres sendiri; di produksi ini boleh diganti kompresi web server.
 *
 * Didaftarkan pada grup middleware `api` di bootstrap/app.php, jadi berlaku untuk semua rute /api/*.
 * Paling terasa untuk GET /api/layers/{layer_id} [FR-03] yang mengirim GeoJSON besar.
 */
class KompresiGzip
{
    /** Respons di bawah ~10 KB tidak dikompres (hematnya kecil, biaya CPU tetap). */
    private const MIN_BYTE = 10_000;

    /** Jalankan request dulu ($next), lalu kompres isi responsnya bila memenuhi syarat. */
    public function handle(Request $request, Closure $next): Response
    {
        $respons = $next($request);

        // Lewati: berkas/stream, respons yang sudah terkompres, klien tanpa dukungan gzip, atau ekstensi zlib tidak ada.
        if ($respons instanceof BinaryFileResponse || $respons instanceof StreamedResponse
            || $respons->headers->has('Content-Encoding')
            || ! str_contains((string) $request->header('Accept-Encoding'), 'gzip')
            || ! function_exists('gzencode')) {
            return $respons;
        }

        $isi = $respons->getContent();
        if ($isi === false || strlen($isi) < self::MIN_BYTE) {
            return $respons;
        }

        // Level 6 = kompromi umum antara ukuran dan kecepatan. Content-Length lama dibuang karena isi berubah;
        // Vary memberi tahu cache bahwa respons bergantung pada Accept-Encoding.
        $respons->setContent(gzencode($isi, 6));
        $respons->headers->set('Content-Encoding', 'gzip');
        $respons->headers->set('Vary', 'Accept-Encoding', false);
        $respons->headers->remove('Content-Length');

        return $respons;
    }
}
