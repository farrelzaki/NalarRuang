<?php

namespace App\Services;

use SplPriorityQueue;

/**
 * Graf jalur rel dari kumpulan LineString (koordinat [lng, lat]) dan jalur terpendek Dijkstra.
 * Logika murni: tanpa HTTP dan tanpa basis data, agar bisa dites (CLAUDE.md).
 *
 * [FR-11] Peran dalam sistem: membuat garis rute KRL/MRT/LRT/TransJakarta di Commute Simulator mengikuti
 * rel/koridor sungguhan, bukan garis lurus antarstasiun.
 * [ALUR] CommuteController::grafRel mengambil LineString rel dari PostGIS (tabel fitur_peta) -> new RailGraph
 *        -> RuteTransit::ikutiRel memanggil jalur() untuk tiap pasangan henti berurutan.
 * Fungsi statis meter() (haversine) juga dipakai CommuteController dan RuteTransit untuk jarak garis lurus.
 * Dites di tests/Unit/RailGraphTest.php.
 *
 * Isi: __construct (bangun graf), sambungCelah, jalur (Dijkstra), calonSimpul, terdekat, kunci, meter.
 */
class RailGraph
{
    /**
     * Simpul graf: kunci "lng,lat" (dibulatkan) -> koordinat asli [lng, lat].
     *
     * @var array<string, array{0: float, 1: float}>
     */
    private array $simpul = [];

    /**
     * Daftar ketetanggaan (adjacency list): simpul -> [simpul tetangga -> bobot jarak meter].
     *
     * @var array<string, array<string, float>>
     */
    private array $tetangga = [];

    /**
     * Bangun graf tak berarah: tiap pasangan titik berurutan pada LineString jadi satu sisi berbobot jarak meter.
     * Titik yang sama (setelah dibulatkan oleh kunci()) dari garis berbeda otomatis jadi satu simpul, sehingga
     * garis-garis yang bersambung di persimpangan/stasiun saling terhubung.
     *
     * @param list<list<array{0: float, 1: float}>> $garis
     */
    public function __construct(array $garis)
    {
        foreach ($garis as $koordinat) {
            for ($i = 0; $i < count($koordinat) - 1; $i++) {
                $a = $this->kunci($koordinat[$i]);
                $b = $this->kunci($koordinat[$i + 1]);
                // Dua titik berurutan yang jatuh di simpul sama (terlalu rapat) tidak dijadikan sisi.
                if ($a === $b) {
                    continue;
                }
                $this->simpul[$a] = $koordinat[$i];
                $this->simpul[$b] = $koordinat[$i + 1];
                // [RUMUS] Bobot sisi = jarak haversine (meter); dicatat dua arah dan diambil yang terpendek bila dobel.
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
        // Grid spasial sederhana (sel 0,001 derajat) agar tidak membandingkan semua pasangan simpul (O(n^2)):
        // cukup memeriksa simpul di sel sendiri dan 8 sel tetangganya.
        $sel = [];
        $kunciSel = fn (array $p) => (int) floor($p[0] * 1000).':'.(int) floor($p[1] * 1000); // +-110 m
        foreach ($this->simpul as $k => $p) {
            $sel[$kunciSel($p)][] = $k;
        }
        foreach ($this->simpul as $k => $p) {
            // Hanya simpul ujung (tepat satu tetangga) yang mungkin "menggantung" karena celah digitasi.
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

    /** Banyaknya simpul graf (bantuan diagnosis; saat ini tidak dipanggil di app/ maupun tests/). */
    public function jumlahSimpul(): int
    {
        return count($this->simpul);
    }

    /**
     * Jalur terpendek dari titik terdekat ke $dari sampai titik terdekat ke $ke.
     *
     * [RUMUS] Algoritma Dijkstra multi-sumber/multi-tujuan dengan antrean prioritas (SplPriorityQueue).
     * SplPriorityQueue mengeluarkan prioritas TERBESAR dulu, jadi jarak dimasukkan sebagai nilai negatif
     * agar simpul dengan jarak terkecil yang diambil lebih dulu.
     *
     * @param  array  $dari  titik awal [lng, lat] (mis. stasiun naik)
     * @param  array  $ke  titik akhir [lng, lat] (mis. stasiun berikutnya)
     * @return array{koordinat: list<array{0: float, 1: float}>, meter: float}|null
     */
    public function jalur(array $dari, array $ke): ?array
    {
        // Stasiun di jalur ganda bisa menempel ke rel arah berlawanan; dengan beberapa calon simpul per ujung
        // (dalam SNAP_MAKS meter), Dijkstra tidak lagi memutar belasan km ke wesel terdekat.
        $awal = $this->calonSimpul($dari);
        $akhir = $this->calonSimpul($ke);
        // Graf kosong, atau kedua titik menempel ke simpul yang sama persis: tidak ada jalur yang berarti.
        if (! $awal || ! $akhir || array_keys($awal) === array_keys($akhir)) {
            return null;
        }

        // $jarak: jarak terbaik sejauh ini dari sumber; $asal: simpul sebelumnya (untuk merunut balik jalur).
        // Semua calon awal jadi sumber sekaligus, dengan jarak awal = jarak tambahannya dari simpul terdekat.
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
            // Antrean bisa berisi entri lama simpul yang sama (tanpa decrease-key); yang sudah final dilewati.
            if (isset($selesai[$u])) {
                continue;
            }
            $selesai[$u] = true;
            if ($jarak[$u] > $batas) {
                break;
            }
            // Calon akhir tercapai: setelah ini cukup jelajahi simpul yang masih mungkin memberi total lebih pendek.
            if (isset($akhir[$u])) {
                $batas = min($batas, $jarak[$u] + $akhir[$u] + self::SNAP_MAKS);
                if (--$sisa === 0) {
                    break;
                }
            }
            // Relaksasi sisi: perbarui tetangga bila lewat $u lebih pendek.
            foreach ($this->tetangga[$u] ?? [] as $v => $w) {
                $baru = $jarak[$u] + $w;
                if ($baru < ($jarak[$v] ?? INF)) {
                    $jarak[$v] = $baru;
                    $asal[$v] = $u;
                    $antrian->insert($v, -$baru);
                }
            }
        }

        // Pilih calon akhir dengan total (jarak graf + jarak tambahannya) terkecil.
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

        // Runut balik lewat $asal dari tujuan sampai salah satu simpul awal, lalu dibalik urutannya.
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
            // Saring kasar dulu dengan kotak +-0,001 derajat (+-110 m) sebelum hitung haversine.
            if ($k !== $dekat && abs($p[0] - $p0[0]) < 0.001 && abs($p[1] - $p0[1]) < 0.001) {
                $d = self::meter($p0, $p);
                if ($d <= self::SNAP_MAKS) {
                    $hasil[$k] = $d;
                }
            }
        }
        asort($hasil);

        // Maksimal 6 calon terdekat, kunci dipertahankan (preserve_keys = true).
        return array_slice($hasil, 0, 6, true);
    }

    /**
     * Simpul graf terdekat ke satu titik (pencarian linear ke semua simpul).
     * Cukup memakai kuadrat selisih derajat (tanpa haversine) karena hanya untuk membandingkan, bukan mengukur meter.
     */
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

    /** Kunci simpul: koordinat dibulatkan 5 desimal (+-1 m) agar titik yang praktis sama dianggap satu simpul. */
    private function kunci(array $p): string
    {
        return round($p[0], 5).','.round($p[1], 5);
    }

    /**
     * Jarak haversine dalam meter antara dua titik [lng, lat].
     * [RUMUS] d = 2R * asin(sqrt(sin^2(dlat/2) + cos(lat1) cos(lat2) sin^2(dlng/2))), R = 6.371 km (jari-jari Bumi).
     * min(1, ...) menjaga argumen asin tidak melebihi 1 akibat galat pembulatan.
     */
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
