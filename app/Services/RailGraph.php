<?php

namespace App\Services;

use SplPriorityQueue;

/**
 * Graf jalur rel dari kumpulan LineString (koordinat [lng, lat]) dan jalur terpendek Dijkstra.
 * Logika murni: tanpa HTTP dan tanpa basis data, agar bisa dites (CLAUDE.md).
 */
class RailGraph
{
    /** @var array<string, array{0: float, 1: float}> */
    private array $simpul = [];

    /** @var array<string, array<string, float>> */
    private array $tetangga = [];

    /** @param list<list<array{0: float, 1: float}>> $garis */
    public function __construct(array $garis)
    {
        foreach ($garis as $koordinat) {
            for ($i = 0; $i < count($koordinat) - 1; $i++) {
                $a = $this->kunci($koordinat[$i]);
                $b = $this->kunci($koordinat[$i + 1]);
                if ($a === $b) {
                    continue;
                }
                $this->simpul[$a] = $koordinat[$i];
                $this->simpul[$b] = $koordinat[$i + 1];
                $d = self::meter($koordinat[$i], $koordinat[$i + 1]);
                $this->tetangga[$a][$b] = min($d, $this->tetangga[$a][$b] ?? INF);
                $this->tetangga[$b][$a] = min($d, $this->tetangga[$b][$a] ?? INF);
            }
        }
        $this->sambungCelah();
    }

    /** Ujung lintasan yang terputus dari simpul terdekat (celah digitasi OSM) disambung bila jaraknya <= ini. */
    private const CELAH_MAKS = 40.0;

    /**
     * Ujung garis yang berhenti beberapa meter sebelum lintasan lain (umum di data OSM, mis. sambungan wesel atau
     * jalur ganda) membuat graf terputus, sehingga Dijkstra memutar jauh lewat percabangan lain. Tiap simpul ujung
     * (derajat 1) disambung ke simpul terdekat dalam CELAH_MAKS meter yang belum bertetangga dengannya.
     */
    private function sambungCelah(): void
    {
        $sel = [];
        $kunciSel = fn (array $p) => (int) floor($p[0] * 1000).':'.(int) floor($p[1] * 1000); // +-110 m
        foreach ($this->simpul as $k => $p) {
            $sel[$kunciSel($p)][] = $k;
        }
        foreach ($this->simpul as $k => $p) {
            if (count($this->tetangga[$k] ?? []) !== 1) {
                continue;
            }
            $gx = (int) floor($p[0] * 1000);
            $gy = (int) floor($p[1] * 1000);
            $terbaik = null;
            $min = self::CELAH_MAKS;
            for ($dx = -1; $dx <= 1; $dx++) {
                for ($dy = -1; $dy <= 1; $dy++) {
                    foreach ($sel[($gx + $dx).':'.($gy + $dy)] ?? [] as $lain) {
                        if ($lain === $k || isset($this->tetangga[$k][$lain])) {
                            continue;
                        }
                        $d = self::meter($p, $this->simpul[$lain]);
                        if ($d < $min) {
                            $min = $d;
                            $terbaik = $lain;
                        }
                    }
                }
            }
            if ($terbaik !== null) {
                $this->tetangga[$k][$terbaik] = $min;
                $this->tetangga[$terbaik][$k] = $min;
            }
        }
    }

    public function jumlahSimpul(): int
    {
        return count($this->simpul);
    }

    /**
     * Jalur terpendek dari titik terdekat ke $dari sampai titik terdekat ke $ke.
     *
     * @return array{koordinat: list<array{0: float, 1: float}>, meter: float}|null
     */
    public function jalur(array $dari, array $ke): ?array
    {
        // Stasiun di jalur ganda bisa menempel ke rel arah berlawanan; dengan beberapa calon simpul per ujung
        // (dalam SNAP_MAKS meter), Dijkstra tidak lagi memutar belasan km ke wesel terdekat.
        $awal = $this->calonSimpul($dari);
        $akhir = $this->calonSimpul($ke);
        if (! $awal || ! $akhir || array_keys($awal) === array_keys($akhir)) {
            return null;
        }

        $jarak = [];
        $asal = [];
        $antrian = new SplPriorityQueue();
        foreach ($awal as $k => $d) {
            $jarak[$k] = $d;
            $antrian->insert($k, -$d);
        }
        $selesai = [];
        $sisa = count($akhir);
        $batas = INF; // berhenti setelah semua calon akhir pasti

        while (! $antrian->isEmpty()) {
            $u = $antrian->extract();
            if (isset($selesai[$u])) {
                continue;
            }
            $selesai[$u] = true;
            if ($jarak[$u] > $batas) {
                break;
            }
            if (isset($akhir[$u])) {
                $batas = min($batas, $jarak[$u] + $akhir[$u] + self::SNAP_MAKS);
                if (--$sisa === 0) {
                    break;
                }
            }
            foreach ($this->tetangga[$u] ?? [] as $v => $w) {
                $baru = $jarak[$u] + $w;
                if ($baru < ($jarak[$v] ?? INF)) {
                    $jarak[$v] = $baru;
                    $asal[$v] = $u;
                    $antrian->insert($v, -$baru);
                }
            }
        }

        $tujuan = null;
        $terbaik = INF;
        foreach ($akhir as $k => $d) {
            if (isset($jarak[$k]) && $jarak[$k] + $d < $terbaik) {
                $terbaik = $jarak[$k] + $d;
                $tujuan = $k;
            }
        }
        if ($tujuan === null || isset($awal[$tujuan])) {
            return null;
        }

        $urut = [$tujuan];
        while (! isset($awal[end($urut)])) {
            $urut[] = $asal[end($urut)];
        }

        return [
            'koordinat' => array_map(fn ($k) => $this->simpul[$k], array_reverse($urut)),
            'meter' => $jarak[$tujuan] - $awal[end($urut)],
        ];
    }

    /** Calon simpul untuk satu titik: yang terdekat ditambah simpul lain dalam SNAP_MAKS meter dari yang terdekat. */
    private const SNAP_MAKS = 60.0;

    /** @return array<string, float> kunci simpul => jarak tambahan (meter) dari simpul terdekat */
    private function calonSimpul(array $titik): array
    {
        $dekat = $this->terdekat($titik);
        if ($dekat === null) {
            return [];
        }
        $p0 = $this->simpul[$dekat];
        $hasil = [$dekat => 0.0];
        foreach ($this->simpul as $k => $p) {
            if ($k !== $dekat && abs($p[0] - $p0[0]) < 0.001 && abs($p[1] - $p0[1]) < 0.001) {
                $d = self::meter($p0, $p);
                if ($d <= self::SNAP_MAKS) {
                    $hasil[$k] = $d;
                }
            }
        }
        asort($hasil);

        return array_slice($hasil, 0, 6, true);
    }

    private function terdekat(array $titik): ?string
    {
        $terbaik = null;
        $min = INF;
        foreach ($this->simpul as $k => $p) {
            $d = ($p[0] - $titik[0]) ** 2 + ($p[1] - $titik[1]) ** 2;
            if ($d < $min) {
                $min = $d;
                $terbaik = $k;
            }
        }

        return $terbaik;
    }

    private function kunci(array $p): string
    {
        return round($p[0], 5).','.round($p[1], 5);
    }

    /** Jarak haversine dalam meter antara dua titik [lng, lat]. */
    public static function meter(array $a, array $b): float
    {
        $r = 6371000;
        $la1 = deg2rad($a[1]);
        $la2 = deg2rad($b[1]);
        $dla = $la2 - $la1;
        $dlo = deg2rad($b[0] - $a[0]);
        $h = sin($dla / 2) ** 2 + cos($la1) * cos($la2) * sin($dlo / 2) ** 2;

        return 2 * $r * asin(min(1, sqrt($h)));
    }
}
