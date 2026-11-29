<?php

namespace Tests\Unit;

use App\Services\RailGraph;
use PHPUnit\Framework\TestCase;

class RailGraphTest extends TestCase
{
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

    public function test_jalur_null_bila_titik_sama(): void
    {
        $graf = new RailGraph([[[106.80, -6.50], [106.80, -6.49]]]);
        $this->assertNull($graf->jalur([106.80, -6.50], [106.80, -6.50]));
    }
}
