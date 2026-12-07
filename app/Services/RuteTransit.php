<?php

namespace App\Services;

/**
 * Rakit rute transportasi umum dari respons /fares Commute Data API (api.commute.shiorilabs.id, ODbL-1.0).
 * Logika murni: tanpa HTTP dan tanpa basis data, agar bisa dites (CLAUDE.md).
 *
 * Waktu tempuh adalah estimasi (API tidak memberi durasi): jarak tiap ruas / kecepatan rata-rata moda,
 * ditambah waktu tunggu dan jalan kaki transfer. Tanpa lalu lintas real-time (SRS BR 14).
 *
 * [FR-11] Peran dalam sistem: bagian "Transportasi umum" Commute Simulator.
 * [ALUR] Pages/Peta.tsx (pin A/B) -> api.ts GET /api/commute -> CommuteController::transit -> RuteTransit::rakit
 *        (di sini) -> hasil dibentuk CommuteController::bentukRuteTransit -> JSON `publik`
 *        -> kartu di SimulatorRute.tsx dan garis di PetaMapLibre/PetaExplorer (indeks `langkah[].garis` -> warna lin).
 * Catatan: kecepatan jalan kaki transfer di sini 70 m/menit, sedangkan jalan kaki first/last mile di
 * CommuteController 80 m/menit (KECEPATAN_KAKI); keduanya asumsi terpisah.
 * [DATA] Sumber tarif & urutan stasiun: Commute Data API (ODbL-1.0); koordinat stasiun dari tabel fitur_peta.
 * Dites di tests/Unit/RuteTransitTest.php.
 *
 * Isi: rakit() (inti), warnaLin(), jenisJalur(), label(), ikutiRel() dan panjang() (bantuan geometri).
 */
class RuteTransit
{
    // [DATA] [RUMUS] Kode operator dari Commute Data API: KCI = KRL Commuter Line, MRTJ = MRT Jakarta,
    // LRTJ = LRT Jakarta, LRTJBDB = LRT Jabodebek, APCGK = Kalayang Bandara Soetta, TJ = TransJakarta.
    /** Meter per menit, rata-rata termasuk berhenti di stasiun. */
    public const KECEPATAN = ['KCI' => 650, 'MRTJ' => 600, 'LRTJ' => 450, 'LRTJBDB' => 700, 'APCGK' => 500, 'TJ' => 300];

    public const TUNGGU_PERTAMA = 5;   // menit, ruas naik pertama
    public const TUNGGU_TRANSFER = 4;  // menit, tiap ruas naik berikutnya
    public const KAKI = 70;            // meter per menit saat transfer di stasiun

    /** Jenis garis rel di layer mobilitas untuk tiap operator. TransJakarta memakai jalur koridor GTFS ("tj:KODE"). */
    public const JENIS_REL = ['KCI' => 'krl', 'MRTJ' => 'mrt', 'LRTJ' => 'lrt', 'LRTJBDB' => 'lrt'];

    private const LABEL = ['KCI' => 'KRL', 'MRTJ' => 'MRT', 'LRTJ' => 'LRT Jakarta', 'LRTJBDB' => 'LRT Jabodebek', 'APCGK' => 'Kalayang', 'TJ' => 'TransJakarta'];

    /**
     * Rakit satu rute transportasi umum (garis peta, daftar langkah, menit, meter, biaya) dari respons tarif.
     * Respons /fares berisi `legs`: tiap leg adalah ruas NAIK (satu moda/lin) atau TRANSFER (jalan kaki pindah).
     * Dipanggil oleh CommuteController::transit untuk tiap pasangan stasiun naik-turun kandidat.
     *
     * @param  array  $tarif  isi `data` dari GET /fares/{dari}/{ke}
     * @param  array<string, array{0: float, 1: float}>  $koordinat  id stasiun -> [lng, lat]
     * @param  array<string, string>  $namaLin  kunci lin "OPERATOR:KODE" -> nama lin
     * @param  callable(string, array, array): ?array  $jalurRel  (jenis, [lng,lat], [lng,lat]) -> koordinat sepanjang rel atau null
     * @param  ?callable(string): ?string  $warnaTj  kode koridor TransJakarta -> warna heks sungguhan dari data, atau null bila tidak ada
     * @return array{garis: list<list<array{0: float, 1: float}>>, transfer: list<list<array{0: float, 1: float}>>, stasiun: list<array>, menit: int, meter: float, biaya: ?int, rincian: list<string>, langkah: list<array>}|null
     */
    public function rakit(array $tarif, array $koordinat, array $namaLin, callable $jalurRel, ?callable $warnaTj = null): ?array
    {
        $legs = $tarif['legs'] ?? [];
        if (! $legs) {
            return null;
        }

        $garis = [];
        $transfer = [];
        $stasiun = [];
        $rincian = [];
        $langkah = [];
        $menit = 0;
        $meter = 0.0;
        $naik = 0;

        foreach ($legs as $leg) {
            $dari = $leg['from']['id'] ?? null;
            $ke = $leg['to']['id'] ?? null;
            $jarak = (float) ($leg['distanceM'] ?? 0);
            $meter += $jarak;

            // Ruas TRANSFER: jalan kaki pindah antarstasiun/halte (mis. Manggarai, Dukuh Atas).
            if (($leg['type'] ?? '') === 'TRANSFER') {
                // [RUMUS] Menit pindah = jarak / 70 m per menit, minimal 1 menit.
                $m = (int) max(1, round($jarak / self::KAKI));
                $menit += $m;
                $rincian[] = 'Pindah '.round($jarak).' m';
                $langkah[] = ['tipe' => 'pindah', 'di' => $leg['from']['name'] ?? '', 'ke' => $leg['to']['name'] ?? '', 'menit' => $m, 'meter' => (int) round($jarak)];
                if (isset($koordinat[$dari], $koordinat[$ke])) {
                    $transfer[] = [$koordinat[$dari], $koordinat[$ke]];
                }

                continue;
            }

            // Ruas NAIK kendaraan umum.
            $op = $leg['operator'] ?? '';
            // [RUMUS] Menit naik = jarak / kecepatan rata-rata moda (cadangan 400 m/menit bila operator tak dikenal)
            //         + waktu tunggu: 5 menit untuk naik pertama, 4 menit untuk tiap naik berikutnya (transfer).
            $m = (int) round($jarak / (self::KECEPATAN[$op] ?? 400)) + ($naik === 0 ? self::TUNGGU_PERTAMA : self::TUNGGU_TRANSFER);
            $menit += $m;
            $naik++;
            $rincian[] = trim($this->label($op, $leg['line'] ?? '', $namaLin)).' '.$m.' mnt';
            $jenis = $this->jenisJalur($op, $leg['line'] ?? '');
            $langkah[] = [
                'tipe' => 'naik',
                'moda' => trim($this->label($op, $leg['line'] ?? '', $namaLin)),
                'jenis' => $jenis === null ? 'lain' : explode(':', $jenis)[0],
                // Koridor TransJakarta: warna sungguhan dari data bila tersedia (sama seperti layer Mobilitas),
                // selain itu kunci generik "tj" (navy) seperti sebelumnya.
                'lin' => $op === 'TJ' && $warnaTj && ($w = $warnaTj(explode(':', $leg['line'] ?? '')[1] ?? ''))
                    ? $w
                    : $this->warnaLin($op, $leg['line'] ?? '', $namaLin),
                'dari' => $leg['from']['name'] ?? '',
                'ke' => $leg['to']['name'] ?? '',
                'henti' => max(1, count($leg['stops'] ?? []) - 1),
                'menit' => $m,
                'meter' => (int) round($jarak),
            ];

            // Titik henti yang dilewati ruas ini (koordinat dari fitur_peta); henti yang tak dikenal dibuang.
            $henti = array_values(array_filter(array_map(fn ($s) => $koordinat[$s['id']] ?? null, $leg['stops'] ?? [])));
            // [CADANGAN] Daftar henti kosong/kurang: cukup pakai stasiun awal dan akhir ruas.
            if (count($henti) < 2 && isset($koordinat[$dari], $koordinat[$ke])) {
                $henti = [$koordinat[$dari], $koordinat[$ke]];
            }
            if (count($henti) >= 2) {
                $garis[] = $this->ikutiRel($jenis, $henti, $jalurRel);
            }
            // Langkah ini menunjuk indeks garisnya di $garis; peta (mis. PetaExplorer) memakainya untuk mewarnai ruas sesuai lin.
            $langkah[count($langkah) - 1]['garis'] = count($henti) >= 2 ? count($garis) - 1 : null;

            // Kumpulkan stasiun naik/turun (tanpa duplikat) untuk penanda di peta.
            foreach ([$leg['from'] ?? null, $leg['to'] ?? null] as $s) {
                if ($s && isset($koordinat[$s['id']]) && ! in_array($s['id'], array_column($stasiun, 'id'), true)) {
                    $stasiun[] = ['id' => $s['id'], 'nama' => $s['name'], 'lng' => $koordinat[$s['id']][0], 'lat' => $koordinat[$s['id']][1]];
                }
            }
        }

        if (! $garis) {
            return null;
        }

        // [RUMUS] Biaya = tarif resmi total dari API; bila tidak ada, jumlah tarif per segmen yang diketahui;
        //          bila tidak ada sama sekali, null (CommuteController::bentukRuteTransit lalu menganggapnya 0).
        $biaya = $tarif['totalFare'] ?? null;
        if ($biaya === null) {
            $bagian = array_filter(array_column($tarif['segments'] ?? [], 'fare'), fn ($f) => $f !== null);
            $biaya = $bagian ? array_sum($bagian) : null;
        }

        return [
            'garis' => $garis,
            'transfer' => $transfer,
            'stasiun' => $stasiun,
            'menit' => $menit,
            'meter' => $meter,
            'biaya' => $biaya === null ? null : (int) $biaya,
            'rincian' => $rincian,
            'langkah' => $langkah,
        ];
    }

    /** Kunci warna lin untuk peta dan daftar langkah: "bogor", "rangkas", "cikarang", "lain" (KRL), "mrt", "lrt", "tj". */
    public function warnaLin(string $operator, string $lin, array $namaLin): string
    {
        // KRL: warna ditebak dari kata kunci di nama lin (mis. "Lin Bogor" -> bogor), urutan pertama yang cocok menang.
        if ($operator === 'KCI') {
            $nama = strtolower($namaLin[$lin] ?? $lin);
            foreach (['rangkas' => 'rangkas', 'bogor' => 'bogor', 'nambo' => 'bogor', 'cikarang' => 'cikarang', 'bekasi' => 'cikarang',
                'tangerang' => 'tangerang', 'priok' => 'priok', 'soekarno' => 'bandara', 'bandara' => 'bandara'] as $kunci => $warna) {
                if (str_contains($nama, $kunci)) {
                    return $warna;
                }
            }

            return 'lain';
        }

        return match ($operator) {
            'MRTJ' => 'mrt',
            'LRTJ' => 'lrt',
            'LRTJBDB' => str_contains(strtolower($namaLin[$lin] ?? $lin), 'cibubur') ? 'lrt-cibubur' : 'lrt-bekasi',
            'APCGK' => 'kalayang',
            'TJ' => 'tj',
            default => 'lain',
        };
    }

    /**
     * Jaringan yang diikuti ruas ini: rel (krl/mrt/lrt) atau koridor TransJakarta "tj:13B"; null = garis lurus.
     * Dipakai sebagai $jenis untuk callback $jalurRel (CommuteController::grafRel).
     * Kode lin berbentuk "OPERATOR:KODE" (mis. "TJ:13B"), jadi bagian setelah ':' yang diambil.
     */
    public function jenisJalur(string $operator, string $lin): ?string
    {
        if ($operator === 'TJ') {
            $kode = explode(':', $lin)[1] ?? '';

            return $kode !== '' ? "tj:{$kode}" : null;
        }

        return self::JENIS_REL[$operator] ?? null;
    }

    /** "KRL Bogor", "MRT", "TransJakarta 9". */
    public function label(string $operator, string $lin, array $namaLin): string
    {
        $dasar = self::LABEL[$operator] ?? $operator;
        $kode = explode(':', $lin)[1] ?? '';
        if ($operator === 'TJ') {
            return "{$dasar} {$kode}";
        }
        if ($operator === 'KCI') {
            return $dasar.' '.preg_replace('/^Lin /', '', $namaLin[$lin] ?? $kode);
        }

        return $dasar;
    }

    /**
     * Sambung titik henti mengikuti rel bila tersedia; bila tidak, garis lurus antarhenti.
     * $jalurRel adalah callback dari CommuteController yang menjalankan Dijkstra RailGraph pada graf rel/koridor.
     * [CADANGAN] Tanpa jenis jalur, rel tak ditemukan, atau rel janggal panjang: garis lurus antarhenti.
     */
    private function ikutiRel(?string $jenis, array $henti, callable $jalurRel): array
    {
        $hasil = [$henti[0]];
        for ($i = 0; $i < count($henti) - 1; $i++) {
            $potong = $jenis ? $jalurRel($jenis, $henti[$i], $henti[$i + 1]) : null;
            // Jaga-jaga: potongan rel yang jauh lebih panjang dari jarak antarhenti (data rel terputus) diganti garis lurus.
            if ($potong && count($potong) >= 2 && self::panjang($potong) > 3 * RailGraph::meter($henti[$i], $henti[$i + 1]) + 2000) {
                $potong = null;
            }
            if ($potong && count($potong) >= 2) {
                // Titik pertama potongan = titik terakhir yang sudah ada, jadi dilewati agar tidak dobel.
                array_push($hasil, ...array_slice($potong, 1));
            } else {
                $hasil[] = $henti[$i + 1];
            }
        }
        $hasil[0] = $henti[0];

        return $hasil;
    }

    /** [RUMUS] Panjang polyline dalam meter: jumlah jarak haversine antartitik berurutan. */
    private static function panjang(array $garis): float
    {
        $m = 0.0;
        for ($i = 0; $i < count($garis) - 1; $i++) {
            $m += RailGraph::meter($garis[$i], $garis[$i + 1]);
        }

        return $m;
    }
}
