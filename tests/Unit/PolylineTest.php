<?php

/**
 * Tes unit App\Services\Polyline::decode(): dekode encoded polyline (format Google) dari Valhalla
 * menjadi daftar [lng, lat]. Dipakai CommuteController untuk menggambar rute ([FR-11]).
 */

namespace Tests\Unit;

use App\Services\Polyline;
use PHPUnit\Framework\TestCase;

class PolylineTest extends TestCase
{
    /** Contoh resmi Google presisi 5 harus terdekode tepat, dengan urutan [lng, lat] (bukan [lat, lng]). */
    public function test_contoh_resmi_google_presisi_5(): void
    {
        // Contoh dokumentasi Google: (38.5,-120.2), (40.7,-120.95), (43.252,-126.453).
        $this->assertSame(
            [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]],
            Polyline::decode('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5),
        );
    }

    /** String kosong menghasilkan array kosong, bukan error. */
    public function test_kosong(): void
    {
        $this->assertSame([], Polyline::decode(''));
    }
}
