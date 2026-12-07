<?php

/**
 * Tes unit App\Services\RailGraph: graf jalur rel dari LineString dan jalur terpendek Dijkstra.
 * Dipakai CommuteController (grafRel) agar rute KRL/MRT/LRT mengikuti rel, bukan garis lurus ([FR-11]).
 */

namespace Tests\Unit;

use App\Services\RailGraph;
use PHPUnit\Framework\TestCase;

class RailGraphTest extends TestCase
{
    /** Jalur dari ujung selatan ke cabang utara melewati simpul tengah: 4 koordinat, panjang +-4448 m. */
    public function test_jalur_terpendek_mengikuti_percabangan(): void
    {
        // Dua lintasan berbagi simpul tengah: A–T–B dan T–C.
        $graf = new RailGraph([
            [[106.80, -6.50], [106.80, -6.49], [106.80, -6.48]],
            [[106.80, -6.48], [106.80, -6.46]],
            [[106.80, -6.48], [106.82, -6.48]],
        ]);

        $hasil = $graf->jalur([106.8001, -6.5001], [106.8001, -6.4601]);

        $this->assertNotNull($hasil);
        $this->assertCount(4, $hasil['koordinat']);
        $this->assertEqualsWithDelta(4448, $hasil['meter'], 30);
    }

    /** Celah +-11 m antarlintasan harus disambung sehingga rute tidak memutar lewat cabang timur (< 4600 m). */
    public function test_celah_kecil_antarlintasan_disambung(): void
    {
        // Lintasan utara berhenti +-11 m sebelum lintasan selatan; tanpa penyambungan, satu-satunya jalan
        // adalah memutar lewat cabang timur yang panjang.
        $graf = new RailGraph([
            [[106.80, -6.50], [106.80, -6.48]],
            [[106.80, -6.4799], [106.80, -6.46]],
            [[106.80, -6.50], [106.90, -6.50], [106.90, -6.46], [106.80, -6.46]],
        ]);

        $hasil = $graf->jalur([106.80, -6.50], [106.80, -6.46]);

        $this->assertNotNull($hasil);
        $this->assertLessThan(4600, $hasil['meter']);
    }

    /** Rel ganda sejajar: pindah rel di tempat, bukan memutar ke wesel 4 km (< 1300 m). */
    public function test_jalur_ganda_tidak_memutar_ke_wesel(): void
    {
        // Dua rel sejajar (+-9 m) yang hanya tersambung di wesel selatan; stasiun awal menempel ke rel barat,
        // stasiun tujuan ke rel timur. Rute harus pindah rel di tempat, bukan memutar 4 km ke wesel.
        $graf = new RailGraph([
            [[106.80000, -6.50], [106.80000, -6.48], [106.80000, -6.47]],
            [[106.80008, -6.50], [106.80008, -6.48], [106.80008, -6.47]],
            [[106.80000, -6.50], [106.80008, -6.50]],
        ]);

        $hasil = $graf->jalur([106.79999, -6.48], [106.80009, -6.47]);

        $this->assertNotNull($hasil);
        $this->assertLessThan(1300, $hasil['meter']);
    }

    /** Titik awal sama dengan tujuan menghasilkan null (tidak ada rute). */
    public function test_jalur_null_bila_titik_sama(): void
    {
        $graf = new RailGraph([[[106.80, -6.50], [106.80, -6.49]]]);
        $this->assertNull($graf->jalur([106.80, -6.50], [106.80, -6.50]));
    }
}
