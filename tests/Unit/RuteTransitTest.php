<?php

/**
 * Tes unit App\Services\RuteTransit::rakit(): merakit rute transit multimoda (KRL, TransJakarta, transfer)
 * dari respons /fares Commute Data API menjadi garis, langkah, biaya, dan menit untuk Commute Simulator [FR-11].
 * Dipakai CommuteController. Fungsi routing dan warna koridor disuntik sebagai closure agar tes tanpa jaringan.
 */

namespace Tests\Unit;

use App\Services\RuteTransit;
use PHPUnit\Framework\TestCase;

class RuteTransitTest extends TestCase
{
    /** Potongan respons /fares Commute Data API: KRL Bogor, transfer jalan kaki, lalu TransJakarta. */
    private function tarif(): array
    {
        return [
            'legs' => [
                ['type' => 'RIDE', 'line' => 'KCI:B', 'operator' => 'KCI', 'from' => ['id' => 'KCI-BOO', 'name' => 'Bogor'], 'to' => ['id' => 'KCI-CW', 'name' => 'Cawang'],
                    'stops' => [['id' => 'KCI-BOO'], ['id' => 'KCI-DP'], ['id' => 'KCI-CW']], 'distanceM' => 39000],
                ['type' => 'TRANSFER', 'from' => ['id' => 'KCI-CW', 'name' => 'Cawang'], 'to' => ['id' => 'TJ-X', 'name' => 'Cikoko'], 'distanceM' => 600],
                ['type' => 'RIDE', 'line' => 'TJ:9', 'operator' => 'TJ', 'from' => ['id' => 'TJ-X', 'name' => 'Cikoko'], 'to' => ['id' => 'TJ-Y', 'name' => 'Pancoran'],
                    'stops' => [['id' => 'TJ-X'], ['id' => 'TJ-Y']], 'distanceM' => 3000],
            ],
            'segments' => [['fare' => 5000], ['fare' => 3500]],
            'totalFare' => 8500,
        ];
    }

    /** Koordinat [lng, lat] tiap halte/stasiun yang dirujuk tarif(). */
    private function koordinat(): array
    {
        return [
            'KCI-BOO' => [106.79, -6.59], 'KCI-DP' => [106.82, -6.40], 'KCI-CW' => [106.86, -6.24],
            'TJ-X' => [106.86, -6.243], 'TJ-Y' => [106.84, -6.243],
        ];
    }

    /** [RUMUS] Rute KRL -> transfer -> TJ: garis per ruas, biaya 8500, waktu 88 menit, rincian dan langkah navigasi. */
    public function test_rakit_rute_multimoda(): void
    {
        $dipanggil = [];
        $rute = (new RuteTransit())->rakit($this->tarif(), $this->koordinat(), ['KCI:B' => 'Lin Bogor'], function (string $jenis, array $p, array $q) use (&$dipanggil) {
            $dipanggil[] = $jenis;

            return [$p, [($p[0] + $q[0]) / 2, ($p[1] + $q[1]) / 2], $q];
        });

        $this->assertNotNull($rute);
        $this->assertSame(['krl', 'krl', 'tj:9'], $dipanggil, 'Ruas KRL mengikuti rel; ruas TransJakarta mengikuti jalur koridor 9.');
        $this->assertCount(2, $rute['garis']);
        $this->assertCount(5, $rute['garis'][0]);
        $this->assertCount(3, $rute['garis'][1]);
        $this->assertCount(1, $rute['transfer']);
        $this->assertSame(8500, $rute['biaya']);
        // 39000/650 + 5 tunggu = 65; transfer 600/70 = 9; 3000/300 + 4 = 14.
        $this->assertSame(88, $rute['menit']);
        $this->assertSame(['KRL Bogor 65 mnt', 'Pindah 600 m', 'TransJakarta 9 14 mnt'], $rute['rincian']);
        $this->assertSame(['KCI-BOO', 'KCI-CW', 'TJ-X', 'TJ-Y'], array_column($rute['stasiun'], 'id'));

        // Langkah perjalanan untuk daftar ala navigasi (T-042).
        $this->assertSame(['naik', 'pindah', 'naik'], array_column($rute['langkah'], 'tipe'));
        $this->assertSame(['moda' => 'KRL Bogor', 'jenis' => 'krl', 'lin' => 'bogor', 'dari' => 'Bogor', 'ke' => 'Cawang', 'henti' => 2],
            array_intersect_key($rute['langkah'][0], array_flip(['moda', 'jenis', 'lin', 'dari', 'ke', 'henti'])));
        $this->assertSame(['tj', 'tj', 1], [$rute['langkah'][2]['jenis'], $rute['langkah'][2]['lin'], $rute['langkah'][2]['garis']]);
    }

    /** Warna koridor TJ dari data dipakai sebagai 'lin'; 'jenis' tetap 'tj' untuk ikon. */
    public function test_koridor_tj_pakai_warna_sungguhan_bila_tersedia(): void
    {
        $diminta = [];
        $rute = (new RuteTransit())->rakit(
            $this->tarif(),
            $this->koordinat(),
            ['KCI:B' => 'Lin Bogor'],
            fn (string $jenis, array $p, array $q) => [$p, $q],
            function (string $koridor) use (&$diminta) {
                $diminta[] = $koridor;

                return $koridor === '9' ? '#ff6600' : null;
            },
        );

        $this->assertSame(['9'], $diminta, 'Hanya ruas naik TransJakarta yang meminta warna koridor.');
        $this->assertSame('#ff6600', $rute['langkah'][2]['lin']);
        // jenis tetap "tj" polos (dipakai frontend untuk pilih ikon bus, bukan warna).
        $this->assertSame('tj', $rute['langkah'][2]['jenis']);
    }

    /** [CADANGAN] Tanpa warna koridor, 'lin' jatuh ke 'tj' generik. */
    public function test_koridor_tj_tanpa_warna_data_tetap_navy_generik(): void
    {
        $rute = (new RuteTransit())->rakit($this->tarif(), $this->koordinat(), ['KCI:B' => 'Lin Bogor'], fn () => null, fn () => null);

        $this->assertSame('tj', $rute['langkah'][2]['lin']);
    }

    /** [CADANGAN] totalFare null -> biaya dijumlah dari fare tiap segmen (8500). */
    public function test_tarif_kosong_dijumlah_dari_segmen(): void
    {
        $tarif = $this->tarif();
        $tarif['totalFare'] = null;

        $rute = (new RuteTransit())->rakit($tarif, $this->koordinat(), [], fn () => null);

        $this->assertSame(8500, $rute['biaya']);
    }

    /** Respons tanpa legs menghasilkan null (tidak ada rute transit). */
    public function test_tanpa_ruas_null(): void
    {
        $this->assertNull((new RuteTransit())->rakit(['legs' => []], [], [], fn () => null));
    }
}
