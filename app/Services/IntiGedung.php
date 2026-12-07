<?php

namespace App\Services;

/**
 * Ruang inti (tangga dan lift) di gedung kos/apartemen Uji Lahan (FR-23). Logika murni: tanpa HTTP, tanpa basis data.
 *
 * Gedung berkoridor tengah diisi unit di sepanjang koridor; beberapa slot unit diganti ruang inti supaya penghuni lantai
 * atas bisa naik-turun:
 * - apartemen: satu inti utama berisi lift + tangga (muka ±7 m), ditambah tangga darurat (muka ±3 m);
 * - kos: tangga (muka ±2,5 m), tanpa lift.
 * Inti utama tiap zona bangunan diletakkan pada unit terdekat ke titik acuan (lobi, gerbang, atau pusat zona). Selama masih
 * ada unit yang berjarak lebih dari JARAK_MAKS dari inti terdekat, tangga ditambah pada unit yang menjangkau unit belum
 * terlayani paling banyak, jadi tangga kira-kira tiap dua kali JARAK_MAKS. Gedung satu lantai tidak butuh inti.
 *
 * [FR-23] PERAN DALAM SISTEM
 * - Dipanggil App\Http\Controllers\Api\LahanController ([API] POST /api/lahan) setelah petak unit dibuat di PostGIS:
 *   controller mengirim pusat tiap unit (meter, proyeksi datar) lalu menandai unit terpilih sebagai lift/tangga.
 *   Dites di tests/Unit/IntiGedungTest.php.
 * - Semua jarak di sini Euclidean (hypot) dalam meter, karena koordinat sudah diproyeksikan; tidak ada query basis data.
 *
 * DAFTAR ISI: fungsiUtama(), slot(), pilih() (otomatis), pasangManual() (pin pengguna), jauh() (peringatan),
 * ringkas() (ringkasan respons), lalu pembantu privat kelompok(), tetangga(), terdekat(), rata().
 */
class IntiGedung
{
    /** Lebar muka inti di sepanjang koridor (m), per tipe dan fungsi. */
    public const MUKA = [
        'apartemen' => ['lift' => 7.0, 'tangga' => 3.0],
        'kos' => ['tangga' => 2.5],
    ];

    /** [RUMUS] Jarak terjauh unit ke inti terdekat (m), diukur antarpusat. Unit lebih jauh dari ini memicu tangga tambahan. */
    public const JARAK_MAKS = 20.0;

    /** Fungsi inti utama per tipe: apartemen = lift, kos = tangga, tipe lain (rumah tapak/pribadi) = null (tanpa inti). */
    public static function fungsiUtama(string $tipe): ?string
    {
        return match ($tipe) {
            'apartemen' => 'lift',
            'kos' => 'tangga',
            default => null,
        };
    }

    /** [RUMUS] Jumlah slot unit yang dipakai satu inti: ceil(muka inti / lebar unit), minimal 1. Contoh lift apartemen 7 m, unit 4,5 m -> 2 slot. */
    public static function slot(string $tipe, string $fungsi, float $lebarUnit): int
    {
        $muka = self::MUKA[$tipe][$fungsi] ?? 0.0;
        if ($muka <= 0 || $lebarUnit <= 0) {
            return 0;
        }

        return max(1, (int) ceil($muka / $lebarUnit - 1e-6));
    }

    /**
     * Pilih unit yang menjadi ruang inti (penempatan OTOMATIS, dipakai bila pengguna tidak menaruh pin inti sendiri).
     * Algoritma per zona bangunan (rakus/greedy, mirip set cover):
     *  1. inti utama di unit terdekat ke titik acuan;
     *  2. ulangi: pilih unit yang menjangkau (<= JARAK_MAKS) paling banyak unit belum terlayani, jadikan tangga;
     *  3. berhenti bila semua unit terlayani atau unit tersisa terlalu sedikit.
     *
     * @param  list<array{0: float, 1: float}>  $pusat  pusat tiap unit (meter, proyeksi datar)
     * @param  list<int|string>  $zona  zona bangunan tiap unit (sejajar $pusat)
     * @param  array<int|string, array{0: float, 1: float}>  $acuan  titik acuan inti utama per zona; zona tanpa acuan memakai pusat unitnya
     * @param  float  $lebarUnit  lebar muka satu unit di sepanjang koridor (m)
     * @param  float  $jarakSeberang  jarak antarpusat unit yang saling berhadapan/membelakangi (m); slot satu inti tidak boleh sejauh ini
     * @return list<array{fungsi: string, utama: bool, unit: list<int>}>
     */
    public static function pilih(string $tipe, int $lantai, array $pusat, array $zona, array $acuan, float $lebarUnit, float $jarakSeberang): array
    {
        $utama = self::fungsiUtama($tipe);
        if ($utama === null || $lantai < 2 || $pusat === []) {
            return [];
        }
        $slotUtama = self::slot($tipe, $utama, $lebarUnit);
        $slotTangga = self::slot($tipe, 'tangga', $lebarUnit);

        // Kelompokkan indeks unit per zona bangunan: tiap gedung terpisah mendapat inti sendiri.
        $perZona = [];
        foreach ($zona as $i => $z) {
            $perZona[(string) $z][] = $i;
        }

        $hasil = [];
        foreach ($perZona as $z => $daftar) {
            // Gedung yang terlalu kecil (inti akan menghabiskan hampir semua unit) dibiarkan tanpa inti.
            if (count($daftar) < $slotUtama + 2) {
                continue;
            }
            // [CADANGAN] Tanpa titik acuan (lobi/gerbang), inti utama diletakkan dekat titik rata-rata (pusat) unit zona ini.
            $titik = $acuan[$z] ?? self::rata(array_map(fn ($i) => $pusat[$i], $daftar));
            $terpakai = [];
            $inti = [];

            $benih = self::terdekat($daftar, $pusat, $titik);
            $inti[] = ['fungsi' => $utama, 'utama' => true, 'unit' => self::kelompok($benih, $slotUtama, $daftar, $pusat, $terpakai, $lebarUnit, $jarakSeberang)];

            // Tangga tambahan sampai semua unit cukup dekat ke salah satu inti. Tiap tangga baru diletakkan pada unit yang menjangkau
            // unit belum terlayani paling banyak, jadi jumlah tangga sedikit tetapi tidak ada unit yang jauh dari tangga.
            $tetangga = self::tetangga($daftar, $pusat, self::JARAK_MAKS);
            $terlayani = [];
            $layani = function (array $grup) use (&$terlayani, $tetangga) {
                foreach ($grup as $j) {
                    foreach ($tetangga[$j] as $i) {
                        $terlayani[$i] = true;
                    }
                }
            };
            // Jarak tiap unit ke inti terdekat: bila beberapa calon sama baiknya, yang terjauh dari inti dipilih (tangga ke ujung sayap).
            $jarak = array_fill_keys($daftar, INF);
            $catat = function (array $grup) use (&$jarak, $daftar, $pusat) {
                foreach ($daftar as $i) {
                    foreach ($grup as $j) {
                        $jarak[$i] = min($jarak[$i], hypot($pusat[$i][0] - $pusat[$j][0], $pusat[$i][1] - $pusat[$j][1]));
                    }
                }
            };
            $layani($inti[0]['unit']);
            $catat($inti[0]['unit']);
            // Ulangi selama masih ada unit belum terlayani DAN unit bebas cukup untuk satu tangga lagi (sisakan minimal 1 unit hunian).
            while (count($terlayani) < count($daftar) && count($daftar) - count($terpakai) > $slotTangga + 1) {
                $pilih = null;
                $skor = 0;
                foreach ($daftar as $i) {
                    if (isset($terpakai[$i])) {
                        continue;
                    }
                    // Skor calon = berapa unit belum terlayani dalam radius JARAK_MAKS dari unit ini.
                    $s = 0;
                    foreach ($tetangga[$i] as $j) {
                        $s += isset($terlayani[$j]) ? 0 : 1;
                    }
                    if ($s > $skor || ($s === $skor && $s > 0 && $jarak[$i] > $jarak[$pilih] + 1e-9)) {
                        $skor = $s;
                        $pilih = $i;
                    }
                }
                if ($pilih === null) {
                    break;
                }
                $grup = self::kelompok($pilih, $slotTangga, $daftar, $pusat, $terpakai, $lebarUnit, $jarakSeberang);
                $inti[] = ['fungsi' => 'tangga', 'utama' => false, 'unit' => $grup];
                $layani($grup);
                $catat($grup);
            }
            array_push($hasil, ...$inti);
        }

        return $hasil;
    }

    /** Paling banyak posisi inti manual dalam satu permintaan. */
    public const PIN_MAKS = 100;

    /** Pin manual yang lebih jauh dari ini (m) dari unit mana pun dilewati (bukan di gedung). */
    public const JARAK_PIN_MAKS = 15.0;

    /**
     * Posisi inti yang ditentukan pengguna (digeser di peta; dikirim sebagai `inti` di POST /api/lahan, paling banyak PIN_MAKS). Tiap pin, berurutan, memakai unit terdekat yang belum dipakai
     * sebagai benih lalu tetangga sederet sesuai ukuran fungsinya, jadi bentuk inti sama dengan penempatan otomatis. Tidak ada
     * tangga yang ditambah otomatis; kos tanpa lift (`lift` diperlakukan `tangga`).
     *
     * @param  list<array{0: float, 1: float}>  $pusat  pusat tiap unit (meter)
     * @param  list<array{fungsi: string, titik: array{0: float, 1: float}}>  $pin  titik pin (meter, proyeksi yang sama)
     * @return list<array{fungsi: string, utama: bool, unit: list<int>, pin: int}>
     */
    public static function pasangManual(string $tipe, int $lantai, array $pusat, array $pin, float $lebarUnit, float $jarakSeberang): array
    {
        if (self::fungsiUtama($tipe) === null || $lantai < 2 || $pusat === []) {
            return [];
        }
        $daftar = array_keys($pusat);
        $terpakai = [];
        $hasil = [];
        foreach ($pin as $k => $p) {
            // Kos tidak punya lift: pin 'lift' diturunkan jadi 'tangga'.
            $fungsi = $tipe === 'kos' || $p['fungsi'] !== 'lift' ? 'tangga' : 'lift';
            $slot = self::slot($tipe, $fungsi, $lebarUnit);
            $bebas = array_values(array_filter($daftar, fn ($i) => ! isset($terpakai[$i])));
            if ($bebas === [] || count($bebas) <= $slot) {
                break;
            }
            $benih = self::terdekat($bebas, $pusat, $p['titik']);
            // Pin yang jatuh di luar gedung (lebih dari JARAK_PIN_MAKS dari unit mana pun) diabaikan, bukan galat.
            if (hypot($pusat[$benih][0] - $p['titik'][0], $pusat[$benih][1] - $p['titik'][1]) > self::JARAK_PIN_MAKS) {
                continue;
            }
            // Pin pertama yang berhasil dipasang menjadi inti utama.
            $hasil[] = ['fungsi' => $fungsi, 'utama' => $hasil === [], 'unit' => self::kelompok($benih, $slot, $daftar, $pusat, $terpakai, $lebarUnit, $jarakSeberang), 'pin' => $k];
        }

        return $hasil;
    }

    /**
     * Jumlah unit (bukan inti) yang berjarak lebih dari JARAK_MAKS dari inti terdekat: peringatan saat posisi inti diatur
     * sendiri. Tanpa inti sama sekali = 0 (gedung satu lantai tidak butuh tangga).
     *
     * @param  list<array{0: float, 1: float}>  $pusat
     * @param  list<array{unit: list<int>}>  $inti
     */
    public static function jauh(array $pusat, array $inti): int
    {
        $titikInti = [];
        foreach ($inti as $g) {
            foreach ($g['unit'] as $j) {
                $titikInti[$j] = $pusat[$j];
            }
        }
        if ($titikInti === []) {
            return 0;
        }
        $n = 0;
        foreach ($pusat as $i => $p) {
            if (isset($titikInti[$i])) {
                continue;
            }
            $dekat = false;
            foreach ($titikInti as $q) {
                if (hypot($p[0] - $q[0], $p[1] - $q[1]) <= self::JARAK_MAKS + 1e-9) {
                    $dekat = true;
                    break;
                }
            }
            $n += $dekat ? 0 : 1;
        }

        return $n;
    }

    /** Ringkasan untuk respons: jumlah inti lift, jumlah tangga (tiap inti punya tangga), dan slot unit per lantai yang dipakai. @param list<array{fungsi: string, unit: list<int>}> $inti */
    public static function ringkas(array $inti): array
    {
        return [
            'lift' => count(array_filter($inti, fn ($g) => $g['fungsi'] === 'lift')),
            'tangga' => count($inti),
            'slot' => array_sum(array_map(fn ($g) => count($g['unit']), $inti)),
        ];
    }

    /**
     * Benih + tetangga terdekat di deret yang sama sampai $slot unit. Tetangga dibatasi sejauh (slot - 1) lebar unit dan lebih dekat
     * daripada unit seberang, jadi inti tidak menyeberang koridor atau melompat ke deret di belakangnya.
     *
     * @param  array<int, true>  $terpakai
     * @return list<int>
     */
    private static function kelompok(int $benih, int $slot, array $daftar, array $pusat, array &$terpakai, float $lebarUnit, float $jarakSeberang): array
    {
        $grup = [$benih];
        $terpakai[$benih] = true;
        // Radius pencarian tetangga: cukup untuk (slot - 1) unit di kiri-kanan benih, tetapi selalu di bawah jarak ke unit seberang
        // koridor. Toleransi 0,3 m menyerap galat pembulatan geometri.
        $batas = min(($slot - 1) * $lebarUnit + 0.3, $jarakSeberang - 0.3);
        $calon = [];
        foreach ($daftar as $i) {
            if (isset($terpakai[$i])) {
                continue;
            }
            $d = hypot($pusat[$i][0] - $pusat[$benih][0], $pusat[$i][1] - $pusat[$benih][1]);
            if ($d <= $batas) {
                $calon[$i] = $d;
            }
        }
        asort($calon);
        foreach (array_keys($calon) as $i) {
            if (count($grup) >= $slot) {
                break;
            }
            $grup[] = $i;
            $terpakai[$i] = true;
        }
        sort($grup);

        return $grup;
    }

    /**
     * Unit-unit yang berjarak paling jauh $r dari tiap unit (termasuk dirinya), dicari lewat sel kisi selebar $r.
     * Indeks spasial sederhana (spatial hashing): tiap unit hanya dibandingkan dengan unit di 3 x 3 sel sekitarnya,
     * bukan dengan semua unit, jadi tetap cepat untuk gedung ratusan unit.
     *
     * @param  list<int>  $daftar
     * @return array<int, list<int>>
     */
    private static function tetangga(array $daftar, array $pusat, float $r): array
    {
        $sel = [];
        foreach ($daftar as $i) {
            $sel[(int) floor($pusat[$i][0] / $r)][(int) floor($pusat[$i][1] / $r)][] = $i;
        }
        $hasil = [];
        foreach ($daftar as $i) {
            $cx = (int) floor($pusat[$i][0] / $r);
            $cy = (int) floor($pusat[$i][1] / $r);
            $hasil[$i] = [];
            for ($dx = -1; $dx <= 1; $dx++) {
                for ($dy = -1; $dy <= 1; $dy++) {
                    foreach ($sel[$cx + $dx][$cy + $dy] ?? [] as $j) {
                        if (hypot($pusat[$i][0] - $pusat[$j][0], $pusat[$i][1] - $pusat[$j][1]) <= $r + 1e-9) {
                            $hasil[$i][] = $j;
                        }
                    }
                }
            }
        }

        return $hasil;
    }

    /** Indeks unit di $daftar yang pusatnya paling dekat ke $titik (seri: yang pertama). @param list<int> $daftar */
    private static function terdekat(array $daftar, array $pusat, array $titik): int
    {
        $pilih = $daftar[0];
        $min = INF;
        foreach ($daftar as $i) {
            $d = hypot($pusat[$i][0] - $titik[0], $pusat[$i][1] - $titik[1]);
            if ($d < $min - 1e-9) {
                $min = $d;
                $pilih = $i;
            }
        }

        return $pilih;
    }

    /** Titik rata-rata (centroid sederhana) dari sekumpulan titik. @param list<array{0: float, 1: float}> $titik */
    private static function rata(array $titik): array
    {
        $n = max(1, count($titik));

        return [array_sum(array_column($titik, 0)) / $n, array_sum(array_column($titik, 1)) / $n];
    }
}
