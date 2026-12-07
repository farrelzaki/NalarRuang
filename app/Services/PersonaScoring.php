<?php

/*
 * =====================================================================================================
 * PersonaScoring — rumus skor persona  [FR-09] [FR-17] [SUBPREF] [RUMUS]
 * =====================================================================================================
 * Peran: SATU-SATUNYA tempat aturan penilaian persona. Logika murni (tanpa HTTP, tanpa basis data),
 * sehingga diuji langsung di tests/Unit/PersonaScoringTest.php.
 *
 * Dipakai oleh:
 *   - InspectController (Detail Lokasi: bintang titik, centang wilayah/area, kalimat kesimpulan)
 *   - SearchController  (Top 3: PERSONA, subTerpilih, UDARA, SUB, skorCariSub, caraLama, labelGrup)
 *   - LahanController   (Uji Lahan: PERSONA, cocokWilayah, grupJarak + SUB_BAWAAN, BATAS_WILAYAH, kesimpulanWilayah)
 *   - DemoPetaSeeder    (SUB: menghitung d_sub per wilayah saat impor data)
 *   - QueryParser       (urutan PERSONA)
 *
 * Aturan inti (SRS FR-09, 15-minute city):
 *   Titik   -> bintang 0-3 dari jarak ke fasilitas utama: <=1,2 km = 3, <=2,5 km = 2, <=5 km = 1, lebih = 0.
 *   Zen     -> bintang dasar dari kelas udara, dikurangi 1 (taman > 1,2 km) atau 2 (tidak ada taman <= 5 km).
 *   Wilayah -> centang "cocok" bila fasilitas utama paling jauh 2,5 km dari batas wilayah (TBD-09).
 *
 * Daftar isi: konstanta (PERSONA, SUB, SUB_BAWAAN, AMBANG, UDARA), bintangJarak, bintangZen, cocokWilayah,
 * kesimpulanTitik, subTerpilih, caraLama, grupJarak, labelGrup, bintangGabungan, bintangZona, bintangKlb,
 * kesimpulanRincian, skorCariSub, gabungFrasa, jarakTeks, kesimpulanWilayah.
 */

namespace App\Services;

/**
 * Aturan Persona Grading (SRS v1.2 FR-09, BR 10). Logika murni: tanpa HTTP, tanpa basis data.
 */
class PersonaScoring
{
    // ===== [BAGIAN] Konstanta persona dan subpreferensi =====

    /** Empat persona SRS ditambah Family, Wellness, Investor (evaluasi tim, disepakati Farrel 29 Nov 2026). */
    public const PERSONA = ['commuter', 'driver', 'social_vibe', 'zen', 'family', 'wellness', 'investor'];

    /** Persona lama: dengan subpreferensi bawaan, perilakunya tetap seperti sebelum fase 6. */
    public const PERSONA_SRS = ['commuter', 'driver', 'social_vibe', 'zen'];

    /** Nama tampilan persona di kalimat kesimpulan ("Buat gaya hidup Commuter: ..."). */
    public const LABEL = [
        'commuter' => 'Commuter',
        'driver' => 'Driver',
        'social_vibe' => 'Social & Vibe',
        'zen' => 'Zen',
        'family' => 'Family',
        'wellness' => 'Wellness',
        'investor' => 'Investor',
    ];

    /**
     * Subpreferensi per persona: kunci => [grup, syarat SQL di fitur_peta, label kalimat].
     * Item dalam grup yang sama saling menggantikan (cukup salah satu terdekat, mis. moda transit atau tempat
     * ibadah); grup berbeda adalah kebutuhan terpisah yang dirata-rata. Syarat memakai {f} sebagai awalan alias
     * tabel. Item tanpa syarat (null) dihitung khusus: udara, bebas_banjir, hindari_gg, zona, kdb_klb.
     *
     * [SUBPREF] Klien mengirim pilihan sebagai sub[]=persona.kunci (mis. sub[]=family.sd).
     * Contoh: commuter memilih krl + halte_tj -> satu grup "transit", cukup salah satu yang terdekat.
     */
    public const SUB = [
        'commuter' => [
            'krl' => ['transit', "{f}jenis = 'stasiun' AND {f}atribut->>'moda' = 'krl'", 'stasiun KRL'],
            'mrt' => ['transit', "{f}jenis = 'stasiun' AND {f}atribut->>'moda' = 'mrt'", 'stasiun MRT'],
            'lrt' => ['transit', "{f}jenis = 'stasiun' AND {f}atribut->>'moda' = 'lrt'", 'stasiun LRT'],
            'halte_tj' => ['transit', "{f}jenis = 'halte' AND {f}atribut->>'moda' = 'transjakarta'", 'halte TransJakarta'],
            'bus_kota' => ['transit', "{f}jenis = 'halte' AND {f}atribut->>'moda' IN ('biskita', 'bus')", 'halte bus Bodetabek'],
        ],
        'driver' => [
            'tol' => ['tol', "{f}jenis = 'tol'", 'gerbang tol'],
            'spbu' => ['spbu', "{f}jenis = 'spbu'", 'SPBU'],
            'hindari_gg' => [null, null, 'ruas ganjil-genap'],
        ],
        'social_vibe' => [
            'kafe' => ['nongkrong', "{f}jenis = 'poi' AND {f}atribut->>'kategori' = 'Kafe'", 'kafe'],
            'restoran' => ['nongkrong', "{f}jenis = 'poi' AND {f}atribut->>'kategori' = 'Restoran'", 'restoran'],
            'cepat_saji' => ['nongkrong', "{f}jenis = 'poi' AND {f}atribut->>'kategori' = 'Makanan cepat saji'", 'tempat makan cepat saji'],
            'mal' => ['nongkrong', "{f}jenis = 'poi' AND {f}atribut->>'kategori' = 'Mal'", 'mal'],
            'hiburan' => ['nongkrong', "{f}jenis = 'poi' AND {f}atribut->>'kategori' LIKE 'Hiburan%'", 'tempat hiburan'],
        ],
        'zen' => [
            'taman' => ['taman', "{f}jenis = 'rth' AND coalesce({f}atribut->>'kategori', '') NOT IN ('cemetery', 'golf_course') AND coalesce(({f}atribut->>'luas_m2')::float, 0) >= 1000", 'taman'],
            'udara' => [null, null, 'kualitas udara'],
            'bebas_banjir' => [null, null, 'bebas banjir'],
            'perpustakaan' => ['perpustakaan', "{f}jenis = 'poi' AND {f}atribut->>'kategori' = 'Perpustakaan'", 'perpustakaan'],
        ],
        'family' => [
            'paud' => ['paud', "{f}jenis = 'paud'", 'PAUD/TK'],
            'sd' => ['sd', "{f}jenis = 'sd'", 'SD'],
            'smp' => ['smp', "{f}jenis = 'smp'", 'SMP'],
            'sma' => ['sma', "{f}jenis = 'sma'", 'SMA/SMK'],
            'pesantren' => ['pesantren', "{f}jenis = 'pesantren'", 'pesantren'],
            'kampus' => ['kampus', "{f}jenis = 'kampus'", 'kampus'],
            'bimbel' => ['bimbel', "{f}jenis = 'bimbel'", 'bimbel'],
            'masjid' => ['ibadah', "{f}jenis = 'masjid'", 'masjid'],
            'gereja' => ['ibadah', "{f}jenis = 'gereja'", 'gereja'],
            'pura' => ['ibadah', "{f}jenis = 'pura'", 'pura'],
            'vihara' => ['ibadah', "{f}jenis = 'vihara'", 'vihara'],
            'klenteng' => ['ibadah', "{f}jenis = 'klenteng'", 'klenteng'],
            'pasar' => ['pasar', "{f}jenis = 'pasar'", 'pasar'],
            'supermarket' => ['supermarket', "{f}jenis = 'supermarket'", 'supermarket'],
            'minimarket' => ['minimarket', "{f}jenis = 'minimarket'", 'minimarket'],
            'atm' => ['atm', "{f}jenis = 'atm'", 'ATM/bank'],
            'pos' => ['pos', "{f}jenis = 'pos'", 'kantor pos'],
            'bermain' => ['bermain', "{f}jenis = 'bermain'", 'taman bermain'],
        ],
        'wellness' => [
            'rs' => ['rs', "{f}jenis = 'rs'", 'rumah sakit'],
            'klinik' => ['klinik', "{f}jenis = 'klinik'", 'puskesmas/klinik'],
            'apotek' => ['apotek', "{f}jenis = 'apotek'", 'apotek'],
            'gym' => ['gym', "{f}jenis = 'gym'", 'gym'],
            'olahraga' => ['olahraga', "{f}jenis = 'olahraga'", 'gelanggang/lapangan olahraga'],
            'kolam_renang' => ['kolam_renang', "{f}jenis = 'kolam_renang'", 'kolam renang'],
            'trotoar' => ['trotoar', "{f}jenis IN ('trotoar', 'akses')", 'trotoar/akses kursi roda'],
        ],
        'investor' => [
            'zona' => [null, null, 'zona RDTR'],
            'kdb_klb' => [null, null, 'KDB/KLB'],
            // Hanya yang memberi akses dalam ~10 tahun: stasiun rencana dan tol bertarget <= 2035 (rencana JUTPI3 2045 tidak).
            'proyek' => ['proyek', "({f}jenis = 'stasiun_rencana' OR ({f}jenis = 'proyek' AND {f}atribut->>'moda' = 'tol')) AND {f}tahun <= 2035", 'proyek infrastruktur'],
        ],
    ];

    /** Subpreferensi bawaan bila klien tidak mengirim `sub[]`; untuk persona lama sama persis dengan perilaku sebelumnya. */
    public const SUB_BAWAAN = [
        'commuter' => ['krl', 'mrt', 'lrt'],
        'driver' => ['tol'],
        'social_vibe' => ['kafe', 'restoran', 'cepat_saji', 'mal', 'hiburan'],
        'zen' => ['taman', 'udara'],
        'family' => ['sd', 'smp', 'masjid', 'gereja', 'pura', 'vihara', 'klenteng', 'pasar', 'minimarket', 'bermain'],
        'wellness' => ['rs', 'klinik', 'apotek', 'olahraga'],
        'investor' => ['zona', 'kdb_klb', 'proyek'],
    ];

    /**
     * [RUMUS] Zona RDTR yang dinilai untuk Investor: hunian dan campuran paling tinggi, zona lindung dan sejenisnya nol.
     * Zona yang tidak tercantum di sini bernilai 0 (lihat bintangZona).
     */
    private const ZONA_INVESTOR = [
        'Zona Perumahan' => 3, 'Zona Campuran' => 3, 'Zona Perdagangan dan Jasa' => 2, 'Zona Perkantoran' => 2,
        'Zona Pariwisata' => 1, 'Zona Pelayanan Umum' => 1, 'Zona Kawasan Peruntukan Industri' => 1,
    ];

    // ===== [BAGIAN] Ambang dan tabel nilai =====

    /**
     * [RUMUS] [FR-09] Ambang jarak titik ke fasilitas utama, meter (15-minute city).
     * Kunci = jumlah bintang, nilai = jarak maksimal. Urutan 3 -> 2 -> 1 penting untuk loop bintangJarak().
     */
    public const AMBANG = [3 => 1200, 2 => 2500, 1 => 5000];

    /** [RUMUS] Kelas kualitas udara -> bintang dasar (persona Zen dan subpreferensi "udara"). */
    public const UDARA = [
        'sehat' => 3,
        'kurang_sehat' => 2,
        'tidak_sehat' => 1,
        'berbahaya' => 0,
    ];

    /** Label kelas udara di kalimat. Kelasnya relatif antarkelurahan Jabodetabek (DataNyataSeeder::PORSI_KELAS). */
    public const LABEL_UDARA = [
        'sehat' => 'relatif bersih',
        'kurang_sehat' => 'sedang',
        'tidak_sehat' => 'relatif tercemar',
        'berbahaya' => 'berbahaya',
    ];

    /** Kalimat penilaian penuh (dengan tanda baca) bila fakta pendukung tidak tersedia. */
    private const FRASA = [
        3 => 'Sangat mendukung aktivitasmu!',
        2 => 'Cukup mendukung aktivitasmu.',
        1 => 'Mungkin kurang optimal, pertimbangkan lokasi lain.',
        0 => 'Belum mendukung aktivitasmu, pertimbangkan lokasi lain.',
    ];

    // ===== [BAGIAN] Skor titik (bintang) =====

    /**
     * [RUMUS] [FR-09] Bintang dari jarak (meter) ke fasilitas utama. null = data tidak lengkap.
     * Contoh: 800 m -> 3, 2.000 m -> 2, 4.000 m -> 1, 6.000 m -> 0.
     */
    public function bintangJarak(?float $meter): ?int
    {
        if ($meter === null) {
            return null;
        }

        // Cek ambang terketat dulu (1,2 km), ambang pertama yang terpenuhi menentukan bintang.
        foreach (self::AMBANG as $bintang => $batas) {
            if ($meter <= $batas) {
                return $bintang;
            }
        }

        return 0;
    }

    /**
     * Zen: kategori kualitas udara, dikurangi 1 bila RTH terdekat > 1,2 km (sampai 5 km),
     * dikurangi 2 bila tidak ada RTH dalam 5 km. Minimal 0.
     *
     * [RUMUS] [FR-09] Contoh: udara "sehat" (3) + taman 2 km -> 3 - 1 = 2 bintang.
     * null bila kelas udara kelurahan belum ada (data tidak lengkap).
     */
    public function bintangZen(?string $kualitasUdara, ?float $meterKeRth): ?int
    {
        if ($kualitasUdara === null || ! isset(self::UDARA[$kualitasUdara])) {
            return null;
        }

        $dasar = self::UDARA[$kualitasUdara];
        // Penalti jarak taman: > 5 km atau tidak ada = -2; > 1,2 km = -1; selain itu 0.
        $kurang = match (true) {
            $meterKeRth === null || $meterKeRth > self::AMBANG[1] => 2,
            $meterKeRth > self::AMBANG[3] => 1,
            default => 0,
        };

        return max(0, $dasar - $kurang);
    }

    // ===== [BAGIAN] Skor wilayah (centang) =====

    /** [RUMUS] Jarak maksimal fasilitas utama dari batas wilayah agar dianggap cocok (keputusan tim 23 Okt 2026, TBD-09). */
    public const BATAS_WILAYAH = 2500;

    /**
     * [RUMUS] [FR-09] Wilayah: cocok bila fasilitas utama ada di dalamnya atau paling jauh BATAS_WILAYAH m dari batasnya
     * ($meterDariBatas = 0 bila di dalam, null bila tidak ada data). Zen juga mensyaratkan udara relatif bersih atau sedang.
     */
    public function cocokWilayah(string $persona, ?float $meterDariBatas, ?string $kualitasUdara = null): bool
    {
        $dekat = $meterDariBatas !== null && $meterDariBatas <= self::BATAS_WILAYAH;
        if ($persona === 'zen') {
            return $dekat && in_array($kualitasUdara, ['sehat', 'kurang_sehat'], true);
        }

        return $dekat;
    }

    // ===== [BAGIAN] Kalimat kesimpulan (auto-summary) =====

    /** Inti kalimat per jumlah bintang, disambung "karena <alasan>." oleh kesimpulanTitik/kesimpulanRincian. */
    private const INTI = [
        3 => 'Sangat mendukung aktivitasmu',
        2 => 'Cukup mendukung aktivitasmu',
        1 => 'Mungkin kurang optimal',
        0 => 'Belum mendukung aktivitasmu',
    ];

    /**
     * Kalimat kesimpulan titik. Dengan $fakta (nama dan jarak fasilitas utama terdekat) kalimatnya menyebut alasannya,
     * mis. "Buat gaya hidup Commuter: Cukup mendukung aktivitasmu karena terdapat Stasiun Tanjung Barat
     * yang berjarak 2 km dari lokasi."
     *
     * [FR-17] Auto-summary per persona untuk empat persona SRS. Bintang <= 1 ditambah saran "Pertimbangkan lokasi lain."
     * Zen juga memberi peringatan banjir (kelas sedang/tinggi) dan genangan 2020.
     *
     * @param  array{nama?: string, meter?: int, jumlah_1km?: int, kualitas_udara?: ?string, pm25?: ?float, banjir?: ?string, genangan_2020?: bool}|null  $fakta
     */
    public function kesimpulanTitik(string $persona, int $bintang, ?array $fakta = null): string
    {
        $bintang = max(0, min(3, $bintang));
        $awal = 'Buat gaya hidup '.self::LABEL[$persona].': ';
        if (! $fakta || ! isset($fakta['meter'])) {
            return $awal.self::FRASA[$bintang];
        }

        // Bintang >= 2 memakai kalimat positif ("terdapat ..."), di bawahnya kalimat netral ("... terdekat berjarak").
        $baik = $bintang >= 2;
        $jarak = self::jarakTeks($fakta['meter']);
        $nama = trim($fakta['nama'] ?? '');
        $alasan = match ($persona) {
            'commuter' => $baik
                ? 'terdapat Stasiun '.($nama ?: 'kereta')." yang berjarak {$jarak} dari lokasi"
                : 'stasiun terdekat'.($nama ? " ({$nama})" : '')." berjarak {$jarak} dari lokasi",
            'driver' => $baik
                ? 'terdapat Gerbang Tol '.($nama ?: 'terdekat')." yang berjarak {$jarak} dari lokasi"
                : 'gerbang tol terdekat'.($nama ? " ({$nama})" : '')." berjarak {$jarak} dari lokasi",
            'social_vibe' => ($fakta['jumlah_1km'] ?? 0) > 0
                ? "terdapat {$fakta['jumlah_1km']} kafe, restoran, dan tempat aktivitas dalam radius 1 km, yang terdekat ".($nama ?: 'berjarak')." {$jarak}"
                : 'tempat nongkrong terdekat'.($nama ? " ({$nama})" : '')." berjarak {$jarak} dari lokasi",
            'zen' => 'kualitas udara '.(self::LABEL_UDARA[$fakta['kualitas_udara'] ?? ''] ?? 'belum diketahui')
                .(isset($fakta['pm25']) ? ' (PM2.5 '.round((float) $fakta['pm25']).' µg/m³)' : '')
                .' dan taman terdekat'.($nama ? " ({$nama})" : '')." berjarak {$jarak}",
            default => '',
        };
        $kalimat = $awal.self::INTI[$bintang].' karena '.$alasan.'.';
        if ($persona === 'zen' && in_array($fakta['banjir'] ?? null, ['sedang', 'tinggi'], true)) {
            $kalimat .= " Perhatikan: lokasi ini berada di area bahaya banjir kelas {$fakta['banjir']}.";
        }
        if ($persona === 'zen' && ! empty($fakta['genangan_2020'])) {
            $kalimat .= ' Lokasi ini tergenang saat banjir 1 Januari 2020.';
        }

        return $bintang <= 1 ? $kalimat.' Pertimbangkan lokasi lain.' : $kalimat;
    }

    /**
     * Subpreferensi terpilih per persona dari parameter `sub[]` berbentuk "persona.kunci" (mis. "family.sd").
     * Persona tanpa item sah memakai SUB_BAWAAN. Logika murni.
     *
     * [SUBPREF] [BR-6] Masukan datang dari query string tiap permintaan (sub[] dari sessionStorage klien),
     * tidak disimpan. Item yang tidak dikenal diabaikan diam-diam.
     *
     * @return array<string, list<string>>
     */
    public static function subTerpilih(array $mentah): array
    {
        $ada = [];
        foreach ($mentah as $item) {
            // "family.sd" -> ['family', 'sd']; array_pad mencegah error bila tidak ada titik.
            [$p, $k] = array_pad(explode('.', (string) $item, 2), 2, '');
            if (isset(self::SUB[$p][$k])) {
                $ada[$p][$k] = true;
            }
        }
        $keluar = [];
        foreach (self::PERSONA as $p) {
            // Urutan mengikuti SUB agar kunci cache dan kalimat stabil.
            $keluar[$p] = isset($ada[$p]) ? array_values(array_intersect(array_keys(self::SUB[$p]), array_keys($ada[$p]))) : self::SUB_BAWAAN[$p];
        }

        return $keluar;
    }

    /**
     * [SUBPREF] Persona lama dengan subpreferensi bawaan dihitung dengan cara lama (hasil identik dengan sebelum fase 6).
     * true -> pemanggil memakai bintangJarak/bintangZen/cocokWilayah; false -> jalur subpreferensi (bintangGabungan dsb.).
     */
    public static function caraLama(string $persona, array $sub): bool
    {
        return in_array($persona, self::PERSONA_SRS, true) && $sub === self::SUB_BAWAAN[$persona];
    }

    /**
     * Kebutuhan jarak dari subpreferensi: grup => syarat SQL (item satu grup digabung dengan OR).
     *
     * [SUBPREF] $alias mengganti placeholder {f} ('' untuk query tanpa alias, 'f.' untuk alias tabel f).
     * Contoh: commuter [krl, mrt] -> ['transit' => "((jenis = 'stasiun' AND ...krl) OR (... mrt))"].
     * Item khusus (syarat null: udara, zona, dsb.) dilewati di sini.
     *
     * @return array<string, string>
     */
    public static function grupJarak(string $persona, array $sub, string $alias = ''): array
    {
        $grup = [];
        foreach ($sub as $k) {
            [$g, $syarat] = self::SUB[$persona][$k] ?? [null, null];
            if ($g !== null && $syarat !== null) {
                $grup[$g][] = '('.str_replace('{f}', $alias, $syarat).')';
            }
        }

        return array_map(fn ($s) => '('.implode(' OR ', $s).')', $grup);
    }

    /** Label kalimat sebuah grup: label itemnya bila hanya satu, selain itu nama gabungan ("tempat ibadah"). */
    public static function labelGrup(string $persona, string $grup, array $sub): string
    {
        $item = array_values(array_filter($sub, fn ($k) => (self::SUB[$persona][$k][0] ?? null) === $grup));
        if (count($item) === 1) {
            return self::SUB[$persona][$item[0]][2];
        }

        return match ($grup) {
            'ibadah' => 'tempat ibadah',
            'transit' => 'halte/stasiun',
            'nongkrong' => 'tempat nongkrong',
            default => $grup,
        };
    }

    /**
     * Bintang gabungan subpreferensi: tiap kebutuhan jarak dinilai dengan ambang 15-minute city (tidak ada = 0),
     * komponen khusus (udara, zona, KDB/KLB) ikut dirata-rata bila datanya ada, lalu dibulatkan dan dikurangi
     * penalti (banjir, ganjil-genap). null bila tidak ada komponen yang bisa dinilai.
     *
     * [RUMUS] [SUBPREF] bintang = max(0, round(rata-rata(bintang kebutuhan + komponen khusus)) - penalti).
     * Contoh: SD 3, masjid 2, pasar 1 -> rata-rata 2 -> 2 bintang; dengan penalti banjir 1 -> 1 bintang.
     *
     * @param  array<string, ?float>  $jarak  grup => meter (null = tidak ada dalam jangkauan)
     * @param  list<?int>  $khusus
     */
    public function bintangGabungan(array $jarak, array $khusus = [], int $penalti = 0): ?int
    {
        // Kebutuhan yang tidak ditemukan (null) dihitung 0 bintang, bukan diabaikan.
        $nilai = array_map(fn ($m) => $this->bintangJarak($m) ?? 0, array_values($jarak));
        foreach ($khusus as $b) {
            if ($b !== null) {
                $nilai[] = $b;
            }
        }
        if (! $nilai) {
            return null;
        }

        return max(0, (int) round(array_sum($nilai) / count($nilai)) - $penalti);
    }

    /** [RUMUS] [SUBPREF] Investor: nilai zona RDTR di titik (null = di luar cakupan RDTR DKI). Tabel nilai: ZONA_INVESTOR. */
    public function bintangZona(?string $zona): ?int
    {
        if ($zona === null || $zona === '') {
            return null;
        }

        return self::ZONA_INVESTOR[$zona] ?? 0;
    }

    /**
     * [RUMUS] [SUBPREF] Investor: KLB makin tinggi makin besar potensi bangunan (null = tidak ada data).
     * KLB >= 3,5 -> 3; >= 2,0 -> 2; >= 1,0 -> 1; di bawahnya 0.
     */
    public function bintangKlb(?float $klb): ?int
    {
        return match (true) {
            $klb === null => null,
            $klb >= 3.5 => 3,
            $klb >= 2.0 => 2,
            $klb >= 1.0 => 1,
            default => 0,
        };
    }

    /**
     * Kalimat kesimpulan titik untuk persona baru atau subpreferensi pilihan: menyebut tiap kebutuhan terdekat.
     * [FR-17] [SUBPREF] Dipanggil InspectController::titikSub().
     *
     * @param  list<array{label: string, nama?: ?string, meter: ?int}>  $rincian
     * @param  list<string>  $tambahan  frasa komponen khusus, mis. "zona Perumahan (RDTR DKI 2022)"
     */
    public function kesimpulanRincian(string $persona, int $bintang, array $rincian, array $tambahan = []): string
    {
        $bintang = max(0, min(3, $bintang));
        $bagian = array_map(
            fn ($r) => $r['meter'] === null
                ? "belum ada {$r['label']} dalam jangkauan"
                : "{$r['label']} terdekat".(! empty($r['nama']) ? " ({$r['nama']})" : '').' '.self::jarakTeks($r['meter']),
            $rincian,
        );
        $bagian = array_merge($bagian, $tambahan);
        $kalimat = 'Buat gaya hidup '.self::LABEL[$persona].': '.self::INTI[$bintang]
            .($bagian ? ' karena '.self::gabungFrasa($bagian) : '').'.';

        return $bintang <= 1 ? $kalimat.' Pertimbangkan lokasi lain.' : $kalimat;
    }

    /**
     * Skor halus 0-1 untuk peringkat Top 3 (persona baru/subpreferensi pilihan) dari metrik wilayah yang sudah
     * dihitung seeder: tiap kebutuhan = 1 - jarak terdekat/5 km, item satu grup diambil yang terdekat; komponen
     * khusus (udara, zona, KLB) ikut dirata-rata bila datanya ada. Logika murni.
     *
     * [RUMUS] [FR-06] [SUBPREF] Dipanggil SearchController. Contoh: SD 1 km -> 1 - 1000/5000 = 0,8;
     * kebutuhan yang tidak ada datanya bernilai 0. Pengecualian: "udara" tetap ikut dirata-rata walau kelas udara
     * kosong (bernilai 0), sedangkan zona dan KLB hanya ikut bila datanya ada (di luar DKI dilewati).
     *
     * @param  array<string, float|int>  $dSub  "persona.kunci" => meter dari pusat wilayah
     */
    public function skorCariSub(string $persona, array $sub, array $dSub, ?string $udara = null, ?string $zona = null, ?float $klb = null): float
    {
        $grup = [];
        foreach ($sub as $k) {
            $g = self::SUB[$persona][$k][0] ?? null;
            if ($g !== null) {
                $m = $dSub["{$persona}.{$k}"] ?? null;
                // Dalam satu grup, ambil jarak terkecil (cukup salah satu item terdekat).
                $grup[$g] = $m === null ? ($grup[$g] ?? null) : min($grup[$g] ?? INF, (float) $m);
            }
        }
        $nilai = array_map(fn ($m) => $m === null ? 0.0 : max(0.0, 1 - $m / 5000), array_values($grup));
        if (in_array('udara', $sub, true)) {
            $nilai[] = (self::UDARA[$udara ?? ''] ?? 0) / 3;
        }
        if (in_array('zona', $sub, true) && ($b = $this->bintangZona($zona)) !== null) {
            $nilai[] = $b / 3;
        }
        if (in_array('kdb_klb', $sub, true) && ($b = $this->bintangKlb($klb)) !== null) {
            $nilai[] = $b / 3;
        }

        return $nilai ? array_sum($nilai) / count($nilai) : 0.0;
    }

    // ===== [BAGIAN] Utilitas teks =====

    /** "a, b dan c". */
    public static function gabungFrasa(array $bagian): string
    {
        if (count($bagian) <= 1) {
            return (string) ($bagian[0] ?? '');
        }
        $akhir = array_pop($bagian);

        return implode(', ', $bagian).' dan '.$akhir;
    }

    /** "450 m" atau "2,1 km". */
    public static function jarakTeks(int|float $meter): string
    {
        return $meter < 1000 ? (int) (round($meter / 10) * 10).' m' : number_format($meter / 1000, 1, ',', '.').' km';
    }

    /** [FR-17] Kalimat centang wilayah/area: "Cocok untuk gaya hidup Zen." atau "Belum cocok untuk ...". */
    public function kesimpulanWilayah(string $persona, bool $cocok): string
    {
        return ($cocok ? 'Cocok' : 'Belum cocok').' untuk gaya hidup '.self::LABEL[$persona].'.';
    }
}
