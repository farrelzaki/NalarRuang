<?php

namespace App\Services;

/**
 * [FR-23] Estimasi kapasitas lahan untuk Uji Lahan (FR-23, terinspirasi TestFit). Logika murni: tanpa HTTP, tanpa basis data.
 *
 * PERAN DALAM SISTEM
 * - Dipakai oleh App\Http\Controllers\Api\LahanController ([API] POST /api/lahan), di-inject lewat konstruktor
 *   (`$this->kapasitas`) dan juga dipanggil statis (`KapasitasLahan::...`). Dites di tests/Unit/KapasitasLahanTest.php.
 * - Pembagian kerja: geometri (sempadan, grid kavling, petak unit, slot parkir) dihitung LahanController di PostGIS;
 *   kelas ini hanya menerima ANGKA hasilnya (luas, jumlah petak) lalu menerapkan aturan KDB/KLB/KDH, lantai, dan parkir.
 *
 * [ALUR] Pengguna menggambar lahan di peta -> klien POST /api/lahan -> LahanController membaca zona RDTR (PostGIS) ->
 *   asumsi() menjepit masukan -> intensitas() membaca KDB/KLB -> geometri tata letak di PostGIS -> rumah()/gedung()/bangunan()
 *   menghitung jumlah unit -> ringkasan() menandai pelanggaran -> JSON kembali ke panel Uji Lahan.
 *
 * DAFTAR ISI (cari dengan Ctrl+F):
 * - [BAGIAN] Konstanta asumsi & batas        : TIPE, BAWAAN, RENTANG, POLA, JENIS_ZONA, SLOT_*, ASUMSI_INTENSITAS, LANTAI_MAKS
 * - [BAGIAN] Masukan & intensitas RDTR       : asumsi(), intensitas(), tingkat()
 * - [BAGIAN] Hitungan kapasitas per tipe     : rumah(), bangunan(), gedung(), rumahPribadi(), perkiraanKamar()
 * - [BAGIAN] Unit, koridor & komposisi       : porsiTipe(), luasRataUnit(), lebarUnit(), tebalGedung(), sebarTipe(), porsiLingkar()
 * - [BAGIAN] Parkir                          : jenisParkir(), butuhParkir(), ukuranSlot(), slotMiring(), lantaiParkir(), sisiTower()
 * - [BAGIAN] Ringkasan kepatuhan             : ringkasan()
 * - [BAGIAN] Akses (gerbang & pintu)         : aksesBerlaku(), lebarAkses(), lebarGerbang(), panjangGerbang(), lebarPintu(), panjangPintu()
 * - [BAGIAN] Target jumlah (kebalikan)       : langkahTarget(), lebarKavlingBerikut(), skalaKomposisi()
 *
 * Tiga tipe bangunan:
 * - rumah     : jumlah rumah = jumlah kavling yang benar-benar muat di lahan (dihitung geometris di PostGIS);
 *               kelas ini menghitung intensitas per kavling dan angka turunannya.
 * - kos       : satu bangunan bertingkat rendah; KDB/KLB "Alternatif 1" RDTR (tapak).
 * - apartemen : bangunan vertikal; KDB/KLB "Alternatif 2" RDTR (intensitas tinggi).
 *
 * Intensitas (KDB/KLB) diambil dari zona RDTR DKI 2022 bila ada; di luar DKI atau bila zona tidak punya angka,
 * dipakai ASUMSI dan respons menandainya sebagai asumsi. Semua angka bawaan di satu tempat supaya mudah disetel.
 */
class KapasitasLahan
{
    // ===== [BAGIAN] Konstanta asumsi & batas =====

    /**
     * Tipe bangunan yang bisa diuji. 'pribadi' = rumah tinggal pribadi satu kavling (bukan pengembangan massal).
     * Dipakai LahanController untuk validasi `tipe` (in:rumah,kos,apartemen,pribadi).
     */
    public const TIPE = ['rumah', 'kos', 'apartemen', 'pribadi'];

    /**
     * [RUMUS] Asumsi bawaan per tipe; bisa diubah pengguna dalam rentang RENTANG.
     * Satuan: meter / m² / rasio (porsi 0–1). `lantai` null = pakai lantai maksimum yang diizinkan KLB.
     * Rumah tapak: kavling 6 x 15 m (90 m²) dengan jalan lingkungan 8 m.
     */
    public const BAWAAN = [
        'rumah' => ['lebar_kavling' => 6.0, 'panjang_kavling' => 15.0, 'lebar_jalan' => 8.0],
        'kos' => ['luas_kamar' => 12.0, 'sempadan' => 2.0, 'lantai' => null, 'rasio_motor' => 1.0, 'sudut_parkir' => 90.0, 'padding_parkir' => 0.0, 'maks_baris' => 0],
        'apartemen' => ['porsi_studio' => 0.3, 'porsi_2br' => 0.2, 'sempadan' => 5.0, 'lantai' => null, 'rasio_parkir' => 0.5, 'sudut_parkir' => 90.0, 'padding_parkir' => 0.0, 'maks_baris' => 0],
        // Rumah pribadi: luas bangunan (total lantai, m²) kosong = rekomendasi; lantai kosong = 2; carport untuk sejumlah mobil;
        // kolam renang (m², 0 = tanpa kolam); sempadan = garis sempadan bangunan dari tepi lahan.
        'pribadi' => ['luas_bangunan' => null, 'lantai' => null, 'mobil' => 2, 'kolam' => 0.0, 'sempadan' => 3.0],
    ];

    /** Rentang masukan asumsi [min, max]. Nilai di luar rentang dijepit (clamp) oleh asumsi(), bukan ditolak. */
    public const RENTANG = [
        'lebar_kavling' => [4, 20],
        'panjang_kavling' => [8, 30],
        'lebar_jalan' => [4, 15],
        'luas_kamar' => [6, 30],
        'porsi_studio' => [0, 1],
        'porsi_2br' => [0, 1],
        'sempadan' => [0, 15],
        'lantai' => [1, 60],
        'rasio_parkir' => [0, 2],
        'rasio_motor' => [0, 3],
        // Parkir: sudut slot terhadap lorong (derajat), jarak parkir dari tepi zona (m), dan Max Run = jumlah slot paling banyak dalam satu
        // deret sebelum disela ruang kosong (0 = tanpa batas; 1 dianggap 2).
        'sudut_parkir' => [30, 90],
        'padding_parkir' => [0, 3],
        'maks_baris' => [0, 40],
        'luas_bangunan' => [20, 5000],
        'mobil' => [0, 4],
        'kolam' => [0, 300],
    ];

    /**
     * Pola tata letak per tipe (mirip "preset" TestFit). Pola pertama adalah bawaan.
     * - rumah  grid: jalan lingkar + grid kavling + taman/fasum di satu ujung; cluster: kavling sampai tepi, taman di tengah.
     * - kos    keliling: gedung mengikuti tepi + ruang tengah; koridor: satu blok memanjang di belakang, parkir motor di depan;
     *          grid: blok gedung berisi deret kamar berjajar dengan koridor di antaranya (seperti grid kavling rumah tapak).
     * - apartemen keliling: gedung keliling + taman + parkir permukaan; wrap: gedung keliling membungkus gedung parkir
     *   bertingkat; tower: satu menara ringkas + parkir permukaan.
     */
    public const POLA = [
        'rumah' => ['grid', 'cluster'],
        'kos' => ['keliling', 'koridor', 'grid'],
        'apartemen' => ['keliling', 'wrap', 'tower'],
        'pribadi' => ['depan', 'tengah'],
    ];

    /** Jenis zona yang bisa ditarik sendiri-sendiri di peta. */
    public const JENIS_ZONA = ['bangunan', 'parkir', 'taman', 'larangan', 'kolam'];

    /**
     * Prioritas bawaan saat zona bertumpuk (angka lebih besar menang). `larangan` = area larangan bangun: selalu menang, dan
     * zona lain menyesuaikan diri di sekelilingnya sehingga tidak ada gedung, parkir, atau taman di dalamnya.
     */
    public const PRIORITAS_BAWAAN = ['larangan' => 4, 'bangunan' => 3, 'parkir' => 2, 'kolam' => 2, 'taman' => 1];

    /** Slot parkir motor 0,8 x 2 m dengan lorong 2 m (kos). */
    public const SLOT_MOTOR = ['lebar' => 0.8, 'panjang' => 2.0, 'lorong' => 2.0];

    /** Kira-kira luas lahan per slot termasuk lorong (m²), untuk menakar zona parkir bawaan. */
    public const LUAS_PER_SLOT = ['mobil' => 25.0, 'motor' => 2.8];

    /** Tinggi satu lantai (m) untuk tinggi bangunan dan pratinjau 3D. */
    public const TINGGI_LANTAI = ['rumah' => 3.5, 'kos' => 3.2, 'apartemen' => 3.2, 'pribadi' => 3.5];

    /** Porsi lahan rumah tapak untuk taman/fasum pada pola bawaan. */
    public const PORSI_FASUM = 0.1;

    /**
     * Akses yang bisa ditaruh sendiri: `gerbang` = gerbang kendaraan (mobil/motor) di tepi lahan, `pintu` = pintu
     * masuk/keluar gedung di tepi zona bangunan (kos/apartemen saja; rumah tapak punya pintu sendiri-sendiri).
     */
    public const JENIS_AKSES = ['gerbang', 'pintu'];

    /** Paling banyak gerbang + pintu. */
    public const AKSES_MAKS = 6;

    /** Lebar pejalan dari pintu gedung ke gerbang (m). */
    public const LEBAR_JALUR = 1.5;

    /** Tapak menara paling luas (m²) pada pola tower. */
    public const TAPAK_TOWER_MAKS = 1600.0;

    /** Luas tiap tipe unit apartemen (m²) dan warna tampilannya mengikuti pola TestFit (hijau/biru/ungu). */
    public const LUAS_TIPE = ['studio' => 24.0, '1br' => 36.0, '2br' => 54.0];

    /**
     * Penampang gedung bergaya koridor tengah (double-loaded): kedalaman satu deret unit dan lebar koridor (m).
     * Kos memakai kamar 3 x 4 m; apartemen unit sedalam 8 m.
     */
    public const KEDALAMAN_UNIT = ['kos' => 4.0, 'apartemen' => 8.0];

    public const LEBAR_KORIDOR = ['kos' => 1.5, 'apartemen' => 2.0];

    /** Satu slot parkir mobil 2,5 x 5 m dengan lorong 6 m. */
    public const SLOT_PARKIR = ['lebar' => 2.5, 'panjang' => 5.0, 'lorong' => 6.0];

    /**
     * [RUMUS] [CADANGAN] Intensitas asumsi bila zona RDTR tidak tersedia (KDB dalam persen, KLB rasio).
     * KDB = Koefisien Dasar Bangunan (porsi lahan yang boleh ditutup tapak), KLB = Koefisien Lantai Bangunan
     * (total luas semua lantai dibagi luas lahan). Dipakai di luar DKI atau bila zona RDTR tidak punya angka.
     */
    public const ASUMSI_INTENSITAS = [
        'rumah' => ['kdb' => 60.0, 'klb' => 1.2],
        'kos' => ['kdb' => 60.0, 'klb' => 1.8],
        'apartemen' => ['kdb' => 40.0, 'klb' => 4.0],
        'pribadi' => ['kdb' => 60.0, 'klb' => 1.2],
    ];

    /** Batas lantai per tipe (kos dianggap bangunan rendah, apartemen bangunan tinggi). */
    public const LANTAI_MAKS = ['rumah' => 3, 'kos' => 4, 'apartemen' => 40, 'pribadi' => 3];

    /** Alternatif intensitas RDTR yang dipakai: 1 untuk bangunan tapak/rendah, 2 untuk bangunan vertikal. */
    public const ALTERNATIF = ['rumah' => 1, 'kos' => 1, 'apartemen' => 2, 'pribadi' => 1];

    // ===== [BAGIAN] Masukan & intensitas RDTR =====

    /**
     * Gabungkan asumsi pengguna dengan bawaan, dijepit ke RENTANG. Kunci yang tidak dikenal dibuang.
     * Dipanggil LahanController di awal permintaan POST /api/lahan. Nilai kosong/non-angka diabaikan (tetap bawaan);
     * `lantai`, `maks_baris`, `mobil` dibulatkan ke bilangan bulat.
     *
     * @param  string  $tipe  salah satu TIPE (sudah divalidasi controller)
     * @param  array<string, mixed>  $masukan
     * @return array<string, float|int|null>
     */
    public function asumsi(string $tipe, array $masukan): array
    {
        $hasil = self::BAWAAN[$tipe];
        foreach ($hasil as $kunci => $bawaan) {
            if (! array_key_exists($kunci, $masukan) || $masukan[$kunci] === null || $masukan[$kunci] === '') {
                continue;
            }
            if (! is_numeric($masukan[$kunci])) {
                continue;
            }
            [$min, $max] = self::RENTANG[$kunci];
            // Jepit: max(min, min(max, x)) supaya masukan ekstrem tidak membuat hitungan geometri meledak.
            $nilai = (float) max($min, min($max, (float) $masukan[$kunci]));
            $hasil[$kunci] = in_array($kunci, ['lantai', 'maks_baris', 'mobil'], true) ? (int) round($nilai) : $nilai;
        }

        // Porsi studio + 2 kamar paling banyak 100 %; sisanya 1 kamar.
        if (isset($hasil['porsi_studio'], $hasil['porsi_2br']) && $hasil['porsi_studio'] + $hasil['porsi_2br'] > 1) {
            $hasil['porsi_2br'] = round(1 - $hasil['porsi_studio'], 4);
        }

        return $hasil;
    }

    /**
     * Baca intensitas RDTR DKI. Angka tunggal dipakai langsung ("55", "1,2"). Teks bertingkat menurut luas persil (LP),
     * mis. "- Luas LP kurang dari 60 m2 : Alternatif 1 : 1.2, Alternatif 2 : 3.6, - Luas LP 60 m2 - 120 m2 : ...",
     * dipilih tingkat yang memuat $luasPersil dan nilai Alternatif yang diminta. null bila tidak terbaca.
     *
     * [DATA] Teks `kdb_teks`/`klb_teks` disimpan DataNyataSeeder::zonasi() dari RDTR DKI 2022 (Pergub 31/2022).
     * Dipanggil LahanController saat zona tidak punya angka tunggal `kdb`/`klb`.
     *
     * @param  float  $luasPersil  luas lahan (m²) untuk memilih tingkat
     * @param  int  $alternatif  1 = bangunan tapak/rendah, 2 = vertikal (lihat ALTERNATIF)
     */
    public static function intensitas(?string $teks, float $luasPersil, int $alternatif = 1): ?float
    {
        $teks = trim((string) $teks);
        if ($teks === '' || strtolower($teks) === 'null') {
            return null;
        }

        // Kasus 1: angka tunggal (koma desimal Indonesia diubah ke titik).
        $tunggal = str_replace(',', '.', $teks);
        if (preg_match('/^\d+(\.\d+)?$/', $tunggal)) {
            return (float) $tunggal;
        }

        $tingkat = self::tingkat($teks);
        if ($tingkat === []) {
            return null;
        }

        // Kasus 2: teks bertingkat. Cari tingkat (min, max] yang memuat luas persil; tingkat "kurang dari" mulai dari 0 inklusif.
        foreach ($tingkat as $t) {
            $diAtasMin = $t['min'] === null || $luasPersil > $t['min'] || ($t['min'] == 0.0 && $luasPersil >= 0);
            $diBawahMax = $t['max'] === null || $luasPersil <= $t['max'];
            if ($diAtasMin && $diBawahMax) {
                return $t['nilai'][$alternatif] ?? $t['nilai'][1] ?? null;
            }
        }

        // Luas di luar semua tingkat (mis. teks hanya memuat tingkat > 240 m² tetapi lahan lebih kecil): pakai tingkat terdekat.
        $pertama = $tingkat[0];
        $terakhir = $tingkat[count($tingkat) - 1];
        $pilih = ($pertama['min'] !== null && $luasPersil <= $pertama['min']) ? $pertama : $terakhir;

        return $pilih['nilai'][$alternatif] ?? $pilih['nilai'][1] ?? null;
    }

    /**
     * Pecah teks bertingkat menjadi daftar [min, max, nilai[alternatif]]; min eksklusif, max inklusif, null = tak berbatas.
     * Parser teks bebas RDTR: dipecah di setiap "- Luas LP", kepala (sebelum kata "Alternatif") memberi rentang luas,
     * lalu tiap "Alternatif N : x" memberi nilai. Hasil diurutkan menurut min.
     *
     * @return list<array{min: ?float, max: ?float, nilai: array<int, float>}>
     */
    public static function tingkat(string $teks): array
    {
        $hasil = [];
        foreach (preg_split('/-\s*Luas\s+LP/i', $teks) ?: [] as $bagian) {
            $bagian = trim($bagian);
            if ($bagian === '' || ! str_contains(strtolower($bagian), 'alternatif')) {
                continue;
            }

            $posisi = stripos($bagian, 'alternatif');
            $kepala = substr($bagian, 0, (int) $posisi);
            preg_match_all('/\d+(?:[.,]\d+)?/', str_replace('m2', '', strtolower($kepala)), $angka);
            $angka = array_map(fn ($x) => (float) str_replace(',', '.', $x), $angka[0]);

            // "kurang dari X" -> [0, X]; "X - Y" -> [X, Y]; satu angka saja (mis. "lebih dari 240") -> [X, tak berbatas].
            $kurang = str_contains(strtolower($kepala), 'kurang');
            if ($kurang && count($angka) >= 1) {
                [$min, $max] = [0.0, $angka[0]];
            } elseif (count($angka) >= 2) {
                [$min, $max] = [$angka[0], $angka[1]];
            } elseif (count($angka) === 1) {
                [$min, $max] = [$angka[0], null];
            } else {
                continue;
            }

            $nilai = [];
            if (preg_match_all('/Alternatif\s*(\d)\s*:\s*(\d+(?:[.,]\d+)?)/i', $bagian, $alt, PREG_SET_ORDER)) {
                foreach ($alt as $a) {
                    $nilai[(int) $a[1]] = (float) str_replace(',', '.', $a[2]);
                }
            }
            if ($nilai === []) {
                continue;
            }

            $hasil[] = ['min' => $min, 'max' => $max, 'nilai' => $nilai];
        }

        usort($hasil, fn ($a, $b) => ($a['min'] ?? 0) <=> ($b['min'] ?? 0));

        return $hasil;
    }

    // ===== [BAGIAN] Hitungan kapasitas per tipe =====

    /**
     * [RUMUS] Rumah tapak: angka turunan dari jumlah kavling yang muat (hasil PostGIS).
     * Jumlah rumah = $jumlahKavling (tidak dihitung ulang di sini). Per kavling: tapak = luas kavling x KDB,
     * lantai = floor(KLB x luas kavling / tapak) dijepit 1..LANTAI_MAKS, luas bangunan = min(KLB x kavling, tapak x lantai).
     * Dipanggil LahanController (pola grid/cluster dan saat target jumlah rumah).
     *
     * @param  array{lebar_kavling: float, panjang_kavling: float, lebar_jalan: float}  $asumsi
     * @return array<string, mixed>
     */
    public function rumah(float $luasLahan, int $jumlahKavling, array $asumsi, ?float $kdbPersen, ?float $klb): array
    {
        $luasKavling = $asumsi['lebar_kavling'] * $asumsi['panjang_kavling'];
        $luasSemuaKavling = $jumlahKavling * $luasKavling;
        $kdb = $kdbPersen ?? self::ASUMSI_INTENSITAS['rumah']['kdb'];
        $klbPakai = $klb ?? self::ASUMSI_INTENSITAS['rumah']['klb'];

        $tapakPerRumah = $luasKavling * $kdb / 100;
        // 1e-9 menahan galat pembulatan float (mis. 1.9999999 tidak jatuh ke 1 saat floor).
        $lantaiMaks = $tapakPerRumah > 0 ? max(1, min(self::LANTAI_MAKS['rumah'], (int) floor($klbPakai * $luasKavling / $tapakPerRumah + 1e-9))) : 0;
        $luasBangunanPerRumah = min($klbPakai * $luasKavling, $tapakPerRumah * $lantaiMaks);

        return [
            'jumlah' => $jumlahKavling,
            'satuan' => 'rumah',
            'luas_kavling_m2' => round($luasKavling, 1),
            'luas_tapak_per_unit_m2' => round($tapakPerRumah, 1),
            'luas_bangunan_per_unit_m2' => round($luasBangunanPerRumah, 1),
            'lantai' => $lantaiMaks,
            'lantai_maks' => $lantaiMaks,
            'luas_tapak_m2' => round($tapakPerRumah * $jumlahKavling, 1),
            'luas_lantai_m2' => round($luasBangunanPerRumah * $jumlahKavling, 1),
            // Porsi lahan yang bukan kavling (jalan + taman/fasum) dan kepadatan (1 ha = 10.000 m²).
            'porsi_jalan_fasum' => $luasLahan > 0 ? round(max(0, 1 - $luasSemuaKavling / $luasLahan), 3) : null,
            'kepadatan_per_ha' => $luasLahan > 0 ? round($jumlahKavling / ($luasLahan / 10000), 1) : null,
        ];
    }

    /**
     * [RUMUS] [CADANGAN] Kos atau apartemen: satu massa bangunan di dalam lahan.
     * Hitungan cadangan dipakai LahanController::bangunanSederhana() bila lahan terlalu sempit untuk gedung berkoridor (lihat gedung()):
     * jumlah unit = floor(luas lantai x EFISIENSI_CADANGAN / luas per unit).
     *
     * $luasTapakTersedia = luas lahan setelah dikurangi sempadan (dari PostGIS). Tapak dibatasi KDB × luas lahan,
     * total lantai dibatasi KLB × luas lahan, jumlah lantai dibatasi LANTAI_MAKS dan pilihan pengguna.
     *
     * @param  array<string, float|int|null>  $asumsi
     * @return array<string, mixed>
     */
    public function bangunan(string $tipe, float $luasLahan, float $luasTapakTersedia, array $asumsi, ?float $kdbPersen, ?float $klb): array
    {
        $kdb = $kdbPersen ?? self::ASUMSI_INTENSITAS[$tipe]['kdb'];
        $klbPakai = $klb ?? self::ASUMSI_INTENSITAS[$tipe]['klb'];
        $luasPerUnit = $tipe === 'kos' ? (float) $asumsi['luas_kamar'] : $this->luasRataUnit($asumsi);
        $efisiensi = self::EFISIENSI_CADANGAN;

        // Tapak = yang lebih kecil antara lahan setelah sempadan dan batas KDB; total lantai dibatasi KLB.
        $tapak = max(0.0, min($luasTapakTersedia, $luasLahan * $kdb / 100));
        $totalLantaiMaks = $luasLahan * $klbPakai;

        if ($tapak <= 0 || $totalLantaiMaks <= 0) {
            return $this->kosong($tipe, $tapak);
        }

        // Lantai maksimum = KLB x lahan / tapak, dijepit LANTAI_MAKS; pengguna boleh memilih lebih sedikit.
        $lantaiMaks = max(1, min(self::LANTAI_MAKS[$tipe], (int) floor($totalLantaiMaks / $tapak + 1e-9)));
        $lantai = $asumsi['lantai'] !== null ? max(1, min($lantaiMaks, (int) $asumsi['lantai'])) : $lantaiMaks;
        $luasLantai = min($tapak * $lantai, $totalLantaiMaks);
        $jumlah = (int) floor($luasLantai * $efisiensi / $luasPerUnit + 1e-9);

        return [
            'jumlah' => $jumlah,
            'satuan' => $tipe === 'kos' ? 'kamar' : 'unit',
            'luas_per_unit_m2' => $luasPerUnit,
            'lantai' => $lantai,
            'lantai_maks' => $lantaiMaks,
            'luas_tapak_m2' => round($tapak, 1),
            'luas_lantai_m2' => round($luasLantai, 1),
            'porsi_tapak' => $luasLahan > 0 ? round($tapak / $luasLahan, 3) : null,
            'kepadatan_per_ha' => $luasLahan > 0 ? round($jumlah / ($luasLahan / 10000), 1) : null,
        ];
    }

    /** [RUMUS] Efisiensi lantai untuk hitungan cadangan (lahan terlalu sempit untuk gedung berkoridor): 75 % luas lantai jadi unit, sisanya koridor/servis. */
    public const EFISIENSI_CADANGAN = 0.75;

    // ===== [BAGIAN] Unit, koridor & komposisi =====

    /** Porsi tiap tipe unit apartemen dari asumsi (jumlahnya 1). 1br = sisa setelah studio dan 2br. @return array{studio: float, 1br: float, 2br: float} */
    public function porsiTipe(array $asumsi): array
    {
        $studio = (float) ($asumsi['porsi_studio'] ?? self::BAWAAN['apartemen']['porsi_studio']);
        $dua = (float) ($asumsi['porsi_2br'] ?? self::BAWAAN['apartemen']['porsi_2br']);

        return ['studio' => $studio, '1br' => max(0.0, 1 - $studio - $dua), '2br' => $dua];
    }

    /** [RUMUS] Luas rata-rata satu unit apartemen menurut komposisi (m²): Σ porsi x LUAS_TIPE. Bawaan 0,3x24 + 0,5x36 + 0,2x54 = 36 m². */
    public function luasRataUnit(array $asumsi): float
    {
        $luas = 0.0;
        foreach ($this->porsiTipe($asumsi) as $t => $porsi) {
            $luas += $porsi * self::LUAS_TIPE[$t];
        }

        return $luas;
    }

    /** Lebar muka satu unit/kamar di sepanjang koridor (m): luas dibagi kedalaman deret. */
    public function lebarUnit(string $tipe, array $asumsi): float
    {
        $luas = $tipe === 'kos' ? (float) $asumsi['luas_kamar'] : $this->luasRataUnit($asumsi);

        return round($luas / self::KEDALAMAN_UNIT[$tipe], 3);
    }

    /** Tebal gedung berkoridor tengah: dua deret unit + koridor (m). */
    public static function tebalGedung(string $tipe): float
    {
        return 2 * self::KEDALAMAN_UNIT[$tipe] + self::LEBAR_KORIDOR[$tipe];
    }

    /**
     * Urutan tipe untuk $n petak unit, disebar merata mengikuti porsi (petak bersebelahan tidak menumpuk satu tipe).
     * Tiap langkah memilih tipe yang paling tertinggal dari targetnya.
     * Contoh porsi studio 0,5 / 2br 0,5 untuk n = 4 -> studio, 2br, studio, 2br (bukan studio, studio, 2br, 2br).
     * Dipanggil LahanController untuk menetapkan tipe tiap petak unit satu lantai (apartemen: studio/1br/2br; kos: semua 'kamar').
     *
     * @param  array<string, float>  $porsi
     * @return list<string>
     */
    public static function sebarTipe(int $n, array $porsi): array
    {
        $porsi = array_filter($porsi, fn ($p) => $p > 0);
        if ($n <= 0 || $porsi === []) {
            return [];
        }
        $total = array_sum($porsi);
        $hitung = array_fill_keys(array_keys($porsi), 0);
        $hasil = [];
        for ($i = 1; $i <= $n; $i++) {
            $pilih = null;
            $kurang = -INF;
            foreach ($porsi as $t => $p) {
                // Selisih = target kumulatif tipe ini sampai petak ke-i dikurangi yang sudah diberikan.
                $selisih = $p / $total * $i - $hitung[$t];
                if ($selisih > $kurang + 1e-9) {
                    $kurang = $selisih;
                    $pilih = $t;
                }
            }
            $hitung[$pilih]++;
            $hasil[] = $pilih;
        }

        return $hasil;
    }

    /**
     * Porsi lingkar gedung yang dipertahankan (0–1) supaya tapak tidak melebihi KDB. Gedung lalu "dipotong" seperti
     * huruf C/U, mirip bentuk yang dihasilkan TestFit pada lahan sempit.
     * [RUMUS] porsi = min(1, luas lahan x KDB / luas cincin gedung keliling). Dipakai LahanController pada pola keliling dan wrap.
     */
    public static function porsiLingkar(float $luasLahan, float $kdbPersen, float $luasCincin): float
    {
        if ($luasCincin <= 0) {
            return 0.0;
        }

        return round(min(1.0, $luasLahan * $kdbPersen / 100 / $luasCincin), 4);
    }

    /**
     * Gedung berkoridor tengah yang mengikuti tepi lahan: jumlah unit = petak per lantai (geometris) x jumlah lantai.
     * Lantai dibatasi KLB (total luas lantai) dan LANTAI_MAKS; pengguna boleh memilih lebih sedikit.
     * [RUMUS] Ini hitungan utama kos/apartemen: petak unit per lantai dihitung geometris di PostGIS oleh LahanController,
     * lalu dikali lantai. `parkir.muat` diisi 0 di sini; controller mengisinya dari slot parkir yang benar-benar muat.
     *
     * @param  array<string, float|int|null>  $asumsi
     * @param  list<string>  $urutanTipe  tipe tiap petak di satu lantai (dari sebarTipe)
     * @return array<string, mixed>
     */
    public function gedung(string $tipe, float $luasLahan, float $luasTapak, array $urutanTipe, array $asumsi, ?float $kdbPersen, ?float $klb): array
    {
        $klbPakai = $klb ?? self::ASUMSI_INTENSITAS[$tipe]['klb'];
        $perLantai = count($urutanTipe);
        if ($luasTapak <= 0 || $perLantai === 0 || $klbPakai <= 0) {
            return $this->kosong($tipe, $luasTapak) + ['unit_per_lantai' => 0, 'komposisi' => [], 'parkir' => ['butuh' => 0, 'muat' => 0]];
        }

        $lantaiMaks = max(1, min(self::LANTAI_MAKS[$tipe], (int) floor($luasLahan * $klbPakai / $luasTapak + 1e-9)));
        $lantai = $asumsi['lantai'] !== null ? max(1, min($lantaiMaks, (int) $asumsi['lantai'])) : $lantaiMaks;

        // Komposisi seluruh gedung = jumlah tiap tipe di satu lantai x jumlah lantai (semua lantai berdenah sama).
        $komposisi = array_map(fn ($n) => $n * $lantai, array_count_values($urutanTipe));
        $jumlah = $perLantai * $lantai;

        return [
            'jumlah' => $jumlah,
            'satuan' => $tipe === 'kos' ? 'kamar' : 'unit',
            'luas_per_unit_m2' => round($tipe === 'kos' ? (float) $asumsi['luas_kamar'] : $this->luasRataUnit($asumsi), 1),
            'lantai' => $lantai,
            'lantai_maks' => $lantaiMaks,
            'unit_per_lantai' => $perLantai,
            'komposisi' => $komposisi,
            'luas_tapak_m2' => round($luasTapak, 1),
            'luas_lantai_m2' => round($luasTapak * $lantai, 1),
            'porsi_tapak' => $luasLahan > 0 ? round($luasTapak / $luasLahan, 3) : null,
            'kepadatan_per_ha' => $luasLahan > 0 ? round($jumlah / ($luasLahan / 10000), 1) : null,
            'parkir' => ['butuh' => $this->butuhParkir($tipe, $jumlah, $asumsi), 'muat' => 0, 'jenis' => self::jenisParkir($tipe), 'lantai' => 1],
        ];
    }

    /** Tapak rumah pribadi paling luas pada rekomendasi (m²): rumah tinggal, bukan gedung. */
    public const TAPAK_PRIBADI_MAKS = 300.0;

    /**
     * Rumah pribadi: lantai (kosong = 2, dijepit 1–3), luas bangunan yang diminta (kosong = rekomendasi), dan tapak per lantai.
     * Rekomendasi = tapak sebesar min(batas KDB, 60% lahan setelah sempadan, 300 m²) dikali lantai, tidak melebihi batas KLB,
     * dibulatkan ke 5 m². Luas yang diminta tidak dijepit ke KDB/KLB: bila melebihi, ringkasan menandainya merah.
     * [RUMUS] Tapak per lantai = luas diminta / lantai. Dipanggil LahanController untuk tipe 'pribadi'.
     *
     * @param  array<string, mixed>  $asumsi
     * @return array{lantai: int, lantai_maks: int, rekomendasi: float, diminta: float, tapak: float}
     */
    public static function rumahPribadi(float $luasLahan, float $luasTersedia, array $asumsi, float $kdbPersen, float $klb): array
    {
        $lantaiMaks = self::LANTAI_MAKS['pribadi'];
        $lantai = max(1, min($lantaiMaks, (int) ($asumsi['lantai'] ?? 2)));
        $tapakRekom = max(20.0, min($luasLahan * $kdbPersen / 100, 0.6 * $luasTersedia, self::TAPAK_PRIBADI_MAKS));
        $rekomendasi = max(20.0, round(min($tapakRekom * $lantai, $luasLahan * $klb) / 5) * 5);
        $diminta = isset($asumsi['luas_bangunan']) && is_numeric($asumsi['luas_bangunan']) ? (float) $asumsi['luas_bangunan'] : $rekomendasi;

        return ['lantai' => $lantai, 'lantai_maks' => $lantaiMaks, 'rekomendasi' => $rekomendasi, 'diminta' => $diminta, 'tapak' => $diminta / $lantai];
    }

    /**
     * [RUMUS] Perkiraan kasar (indikatif) jumlah kamar rumah dari total luas lantai: satu kamar tidur per 36 m² (1–10), kamar mandi
     * separuh kamar tidur dibulatkan ke atas, ditambah satu bila luas lantai ≥ 150 m² (1–8).
     *
     * @return array{kamar_tidur: int, kamar_mandi: int}
     */
    public static function perkiraanKamar(float $luasLantai): array
    {
        $tidur = max(1, min(10, (int) floor($luasLantai / 36)));
        $mandi = max(1, min(8, (int) ceil($tidur / 2) + ($luasLantai >= 150 ? 1 : 0)));

        return ['kamar_tidur' => $tidur, 'kamar_mandi' => $mandi];
    }

    /** [CADANGAN] Pola yang sah untuk tipe ini; selain itu pola bawaan (elemen pertama POLA[tipe]). */
    public static function polaSah(string $tipe, mixed $pola): string
    {
        $daftar = self::POLA[$tipe] ?? [];

        return is_string($pola) && in_array($pola, $daftar, true) ? $pola : ($daftar[0] ?? '');
    }

    // ===== [BAGIAN] Parkir =====

    /** Jenis kendaraan parkir: motor untuk kos, mobil untuk apartemen dan rumah pribadi (carport), tidak ada untuk rumah tapak (parkir di kavling). */
    public static function jenisParkir(string $tipe): ?string
    {
        return match ($tipe) {
            'kos' => 'motor',
            'apartemen', 'pribadi' => 'mobil',
            default => null,
        };
    }

    /** [RUMUS] Slot parkir yang dibutuhkan: ceil(jumlah unit x rasio) (motor untuk kos, mobil untuk apartemen). */
    public function butuhParkir(string $tipe, int $jumlah, array $asumsi): int
    {
        $rasio = $tipe === 'kos' ? (float) ($asumsi['rasio_motor'] ?? 0) : (float) ($asumsi['rasio_parkir'] ?? 0);

        return (int) ceil($jumlah * $rasio - 1e-9);
    }

    /** Ukuran slot parkir (lebar, panjang, lorong) menurut jenisnya. @return array{lebar: float, panjang: float, lorong: float} */
    public static function ukuranSlot(string $jenis): array
    {
        return $jenis === 'motor' ? self::SLOT_MOTOR : self::SLOT_PARKIR;
    }

    /**
     * [RUMUS] Ukuran efektif slot parkir yang miring `$sudut` derajat terhadap lorong (30–90; 90 = tegak lurus seperti semula).
     * Dipakai LahanController saat membuat petak slot parkir di PostGIS (asumsi `sudut_parkir`).
     * - pitch: jarak antar slot sepanjang lorong = lebar / sin(sudut)
     * - kedalaman: tebal satu deret tegak lurus lorong = panjang × sin + lebar × cos
     * - lorong: makin miring makin sempit (lalu lintas searah), 55–100 % dari lorong tegak lurus
     * - geser: pergeseran sisi atas jajar genjang terhadap sisi bawahnya = kedalaman × cot(sudut)
     *
     * @return array{pitch: float, kedalaman: float, lorong: float, geser: float}
     */
    public static function slotMiring(float $lebar, float $panjang, float $lorong, float $sudut): array
    {
        $sudut = max(30.0, min(90.0, $sudut));
        // Hampir tegak lurus: pakai ukuran asli supaya tidak ada galat trigonometri kecil (cos 90° ≈ 6e-17).
        if ($sudut >= 89.5) {
            return ['pitch' => $lebar, 'kedalaman' => $panjang, 'lorong' => $lorong, 'geser' => 0.0];
        }
        $r = deg2rad($sudut);
        $kedalaman = $panjang * sin($r) + $lebar * cos($r);

        return [
            'pitch' => $lebar / sin($r),
            'kedalaman' => $kedalaman,
            'lorong' => round($lorong * (0.55 + 0.45 * sin($r)), 2),
            'geser' => $kedalaman * cos($r) / sin($r),
        ];
    }

    /**
     * [RUMUS] Jumlah lantai gedung parkir (pola wrap): ceil(butuh / slot per lantai), paling banyak setinggi gedung hunian.
     * 0 bila satu lantai pun tidak memuat slot.
     */
    public static function lantaiParkir(int $butuh, int $slotPerLantai, int $lantaiMaks): int
    {
        if ($slotPerLantai <= 0) {
            return 0;
        }

        return max(1, min(max(1, $lantaiMaks), (int) ceil($butuh / $slotPerLantai)));
    }

    /**
     * [RUMUS] Sisi menara (m) pada pola tower: tapak = min(90 % batas KDB, TAPAK_TOWER_MAKS, 80 % lahan setelah sempadan).
     * Menara dianggap persegi, jadi sisi = akar(tapak).
     */
    public static function sisiTower(float $luasLahan, float $kdbPersen, float $luasTersedia): float
    {
        $tapak = min($luasLahan * $kdbPersen / 100 * 0.9, self::TAPAK_TOWER_MAKS, $luasTersedia * 0.8);

        return $tapak > 0 ? round(sqrt($tapak), 2) : 0.0;
    }

    // ===== [BAGIAN] Ringkasan kepatuhan =====

    /**
     * [RUMUS] Ringkasan kepatuhan seperti tabel TestFit, dibandingkan dengan batas RDTR (atau asumsi):
     * KDB = tapak / lahan, KLB = total lantai / lahan, KDH = taman / lahan, tinggi = lantai x tinggi per lantai.
     * `pelanggaran` berisi kunci yang melewati batas (kdb, klb, kdh, parkir) supaya UI bisa menandainya merah.
     *
     * @param  array{butuh?: int, muat?: int}|null  $parkir
     * @return array<string, mixed>
     */
    public static function ringkasan(string $tipe, float $luasLahan, float $tapak, float $luasLantai, float $luasTaman, int $lantai, float $kdbBatas, float $klbBatas, ?float $kdhBatas, ?array $parkir): array
    {
        $kdb = $luasLahan > 0 ? $tapak / $luasLahan * 100 : 0.0;
        $klb = $luasLahan > 0 ? $luasLantai / $luasLahan : 0.0;
        $kdh = $luasLahan > 0 ? $luasTaman / $luasLahan * 100 : 0.0;

        // Toleransi kecil (KDB/KDH 0,5 poin persen, KLB 0,01) supaya pembulatan geometri tidak memicu tanda merah palsu.
        // KDH kebalikan: pelanggaran bila taman KURANG dari batas minimum.
        $langgar = [];
        if ($kdb > $kdbBatas + 0.5) {
            $langgar[] = 'kdb';
        }
        if ($klb > $klbBatas + 0.01) {
            $langgar[] = 'klb';
        }
        if ($kdhBatas !== null && $kdh + 0.5 < $kdhBatas) {
            $langgar[] = 'kdh';
        }
        if ($parkir && ($parkir['muat'] ?? 0) < ($parkir['butuh'] ?? 0)) {
            $langgar[] = 'parkir';
        }

        return [
            'kdb_terpakai' => round($kdb, 1),
            'kdb_batas' => $kdbBatas,
            'klb_terpakai' => round($klb, 2),
            'klb_batas' => $klbBatas,
            'kdh_terpakai' => round($kdh, 1),
            'kdh_batas' => $kdhBatas,
            'tinggi_lantai_m' => self::TINGGI_LANTAI[$tipe],
            'tinggi_m' => round($lantai * self::TINGGI_LANTAI[$tipe], 1),
            'pelanggaran' => $langgar,
        ];
    }

    // ===== [BAGIAN] Akses (gerbang & pintu) =====

    /** Apakah jenis akses berlaku untuk tipe ini (pintu gedung tidak untuk rumah tapak). Akses yang tidak berlaku dilewati LahanController. */
    public static function aksesBerlaku(string $tipe, string $jenis): bool
    {
        return in_array($jenis, self::JENIS_AKSES, true) && ! ($tipe === 'rumah' && $jenis === 'pintu');
    }

    /** Lebar jalan akses dari gerbang (m): rumah = lebar jalan lingkungan, kos/pribadi = 3 m, apartemen = 6 m (dua arah). */
    public static function lebarAkses(string $tipe, array $asumsi): float
    {
        return match ($tipe) {
            'rumah' => (float) ($asumsi['lebar_jalan'] ?? self::BAWAAN['rumah']['lebar_jalan']),
            'kos', 'pribadi' => 3.0,
            default => 6.0,
        };
    }

    /** Lebar gerbang yang diatur pengguna dijepit ke 2,5–30 m; null = lebar bawaan tipe. */
    public static function lebarGerbang(string $tipe, array $asumsi, mixed $lebar): float
    {
        return is_numeric($lebar) ? round(max(2.5, min(30.0, (float) $lebar)), 2) : self::lebarAkses($tipe, $asumsi);
    }

    /** Panjang bawaan jalan masuk gerbang dan kedalaman lobi pintu (m), dan batas bawahnya. */
    public const PANJANG_AKSES_BAWAAN = 1.0;

    /** Panjang jalan masuk dari gerbang, dijepit ke 1–300 m; kosong = bawaan 1 m (bisa diperpanjang pengguna). */
    public static function panjangGerbang(mixed $panjang): float
    {
        return is_numeric($panjang) ? round(max(self::PANJANG_AKSES_BAWAAN, min(300.0, (float) $panjang)), 1) : self::PANJANG_AKSES_BAWAAN;
    }

    /** Lebar pintu gedung (bukaan lobi di tepi gedung) dijepit ke 1,5–20 m; bawaan 3 m. */
    public static function lebarPintu(mixed $lebar): float
    {
        return is_numeric($lebar) ? round(max(1.5, min(20.0, (float) $lebar)), 2) : 3.0;
    }

    /** Kedalaman lobi dari pintu ke dalam gedung, dijepit ke 1–40 m; kosong = bawaan 1 m. */
    public static function panjangPintu(mixed $panjang): float
    {
        return is_numeric($panjang) ? round(max(self::PANJANG_AKSES_BAWAAN, min(40.0, (float) $panjang)), 1) : self::PANJANG_AKSES_BAWAAN;
    }

    /**
     * Sisi kotak [x0, y0, x1, y1] yang paling dekat ke titik (gx, gy): 'x0', 'x1', 'y0', atau 'y1'.
     * Dipakai untuk meletakkan zona parkir bawaan di sisi gerbang.
     */
    public static function sisiTerdekat(float $gx, float $gy, float $x0, float $y0, float $x1, float $y1): string
    {
        $jarak = ['y0' => abs($gy - $y0), 'y1' => abs($y1 - $gy), 'x0' => abs($gx - $x0), 'x1' => abs($x1 - $gx)];
        asort($jarak);

        return (string) array_key_first($jarak);
    }

    /** Faktor skala tapak (0–1) supaya poligon sempadan di peta luasnya sama dengan tapak yang dihitung. */
    public static function faktorSkala(float $luasTersedia, float $luasTapak): float
    {
        if ($luasTersedia <= 0 || $luasTapak <= 0) {
            return 0.0;
        }

        return min(1.0, sqrt($luasTapak / $luasTersedia));
    }

    // ===== [BAGIAN] Target jumlah (kebalikan hitungan) =====

    /** Batas target jumlah yang diterima (kamar, unit, atau rumah). Dipakai validasi `target.jumlah` di LahanController. */
    public const TARGET_MAKS = 50000;

    /**
     * [RUMUS] Satu langkah pencarian TARGET JUMLAH (kebalikan dari hitungan biasa: pengguna mengetik jumlah, ukuran menyesuaikan).
     * Logika murni; controller menjalankannya berulang (paling banyak 3 kali) di atas hasil tata letak yang sebenarnya.
     *
     * Kos dan apartemen: jumlah = unit per lantai x lantai. Lantai didahulukan: lantai paling sedikit yang cukup dipakai (lantai
     * teratas boleh terisi sebagian, jadi jumlahnya persis). Bila lantai maksimum (KLB/tinggi) pun tidak cukup dan ukuran tidak
     * dikunci, unit dikecilkan (kos: luas kamar; apartemen: komposisi bergeser ke studio) sampai muat atau mentok di ukuran terkecil.
     * Rumah tapak tidak punya lantai: lihat lebarKavlingBerikut().
     *
     * @param  array<string, mixed>  $asumsi  asumsi yang sedang dipakai (sudah dijepit)
     * @param  array{per_lantai?: int, lantai_maks?: int, ukuran?: float}  $ukur  hasil ukur tata letak sekarang (kos/apartemen)
     * @return array{asumsi: array<string, mixed>, ubah: bool}  ubah = asumsi berubah, jadi tata letak perlu dihitung ulang
     */
    public static function langkahTarget(string $tipe, int $target, bool $kunciUkuran, array $asumsi, array $ukur): array
    {
        $tetap = ['asumsi' => $asumsi, 'ubah' => false];
        if ($target < 1) {
            return $tetap;
        }
        $baru = $asumsi;

        $p = (int) ($ukur['per_lantai'] ?? 0);
        $lMaks = max(1, (int) ($ukur['lantai_maks'] ?? 1));
        $s0 = (float) ($ukur['ukuran'] ?? 0);
        if ($p < 1) {
            return $tetap;
        }

        $perlu = (int) ceil($target / $p);
        if ($perlu <= $lMaks) {
            // Cukup pada ukuran sekarang: lantai paling sedikit yang memuat target.
            $baru['lantai'] = $perlu;

            return ['asumsi' => $baru, 'ubah' => ($asumsi['lantai'] ?? null) !== $perlu];
        }

        // Lantai maksimum pun tidak cukup pada ukuran sekarang.
        $baru['lantai'] = $lMaks;
        $ubahLantai = ($asumsi['lantai'] ?? null) !== $lMaks;
        if ($kunciUkuran || $s0 <= 0) {
            return ['asumsi' => $baru, 'ubah' => $ubahLantai];
        }

        $butuhPerLantai = (int) ceil($target / $lMaks);
        // Margin 3% karena parkir ikut bertambah bersama jumlah (gedung menyempit); kelebihannya dipotong lagi sampai jumlah persis.
        $s1 = $s0 * $p / ($butuhPerLantai * 1.03);
        if ($tipe === 'kos') {
            $min = (float) self::RENTANG['luas_kamar'][0];
            // Paling sedikit turun 0,1 m² supaya selalu ada kemajuan (luas kamar dibulatkan ke 0,1).
            $s1 = max($min, min($s0 - 0.1, $s1));
            $baru['luas_kamar'] = round($s1, 1);

            return ['asumsi' => $baru, 'ubah' => $ubahLantai || abs($baru['luas_kamar'] - (float) $asumsi['luas_kamar']) >= 0.05];
        }

        // Apartemen: ukuran rata-rata unit turun dengan menggeser komposisi ke studio (unit terkecil).
        $min = self::LUAS_TIPE['studio'];
        if ($s0 <= $min + 0.05) {
            return ['asumsi' => $baru, 'ubah' => $ubahLantai];
        }
        $s1 = max($min, min($s0, $s1));
        // t = seberapa jauh (0–1) ukuran rata-rata harus bergeser dari sekarang ke ukuran studio; studio naik ke arah 100 %,
        // 2br turun ke arah 0 dengan faktor yang sama, 1br mengisi sisanya (lihat porsiTipe()).
        $t = ($s0 - $s1) / ($s0 - $min);
        $studio = (float) $asumsi['porsi_studio'];
        $dua = (float) $asumsi['porsi_2br'];
        $baru['porsi_studio'] = round($studio + $t * (1 - $studio), 4);
        $baru['porsi_2br'] = round($dua * (1 - $t), 4);

        return ['asumsi' => $baru, 'ubah' => $ubahLantai || $t > 0.005];
    }

    /**
     * [RUMUS] Rumah tapak: lebar kavling berikutnya yang dicoba untuk mencapai TARGET jumlah rumah (pencarian biseksi berbatas).
     * Dipanggil berulang oleh LahanController; tiap putaran kavling diukur ulang di PostGIS. Jumlah kavling turun bila kavling dilebarkan,
     * tetapi melompat-lompat, jadi dipakai pencarian dengan batas: lo = lebar terbesar yang jumlahnya masih memenuhi target,
     * hi = lebar terkecil yang jumlahnya kurang. Sebelum kedua batas diketahui, ditebak dengan perbandingan jumlah (dilebarkan bila
     * jumlah sekarang lebih dari target, dipersempit bila kurang); setelah keduanya diketahui, diambil titik tengahnya.
     *
     * @param  float  $w  lebar kavling yang baru diukur
     * @param  int  $c  jumlah kavling pada lebar itu
     * @return array{0: ?float, 1: ?float, 2: ?float}  [lebar berikutnya atau null bila selesai, lo baru, hi baru]
     */
    public static function lebarKavlingBerikut(int $target, float $w, int $c, ?float $lo, ?float $hi): array
    {
        [$min, $max] = self::RENTANG['lebar_kavling'];
        if ($c >= $target) {
            $lo = max($lo ?? $w, $w);
        } else {
            $hi = min($hi ?? $w, $w);
        }

        if ($lo !== null && $hi !== null) {
            // Bila hi <= lo (jumlah tidak monoton karena pembulatan geometri), lo yang dipertahankan dan pencarian selesai.
            if ($hi - $lo < 0.25) {
                return [null, $lo, $hi];
            }

            return [round(($lo + $hi) / 2, 1), $lo, $hi];
        }
        if ($lo !== null) {
            // Semua yang dicoba memenuhi target: lebarkan (kavling lebih lega) sampai batas atas.
            $p = round(min((float) $max, $lo * max($c, 1) / $target), 1);

            return [$p > $lo + 0.1 ? $p : null, $lo, $hi];
        }
        // Belum ada yang memenuhi: sempitkan sampai batas bawah.
        $p = round(max((float) $min, ($hi ?? $w) * ($c > 0 ? $c / $target : 0)), 1);

        return [$p < ($hi ?? $w) - 0.1 ? $p : null, $lo, $hi];
    }

    /**
     * [RUMUS] Kurangi komposisi unit per tipe sampai jumlahnya tepat $total, sebanding dengan porsi tiap tipe (sisa pembulatan diberikan ke
     * tipe dengan sisa pecahan terbesar). Komposisi yang sudah tidak lebih banyak dari $total dikembalikan apa adanya.
     *
     * @param  array<string, int>  $komposisi
     * @return array<string, int>
     */
    public static function skalaKomposisi(array $komposisi, int $total): array
    {
        $jumlah = array_sum($komposisi);
        if ($jumlah <= $total || $jumlah <= 0) {
            return $komposisi;
        }
        $hasil = [];
        $sisa = [];
        foreach ($komposisi as $tipe => $n) {
            $ideal = $n * $total / $jumlah;
            $hasil[$tipe] = (int) floor($ideal);
            $sisa[$tipe] = $ideal - $hasil[$tipe];
        }
        $kurang = $total - array_sum($hasil);
        arsort($sisa);
        foreach (array_keys($sisa) as $tipe) {
            if ($kurang <= 0) {
                break;
            }
            $hasil[$tipe]++;
            $kurang--;
        }

        return $hasil;
    }

    /**
     * Hasil nol (tidak ada unit muat) dengan bentuk kunci yang sama seperti bangunan()/gedung(), supaya klien tidak perlu cabang khusus.
     *
     * @return array<string, mixed>
     */
    private function kosong(string $tipe, float $tapak): array
    {
        return [
            'jumlah' => 0,
            'satuan' => $tipe === 'kos' ? 'kamar' : 'unit',
            'luas_per_unit_m2' => $tipe === 'kos' ? (float) self::BAWAAN['kos']['luas_kamar'] : $this->luasRataUnit([]),
            'lantai' => 0,
            'lantai_maks' => 0,
            'luas_tapak_m2' => round($tapak, 1),
            'luas_lantai_m2' => 0.0,
            'porsi_tapak' => 0.0,
            'kepadatan_per_ha' => 0.0,
        ];
    }
}
