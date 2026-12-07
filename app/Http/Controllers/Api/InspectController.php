<?php

/*
 * =====================================================================================================
 * InspectController — Point Inspector / Detail Lokasi  [FR-08] [FR-09] [FR-17] [API] GET /api/inspect
 * =====================================================================================================
 * Peran: menilai SATU lokasi untuk persona yang dipilih pengguna. Ada tiga bentuk masukan:
 *   1. Titik   (?lat=&lng=[&mode=&minutes=])  -> skor BINTANG 0-3 per persona + isochrone jangkauan.
 *   2. Wilayah (?wilayah_id=)                 -> CENTANG cocok/belum per persona (aturan 2,5 km, TBD-09).
 *   3. Area    (?area=lng,lat;lng,lat;...)    -> poligon gambar pengguna, dinilai seperti wilayah.
 * Parameter bersama: persona[] (persona sesi klien) dan sub[] ("persona.kunci", subpreferensi fase 6).
 *
 * [ALUR] Klik peta / klik kelurahan / gambar area di Peta.tsx -> resources/js/lib/api.ts
 *        (inspect / wilayah / area) -> rute routes/api.php -> __invoke() di sini
 *        -> PersonaScoring (rumus bintang, kalimat) + query PostGIS ke tabel `wilayah` & `fitur_peta`
 *        -> JSON (stars/match, fakta, kesimpulan, isochrone, zonasi) -> panel Detail Lokasi di klien.
 *
 * [BR-6] Persona hanya dibaca dari query string tiap permintaan; tidak ada yang disimpan di server.
 * Konstanta FASILITAS dan SYARAT juga dipakai LahanController (Uji Lahan, FR-23).
 *
 * Daftar isi:
 *   - __invoke()                 : pintu masuk, memilih titik / wilayah / area
 *   - titik()                    : penilaian titik (bintang), banjir, zonasi, ringkasan layer
 *   - titikSub(), terdekatSyarat(): penilaian titik untuk persona baru / subpreferensi  [SUBPREF]
 *   - kawasanSub()               : penilaian wilayah/area untuk persona baru / subpreferensi  [SUBPREF]
 *   - hitungIsochrone(), bangunPoligonBatasJalan(): poligon jangkauan waktu tempuh (Valhalla + PostGIS)
 *   - terdekatDalamIsochrone()   : fasilitas terdekat di dalam isochrone
 *   - luarCakupan(), teksZonasi(): respons titik di luar Jabodetabek, teks zonasi RDTR
 *   - wilayah(), area()          : penilaian kelurahan dan area gambar (centang)
 *   - namaFasilitas(), format()  : perapian nama dan jarak untuk kalimat
 *
 * Konvensi spasial: semua geometri disimpan SRID 4326 (derajat). Jarak dalam METER dihitung dengan
 * cast ke ::geography; operator KNN `<->` (memakai indeks GIST) hanya untuk MENGURUTKAN yang terdekat.
 */

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\AreaPoligon;
use App\Services\PersonaScoring;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use InvalidArgumentException;
use Throwable;

/**
 * GET /api/inspect (FR-08, FR-09, FR-17, T-056). Titik: bintang; wilayah dan area gambar: centang (SRS v1.2 BR 10).
 * Titik menggunakan poligon jangkauan waktu tempuh (Valhalla /expansion + PostGIS morphological closing)
 * agar area utuh tanpa lubang blok dan garis batas luarnya mengikuti lekukan jaringan jalan.
 * Area (`area=lng,lat;...`, alat Area di bilah alat, 13 Nov 2026) memakai aturan cocok yang sama dengan wilayah.
 */
class InspectController extends Controller
{
    // ===== [BAGIAN] Konstanta: layanan isochrone, fasilitas persona, kategori bukan hunian =====

    // Server publik Valhalla (FOSSGIS). /expansion = ruas jalan terjangkau; /isochrone = poligon jadi (cadangan).
    private const VALHALLA_EXPANSION = 'https://valhalla1.openstreetmap.de/expansion';
    private const VALHALLA_ISOCHRONE = 'https://valhalla1.openstreetmap.de/isochrone';

    /**
     * [FR-09] Fasilitas utama tiap persona: jenis di tabel fitur_peta.
     * Jarak ke fasilitas inilah yang diubah jadi bintang oleh PersonaScoring::bintangJarak().
     * Juga dipakai LahanController (InspectController::FASILITAS).
     */
    public const FASILITAS = [
        'commuter' => ['stasiun'],
        'driver' => ['tol'],
        'social_vibe' => ['poi'],
        'zen' => ['rth'],
    ];

    /**
     * Ruang hijau untuk Zen: taman, hutan kota, lapangan seluas minimal 1.000 m² (luas_m2 dihitung DataNyataSeeder);
     * makam dan lapangan golf tidak dihitung (T-038).
     * Berupa potongan SQL "AND ..." yang ditempel ke WHERE; untuk query dengan alias tabel `f`,
     * pemanggil mengganti 'atribut' menjadi 'f.atribut' lewat str_replace.
     */
    public const SYARAT = [
        'zen' => "AND coalesce(atribut->>'kategori', '') NOT IN ('cemetery', 'golf_course') AND coalesce((atribut->>'luas_m2')::float, 0) >= 1000",
    ];

    /** Kategori area bukan hunian (OSM) dan zona RDTR yang bukan tempat tinggal. */
    private const BUKAN_HUNIAN = [
        'bandara' => 'bandara',
        'jalan_tol' => 'badan jalan tol',
        'makam' => 'makam',
        'militer' => 'kawasan militer',
        'perairan' => 'perairan',
    ];

    /** Zona RDTR DKI 2022 yang bukan tempat tinggal; titik di zona ini diberi `catatan` peringatan. */
    private const ZONA_BUKAN_HUNIAN = [
        'Zona Badan Air',
        'Zona Pertahanan dan Keamanan',
        'Zona Transportasi',
        'Zona Hutan Lindung',
        'Zona Ekosistem Mangrove',
        'Zona Pembangkit Tenaga Listrik',
        'Zona Perlindungan Setempat',
        'Zona Konservasi',
    ];

    /** Arti tiga tingkat tampilan bahaya banjir (indeks InaRISK, dari bentuk lahan; bukan peluang atau riwayat). */
    public const TINGKAT_BANJIR = [
        1 => 'Cukup rawan tergenang',
        2 => 'Rawan tergenang',
        3 => 'Sangat rawan tergenang',
    ];

    /** Pesan untuk titik di luar batas kelurahan Jabodetabek. */
    public const LUAR_CAKUPAN = 'Di luar cakupan NalarRuang (Jabodetabek)';

    /** @var array<string, list<string>> subpreferensi terpilih per persona [SUBPREF] */
    private array $sub = [];

    /** PersonaScoring disuntik otomatis oleh service container Laravel. */
    public function __construct(private PersonaScoring $skor)
    {
    }

    // ===== [BAGIAN] Pintu masuk: memilih mode titik / wilayah / area =====

    /**
     * [API] GET /api/inspect — pintu masuk tunggal (controller satu aksi).
     * Urutan prioritas: `area` > `wilayah_id` > titik (`lat`,`lng`).
     * Untuk titik, moda isochrone bawaan = 'auto' bila persona hanya Driver, selain itu 'pedestrian';
     * waktu bawaan 10 menit (dibatasi 1-60 oleh validasi).
     */
    public function __invoke(Request $request): JsonResponse
    {
        // [BR-6] Persona datang dari query klien tiap permintaan; disaring ke daftar resmi, tidak disimpan.
        $persona = array_values(array_intersect((array) $request->query('persona', []), PersonaScoring::PERSONA));
        // Subpreferensi (fase 6, opsional): "persona.kunci"; tanpa ini persona lama dinilai persis seperti dulu.
        $this->sub = PersonaScoring::subTerpilih(array_map('strval', (array) $request->query('sub', [])));

        if ($request->filled('area')) {
            return $this->area((string) $request->query('area'), $persona);
        }

        if ($request->filled('wilayah_id')) {
            return $this->wilayah((int) $request->query('wilayah_id'), $persona);
        }

        $request->validate([
            'lat' => 'required|numeric|between:-90,90',
            'lng' => 'required|numeric|between:-180,180',
            'mode' => 'nullable|in:pedestrian,bicycle,auto',
            'minutes' => 'nullable|integer|min:1|max:60',
        ]);

        $defaultMode = $persona === ['driver'] ? 'auto' : 'pedestrian';
        $mode = (string) $request->query('mode', $defaultMode);
        $minutes = (int) $request->query('minutes', 10);

        return $this->titik(
            (float) $request->query('lat'),
            (float) $request->query('lng'),
            $persona,
            $mode,
            $minutes,
        );
    }

    // ===== [BAGIAN] Penilaian TITIK (bintang 0-3) =====

    /**
     * [FR-08] [FR-09] [FR-17] Penilaian satu titik: bintang per persona, isochrone, banjir, genangan, zonasi,
     * ringkasan layer, dan kalimat kesimpulan.
     *
     * @param  list<string>  $persona  persona sesi (hanya menentukan kalimat `kesimpulan`; `stars` dihitung untuk semua)
     * @param  string  $mode  moda Valhalla: pedestrian | bicycle | auto
     * @param  int  $minutes  batas waktu tempuh isochrone (menit)
     */
    private function titik(float $lat, float $lng, array $persona, string $mode = 'pedestrian', int $minutes = 10): JsonResponse
    {
        // Potongan SQL titik klik; urutan bind selalu (lng, lat) karena ST_MakePoint(x, y) = (bujur, lintang).
        $titik = 'ST_SetSRID(ST_MakePoint(?, ?), 4326)';
        // [POSTGIS] Kelurahan yang memuat titik (ST_Contains, indeks GIST wilayah). Tidak ada = di luar Jabodetabek.
        $wilayah = DB::selectOne(
            "SELECT id, nama, kecamatan, kota, kualitas_udara, (atribut->>'pm25')::float AS pm25 FROM wilayah WHERE ST_Contains(geom, {$titik}) LIMIT 1",
            [$lng, $lat],
        );
        if (! $wilayah) {
            return $this->luarCakupan($lat, $lng);
        }

        // Ambil poligon jangkauan jalan yang garis tepinya mengikuti ruas jalan terluar
        $isochrone = $this->hitungIsochrone($lat, $lng, $mode, $minutes);
        $isoGeomJson = isset($isochrone['features'][0]['geometry'])
            ? json_encode($isochrone['features'][0]['geometry'])
            : null;

        // Fasilitas utama terdekat per persona SRS (stasiun, tol, POI, RTH) yang terjangkau di dalam isochrone.
        // Catatan: selama isochrone berhasil dibuat, fasilitas di LUAR poligon tidak dihitung sama sekali (meter = null
        // -> bintang null, bukan 0). Contoh: isochrone jalan kaki 10 mnt; stasiun 3 km tidak masuk, jadi tidak dapat 1 bintang.
        // Jarak garis lurus tanpa batas hanya dipakai bila isochrone gagal [CADANGAN] (lihat terdekatDalamIsochrone).
        $jarak = [];
        $terdekat = [];
        foreach (self::FASILITAS as $p => $jenis) {
            $baris = $this->terdekatDalamIsochrone($jenis, $lat, $lng, $isoGeomJson, self::SYARAT[$p] ?? '');
            $jarak[$p] = $baris?->meter;
            $terdekat[$p] = $baris;
        }

        // [RUMUS] [FR-09] Bintang: <=1,2 km = 3, <=2,5 km = 2, <=5 km = 1, lebih = 0 (PersonaScoring::AMBANG).
        // Zen memakai kualitas udara kelurahan dikurangi penalti jarak taman (bintangZen).
        $skor = [
            'commuter' => $this->skor->bintangJarak($jarak['commuter']),
            'driver' => $this->skor->bintangJarak($jarak['driver']),
            'social_vibe' => $this->skor->bintangJarak($jarak['social_vibe']),
            'zen' => $this->skor->bintangZen($wilayah?->kualitas_udara, $jarak['zen']),
        ];

        // [POSTGIS] [FR-08] Kelas bahaya banjir resmi InaRISK (data layer Historis & Risiko) di titik; bila poligon bertumpuk, ambil kelas terberat.
        $banjir = DB::selectOne(
            "SELECT atribut->>'kelas' AS kelas FROM fitur_peta WHERE jenis = 'banjir' AND ST_Contains(geom, {$titik})
             ORDER BY CASE atribut->>'kelas' WHEN 'tinggi' THEN 0 WHEN 'sedang' THEN 1 ELSE 2 END LIMIT 1",
            [$lng, $lat],
        );

        // Tingkat tampilan peta (indeks >= 0,50); kelas perhitungan di atas tetap kelas resmi InaRISK.
        $banjirTampil = DB::selectOne(
            "SELECT (atribut->>'tingkat')::int AS tingkat, atribut->>'indeks' AS indeks FROM fitur_peta
             WHERE jenis = 'banjir_tampil' AND ST_Contains(geom, {$titik}) ORDER BY (atribut->>'tingkat')::int DESC LIMIT 1",
            [$lng, $lat],
        );

        // [POSTGIS] Genangan nyata banjir 1 Jan 2020 (BNPB) dalam radius 100 m; cast ::geography agar satuannya meter.
        $genangan = (bool) DB::selectOne(
            "SELECT 1 AS ada FROM fitur_peta WHERE jenis = 'genangan' AND ST_DWithin(geom::geography, {$titik}::geography, 100) LIMIT 1",
            [$lng, $lat],
        );

        // [POSTGIS] [FR-08] Zona RDTR DKI 2022 beserta KDB/KLB di titik (hanya ada untuk DKI Jakarta).
        // Dipakai kartu Detail Lokasi, `catatan` zona bukan hunian, dan subpreferensi Investor zona/kdb_klb [SUBPREF].
        $zonasi = DB::selectOne(
            "SELECT atribut->>'zona' AS zona, atribut->>'kode_subzona' AS subzona, nama, (atribut->>'kdb')::float AS kdb, (atribut->>'klb')::float AS klb
             FROM fitur_peta WHERE layer_id = 'zonasi' AND ST_Intersects(geom, {$titik}) LIMIT 1",
            [$lng, $lat],
        );

        // [POSTGIS] Area bukan hunian OSM (bandara, tol, makam, militer, perairan); bila bertumpuk ambil yang terkecil.
        $bukanHunian = DB::selectOne(
            "SELECT atribut->>'kategori' AS kategori, nama FROM fitur_peta WHERE layer_id = 'non_hunian' AND ST_Intersects(geom, {$titik})
             ORDER BY ST_Area(geom) LIMIT 1",
            [$lng, $lat],
        );

        // [POSTGIS] Nama permukiman/perumahan terdekat dalam 400 m (ST_DWithin geography = meter),
        // diurutkan dengan KNN `<->` (indeks GIST). Dipakai sebagai judul kartu; cadangannya "Kel. <nama>".
        $permukiman = DB::selectOne(
            "SELECT nama FROM fitur_peta WHERE layer_id = 'permukiman' AND nama IS NOT NULL
             AND ST_DWithin(geom::geography, {$titik}::geography, 400)
             ORDER BY geom <-> {$titik} LIMIT 1",
            [$lng, $lat, $lng, $lat],
        );

        // Hitung jumlah kafe/restoran (POI) yang benar-benar terjangkau di dalam area isochrone
        // [POSTGIS] ST_Intersects dengan poligon isochrone (GeoJSON -> geometri 4326, dirapikan ST_MakeValid).
        // [CADANGAN] Tanpa isochrone (Valhalla gagal): hitung POI dalam radius 1 km garis lurus.
        $poiSekitar = $isoGeomJson
            ? (int) DB::selectOne(
                "SELECT count(*) AS n FROM fitur_peta WHERE jenis = 'poi' AND ST_Intersects(geom, ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(?), 4326)))",
                [$isoGeomJson],
            )->n
            : (int) DB::selectOne(
                "SELECT count(*) AS n FROM fitur_peta WHERE jenis = 'poi' AND ST_DWithin(geom::geography, {$titik}::geography, 1000)",
                [$lng, $lat],
            )->n;

        // Fakta untuk kalimat kesimpulan yang lebih rinci (T-033); disusun ulang di klien saat persona berganti.
        $fakta = [];
        foreach ($terdekat as $p => $baris) {
            $fakta[$p] = $baris ? ['nama' => $this->namaFasilitas($p, $baris->nama), 'meter' => (int) round($baris->meter)] : null;
        }
        if ($fakta['social_vibe']) {
            $fakta['social_vibe']['jumlah_1km'] = $poiSekitar;
            $fakta['social_vibe']['jumlah_isochrone'] = $poiSekitar;
        }
        if ($fakta['zen']) {
            $fakta['zen']['kualitas_udara'] = $wilayah->kualitas_udara;
            $fakta['zen']['pm25'] = $wilayah->pm25 === null ? null : (float) $wilayah->pm25;
            $fakta['zen']['banjir'] = $banjir?->kelas;
            $fakta['zen']['genangan_2020'] = $genangan;
        }

        // Persona baru dan subpreferensi pilihan (fase 6): rata-rata tiap kebutuhan, ditambah komponen khusus.
        $kalimatSub = [];
        foreach (PersonaScoring::PERSONA as $p) {
            if (PersonaScoring::caraLama($p, $this->sub[$p])) {
                continue;
            }
            [$skor[$p], $fakta[$p], $kalimatSub[$p], $jarak[$p]] = $this->titikSub($p, $lat, $lng, $isoGeomJson, $wilayah, $banjir?->kelas, $genangan, $zonasi);
        }

        // [FR-17] Ringkasan layer: baris-baris singkat (stasiun, tol, kafe, banjir, genangan, zona) di kartu Detail Lokasi.
        $labelModa = match ($mode) {
            'auto' => 'berkendara',
            'bicycle' => 'bersepeda',
            default => 'jalan kaki',
        };

        $ringkasan = [];
        if ($terdekat['commuter']) {
            $ringkasan[] = ['jenis' => 'stasiun', 'teks' => 'Stasiun '.($terdekat['commuter']->nama ?: '').', '.$this->format($terdekat['commuter']->meter)." (jangkauan {$minutes} mnt {$labelModa})"];
        }
        if ($terdekat['driver']) {
            $nama = $fakta['driver']['nama'] ?? '';
            $ringkasan[] = ['jenis' => 'tol', 'teks' => ($nama !== '' ? "Gerbang Tol {$nama}, " : 'Gerbang tol terdekat ').$this->format($terdekat['driver']->meter)." (jangkauan {$minutes} mnt {$labelModa})"];
        }
        if ($terdekat['social_vibe']) {
            $ringkasan[] = ['jenis' => 'hijau', 'teks' => 'Kafe atau restoran terdekat '.$this->format($terdekat['social_vibe']->meter)." ({$poiSekitar} tempat dalam {$minutes} mnt {$labelModa})"];
        }
        $ringkasan[] = $banjirTampil
            ? ['jenis' => 'banjir-'.$banjirTampil->tingkat, 'teks' => self::TINGKAT_BANJIR[$banjirTampil->tingkat].' (indeks bahaya InaRISK '.$banjirTampil->indeks.')']
            : ['jenis' => 'banjir', 'teks' => 'Indeks bahaya banjir InaRISK di bawah 0,50'];
        if ($genangan) {
            $ringkasan[] = ['jenis' => 'genangan', 'teks' => 'Tergenang saat banjir 1 Januari 2020 (BNPB)'];
        }
        if ($zonasi?->zona) {
            $ringkasan[] = ['jenis' => 'legal', 'teks' => $this->teksZonasi($zonasi)];
        }

        // Peringatan bila titik jatuh di area bukan hunian (OSM) atau zona RDTR bukan hunian.
        $catatan = null;
        if ($bukanHunian) {
            $catatan = 'Titik ini berada di '.self::BUKAN_HUNIAN[$bukanHunian->kategori].($bukanHunian->nama ? " ({$bukanHunian->nama})" : '').', bukan kawasan hunian.';
        } elseif ($zonasi && in_array($zonasi->zona, self::ZONA_BUKAN_HUNIAN, true)) {
            $catatan = "Titik ini berada di {$zonasi->zona} menurut RDTR DKI 2022, bukan kawasan hunian.";
        }

        // Bentuk respons titik mengikuti tipe InspectResponse di resources/js/types (kontrak docs/SISTEM.md bagian 2).
        // `kesimpulan` hanya untuk persona sesi; `data_tidak_lengkap` = ada skor persona SRS yang null.
        return response()->json([
            'jenis_geometri' => 'titik',
            'nama' => $permukiman->nama ?? 'Kel. '.$wilayah->nama,
            'wilayah' => trim(implode(', ', array_filter([$wilayah->kecamatan ? 'Kec. '.$wilayah->kecamatan : null, $wilayah->kota]))),
            'wilayah_id' => $wilayah->id,
            'lat' => $lat,
            'lng' => $lng,
            'isochrone_meta' => [
                'mode' => $mode,
                'minutes' => $minutes,
                'aktif' => $isochrone !== null,
            ],
            'isochrone' => $isochrone,
            'stars' => $skor,
            'jarak_meter' => array_map(fn ($m) => $m === null ? null : (int) round($m), $jarak),
            'ringkasan_layer' => $ringkasan,
            'fakta' => $fakta,
            'kesimpulan' => array_values(array_filter(array_map(
                fn ($p) => $skor[$p] === null ? null : ($kalimatSub[$p] ?? $this->skor->kesimpulanTitik($p, $skor[$p], $fakta[$p])),
                $persona,
            ))),
            'data_tidak_lengkap' => in_array(null, array_intersect_key($skor, array_flip(PersonaScoring::PERSONA_SRS)), true),
            'zonasi' => $zonasi?->zona ? [
                'zona' => $zonasi->zona,
                'subzona' => $zonasi->subzona,
                'kdb' => $zonasi->kdb === null ? null : (float) $zonasi->kdb,
                'klb' => $zonasi->klb === null ? null : (float) $zonasi->klb,
                'sumber' => 'RDTR DKI 2022',
            ] : null,
            'catatan' => $catatan,
        ]);
    }

    // ===== [BAGIAN] Persona baru & subpreferensi (fase 6) =====

    /**
     * [FR-09] [SUBPREF] Bintang, fakta, dan kalimat satu persona dari subpreferensinya. Tiap kebutuhan jarak = fasilitas terdekat di
     * dalam jangkauan isochrone; bila tidak ada di dalamnya, yang terdekat secara garis lurus (bintangnya ikut turun).
     *
     * @return array{0: ?int, 1: ?array, 2: ?string, 3: ?float}
     */
    private function titikSub(string $p, float $lat, float $lng, ?string $iso, object $wilayah, ?string $banjir, bool $genangan, ?object $zonasi): array
    {
        $sub = $this->sub[$p];
        $jarak = [];
        $rincian = [];
        // Satu grup = satu kebutuhan (mis. "transit", "ibadah"); syarat SQL-nya dari PersonaScoring::SUB.
        foreach (PersonaScoring::grupJarak($p, $sub) as $g => $syarat) {
            $b = $this->terdekatSyarat($syarat, $lat, $lng, $iso);
            $jarak[$g] = $b?->meter;
            $rincian[] = [
                'grup' => $g,
                'label' => PersonaScoring::labelGrup($p, $g, $sub),
                'nama' => $b ? $this->namaFasilitas($p, $b->nama) : null,
                'meter' => $b ? (int) round($b->meter) : null,
            ];
        }

        // Komponen khusus (bukan jarak): $khusus = bintang tambahan yang ikut dirata-rata (udara, zona, KLB);
        // $penalti = pengurang bintang (banjir, ganjil-genap); $tambahan = frasa untuk kalimat kesimpulan.
        $khusus = [];
        $tambahan = [];
        $penalti = 0;
        $fakta = ['rincian' => $rincian];
        if (in_array('udara', $sub, true)) {
            $khusus[] = PersonaScoring::UDARA[$wilayah->kualitas_udara ?? ''] ?? null;
            $fakta['kualitas_udara'] = $wilayah->kualitas_udara;
            $fakta['pm25'] = $wilayah->pm25 === null ? null : (float) $wilayah->pm25;
            $tambahan[] = 'kualitas udara '.(PersonaScoring::LABEL_UDARA[$wilayah->kualitas_udara ?? ''] ?? 'belum diketahui');
        }
        if (in_array('bebas_banjir', $sub, true)) {
            $fakta['banjir'] = $banjir;
            $fakta['genangan_2020'] = $genangan;
            // [RUMUS] Rawan = kelas InaRISK sedang/tinggi ATAU pernah tergenang 2020 -> bintang dikurangi 1.
            $rawan = in_array($banjir, ['sedang', 'tinggi'], true) || $genangan;
            $penalti += $rawan ? 1 : 0;
            $tambahan[] = $rawan ? 'lokasi ini rawan atau pernah tergenang banjir' : 'tidak berada di area rawan banjir';
        }
        if (in_array('hindari_gg', $sub, true)) {
            // [POSTGIS] [RUMUS] Driver: ada ruas ganjil-genap dalam 300 m (geography, meter) -> bintang dikurangi 1.
            $gg = DB::selectOne(
                "SELECT nama FROM fitur_peta WHERE jenis = 'ganjil_genap' AND ST_DWithin(geom::geography, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography, 300) LIMIT 1",
                [$lng, $lat],
            );
            $fakta['ganjil_genap'] = $gg ? ($gg->nama ?: '') : null;
            $penalti += $gg ? 1 : 0;
            $tambahan[] = $gg ? 'dekat ruas ganjil-genap'.($gg->nama ? " {$gg->nama}" : '') : 'jauh dari ruas ganjil-genap';
        }
        if (in_array('zona', $sub, true)) {
            $khusus[] = $this->skor->bintangZona($zonasi?->zona);
            $fakta['zona'] = $zonasi?->zona;
            $tambahan[] = $zonasi?->zona ? "berada di {$zonasi->zona} (RDTR DKI 2022)" : 'zona RDTR belum tersedia di sini (baru DKI Jakarta)';
        }
        if (in_array('kdb_klb', $sub, true)) {
            $klb = $zonasi?->klb === null ? null : (float) $zonasi->klb;
            $khusus[] = $this->skor->bintangKlb($klb);
            $fakta['kdb'] = $zonasi?->kdb === null ? null : (float) $zonasi->kdb;
            $fakta['klb'] = $klb;
            if ($klb !== null) {
                $tambahan[] = 'KLB '.rtrim(rtrim(number_format($klb, 1, ',', ''), '0'), ',');
            }
        }

        // [RUMUS] Rata-rata bintang semua kebutuhan + komponen khusus, dibulatkan, lalu dikurangi penalti.
        $bintang = $this->skor->bintangGabungan($jarak, $khusus, $penalti);
        // Kebutuhan pertama dijadikan "fasilitas utama" agar bentuk `fakta` sama dengan persona lama.
        $utama = $rincian[0] ?? null;
        $fakta['nama'] = $utama['nama'] ?? '';
        $fakta['meter'] = $utama['meter'] ?? 0;
        $kalimat = $bintang === null ? null : $this->skor->kesimpulanRincian($p, $bintang, $rincian, $tambahan);

        return [$bintang, $fakta, $kalimat, $utama['meter'] ?? null];
    }

    /**
     * [SUBPREF] Fasilitas terdekat yang memenuhi syarat: di dalam isochrone lebih dulu, selain itu yang terdekat (maks. 10 km).
     *
     * @param  string  $syarat  potongan WHERE dari PersonaScoring::grupJarak()
     * @param  ?string  $iso  geometri isochrone (GeoJSON) atau null bila Valhalla gagal
     * @return ?object  {nama, meter} atau null bila tidak ada dalam 10 km
     */
    private function terdekatSyarat(string $syarat, float $lat, float $lng, ?string $iso): ?object
    {
        if ($iso !== null) {
            // [POSTGIS] Kandidat di dalam poligon isochrone, diurutkan KNN `<->`; jarak dilaporkan dalam meter (geography).
            $b = DB::selectOne(
                "SELECT nama, ST_Distance(geom::geography, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography) AS meter
                 FROM fitur_peta WHERE {$syarat} AND ST_Intersects(geom, ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(?), 4326)))
                 ORDER BY geom <-> ST_SetSRID(ST_MakePoint(?, ?), 4326) LIMIT 1",
                [$lng, $lat, $iso, $lng, $lat],
            );
            if ($b) {
                return $b;
            }
        }
        // [CADANGAN] Tidak ada di dalam isochrone (atau tanpa isochrone): terdekat garis lurus, dibatasi 10 km di bawah.
        $b = DB::selectOne(
            "SELECT nama, ST_Distance(geom::geography, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography) AS meter
             FROM fitur_peta WHERE {$syarat} ORDER BY geom <-> ST_SetSRID(ST_MakePoint(?, ?), 4326) LIMIT 1",
            [$lng, $lat, $lng, $lat],
        );

        return $b && $b->meter <= 10000 ? $b : null;
    }

    /**
     * Wilayah/area untuk persona baru atau subpreferensi pilihan: cocok bila setiap kebutuhan ada di dalam kawasan
     * atau paling jauh 2,5 km dari batasnya (aturan TBD-09 yang sama), ditambah syarat udara/banjir/zona bila dipilih.
     *
     * [FR-09] [SUBPREF] Dipanggil wilayah() dan area().
     *
     * @param  string  $sumber  subkueri FROM yang menghasilkan kolom `g` dengan alias `a`
     * @param  array  $ikat  nilai bind untuk tanda `?` di $sumber (id wilayah atau GeoJSON area)
     * @param  float  $porsiBanjir  porsi luas kawasan yang rawan banjir (0-1)
     * @return array{cocok: bool, jumlah: int, terdekat: ?array, rincian: list<array>}
     */
    private function kawasanSub(string $p, string $sumber, array $ikat, ?string $udara, float $porsiBanjir): array
    {
        $sub = $this->sub[$p];
        $cocok = true;
        $jumlah = 0;
        $rincian = [];
        $terjauh = null;
        foreach (PersonaScoring::grupJarak($p, $sub, 'f.') as $g => $syarat) {
            // [POSTGIS] Jumlah fasilitas di dalam kawasan (ST_Intersects), lalu yang terdekat dari batas kawasan
            // (ST_Distance geography = meter; 0 bila di dalam), diurutkan KNN `<->`.
            $n = (int) DB::selectOne("SELECT count(*) AS n FROM fitur_peta f, {$sumber} WHERE {$syarat} AND ST_Intersects(f.geom, a.g)", $ikat)->n;
            $b = DB::selectOne(
                "SELECT f.nama, ST_Distance(f.geom::geography, a.g::geography) AS meter FROM fitur_peta f, {$sumber}
                 WHERE {$syarat} ORDER BY f.geom <-> a.g LIMIT 1",
                $ikat,
            );
            $meter = $b ? (int) round($b->meter) : null;
            $jumlah += $n;
            // [RUMUS] Cocok hanya bila SEMUA kebutuhan paling jauh 2,5 km dari batas kawasan (BATAS_WILAYAH).
            $cocok = $cocok && $meter !== null && $meter <= PersonaScoring::BATAS_WILAYAH;
            $baris = ['grup' => $g, 'label' => PersonaScoring::labelGrup($p, $g, $sub), 'nama' => $b ? $this->namaFasilitas($p, $b->nama) : null, 'meter' => $meter, 'jumlah' => $n];
            $rincian[] = $baris;
            // Kebutuhan yang paling jauh disimpan sebagai `terdekat` (penentu cocok/tidak); null dianggap terjauh.
            if ($terjauh === null || ($meter ?? PHP_INT_MAX) > ($terjauh['meter'] ?? PHP_INT_MAX)) {
                $terjauh = $baris;
            }
        }
        if (in_array('udara', $sub, true)) {
            $cocok = $cocok && in_array($udara, ['sehat', 'kurang_sehat'], true);
        }
        if (in_array('bebas_banjir', $sub, true)) {
            // [RUMUS] Bebas banjir: kurang dari 25% luas kawasan yang rawan/pernah tergenang.
            $cocok = $cocok && $porsiBanjir < 0.25;
        }

        return [
            'cocok' => $cocok,
            'jumlah' => $jumlah,
            'terdekat' => $terjauh && $terjauh['meter'] !== null ? ['nama' => (string) $terjauh['nama'], 'meter' => $terjauh['meter']] : null,
            'rincian' => $rincian,
        ];
    }

    // ===== [BAGIAN] Isochrone (jangkauan waktu tempuh) & fasilitas terdekat =====

    /**
     * [FR-08] Mengambil ruas-ruas jalan terjangkau dari Valhalla /expansion (action=isochrone),
     * lalu membentuk satu poligon solid yang garis batas luarnya mengikuti ruas jalan terluar.
     *
     * @return ?array  FeatureCollection GeoJSON berisi satu poligon, atau null bila semua layanan gagal
     */
    private function hitungIsochrone(float $lat, float $lng, string $mode, int $minutes): ?array
    {
        // Cache 1 hari per (lat, lng dibulatkan 4 desimal ~11 m, moda, menit) agar server publik tidak dipanggil berulang.
        $kunci = sprintf('isochrone_boundary_v3:%.4f:%.4f:%s:%d', $lat, $lng, $mode, $minutes);

        return Cache::remember($kunci, now()->addDay(), function () use ($lat, $lng, $mode, $minutes) {
            // Parameter morphological closing (dalam meter, EPSG:3857):
            // expand menyatukan jarak antarjalan dalam blok; shrink menarik kembali tepi poligon agar menempel pada jalan terluar.
            $expandMeter = $mode === 'auto' ? 70 : 48;
            $shrinkMeter = $mode === 'auto' ? -38 : -26;

            // Percobaan 1: /expansion (timeout 12 dtk) -> ruas jalan -> poligon dibangun di PostGIS.
            try {
                $r = Http::timeout(12)
                    ->withHeaders(['User-Agent' => 'NalarRuang/0.1 (proyek mahasiswa IPB)'])
                    ->post(self::VALHALLA_EXPANSION, [
                        'locations' => [['lat' => $lat, 'lon' => $lng]],
                        'costing' => $mode,
                        'contours' => [['time' => $minutes]],
                        'action' => 'isochrone',
                        'skip_opposites' => true,
                    ]);

                $json = $r->json();
                if ($r->ok() && ! empty($json['features']) && is_array($json['features'])) {
                    $poligon = $this->bangunPoligonBatasJalan($json['features'], $expandMeter, $shrinkMeter, $mode, $minutes);
                    if ($poligon !== null) {
                        return $poligon;
                    }
                }
            } catch (Throwable $e) {
                Log::warning(__METHOD__.': '.$e->getMessage());
                // Lanjut ke fallback /isochrone tanpa penyederhanaan garis jika /expansion timeout
            }

            // [CADANGAN] Percobaan 2: /isochrone (timeout 10 dtk) yang langsung mengembalikan poligon Valhalla.
            try {
                $r = Http::timeout(10)
                    ->withHeaders(['User-Agent' => 'NalarRuang/0.1 (proyek mahasiswa IPB)'])
                    ->post(self::VALHALLA_ISOCHRONE, [
                        'locations' => [['lat' => $lat, 'lon' => $lng]],
                        'costing' => $mode,
                        'contours' => [['time' => $minutes, 'color' => '2563eb']],
                        'polygons' => true,
                        'denoise' => 0.2,
                        'generalize' => 0,
                    ]);

                $json = $r->json();
                if ($r->ok() && ! empty($json['features'][0]['geometry'])) {
                    return $json;
                }
            } catch (Throwable $e) {
                Log::warning(__METHOD__.': '.$e->getMessage());
                // Jika server Valhalla publik timeout, fallback ke null agar tidak error 500
            }

            // [CADANGAN] Keduanya gagal: null -> pemanggil memakai jarak garis lurus (lihat terdekatDalamIsochrone).
            return null;
        });
    }

    /**
     * Mengubah jaringan ruas jalan dari /expansion menjadi satu area poligon utuh tanpa lubang blok,
     * dengan garis tepi luar mengikuti ruas-ruas jalan terluar.
     */
    private function bangunPoligonBatasJalan(array $features, int $expandMeter, int $shrinkMeter, string $mode, int $minutes): ?array
    {
        // Kumpulkan semua koordinat ruas (LineString / MultiLineString) dengan minimal 2 titik.
        $lines = [];
        foreach ($features as $feat) {
            $geom = $feat['geometry'] ?? null;
            if (! is_array($geom) || empty($geom['coordinates']) || ! is_array($geom['coordinates'])) {
                continue;
            }

            $tipe = $geom['type'] ?? '';
            if ($tipe === 'LineString' && count($geom['coordinates']) >= 2) {
                $lines[] = $geom['coordinates'];
            } elseif ($tipe === 'MultiLineString') {
                foreach ($geom['coordinates'] as $segmen) {
                    if (is_array($segmen) && count($segmen) >= 2) {
                        $lines[] = $segmen;
                    }
                }
            }
        }

        if ($lines === []) {
            return null;
        }

        $multiLineJson = json_encode([
            'type' => 'MultiLineString',
            'coordinates' => $lines,
        ]);

        if ($multiLineJson === false) {
            return null;
        }

        // [POSTGIS] Morphological closing di PostGIS:
        //   raw_lines : GeoJSON ruas -> SRID 4326 -> ST_Transform ke 3857 (Web Mercator, satuan meter) agar buffer dalam meter.
        //   closed    : buffer +expand (garis jadi pita, celah antarjalan dalam blok tertutup),
        //               lalu buffer negatif (shrink) agar tepi kembali menempel ke jalan terluar.
        //   filled    : ST_Dump per poligon, ambil cincin luarnya saja (ST_ExteriorRing) -> lubang blok hilang, lalu ST_Union.
        //   hasil     : kembali ke 4326, disederhanakan (toleransi 0,00004 derajat ~4 m), GeoJSON 6 desimal.
        $row = DB::selectOne(
            "WITH raw_lines AS (
                SELECT ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(?), 4326), 3857) AS geom
            ),
            closed AS (
                SELECT ST_Buffer(
                    ST_Buffer(geom, ?, 'endcap=round join=round quad_segs=4'),
                    ?,
                    'endcap=round join=round quad_segs=4'
                ) AS geom
                FROM raw_lines
            ),
            filled AS (
                SELECT ST_Union(ST_MakePolygon(ST_ExteriorRing(d.geom))) AS geom
                FROM closed, LATERAL ST_Dump(closed.geom) AS d
                WHERE NOT ST_IsEmpty(closed.geom)
            )
            SELECT ST_AsGeoJSON(
                ST_SimplifyPreserveTopology(ST_Transform(geom, 4326), 0.00004),
                6
            ) AS geojson
            FROM filled
            WHERE geom IS NOT NULL AND NOT ST_IsEmpty(geom)",
            [$multiLineJson, $expandMeter, $shrinkMeter],
        );

        if (! $row || empty($row->geojson)) {
            return null;
        }

        $geometry = json_decode($row->geojson, true);
        if (! is_array($geometry) || empty($geometry['type'])) {
            return null;
        }

        // Dibungkus seperti respons Valhalla /isochrone agar klien menerima bentuk yang sama dari kedua jalur.
        return [
            'type' => 'FeatureCollection',
            'features' => [
                [
                    'type' => 'Feature',
                    'properties' => [
                        'contour' => $minutes,
                        'metric' => 'time',
                        'mode' => $mode,
                        'color' => '#2563eb',
                        'fill' => '#2563eb',
                        'fillOpacity' => 0.18,
                    ],
                    'geometry' => $geometry,
                ],
            ],
        ];
    }

    /**
     * Cari fasilitas terdekat yang berada di DALAM poligon jangkauan jalan (isochrone).
     * Jika fasilitas dekat secara garis lurus tetapi terhalang akses jalan (di luar poligon), tidak dihitung.
     * Dipakai titik() untuk empat persona SRS.
     *
     * @param  list<string>  $jenis  nilai kolom fitur_peta.jenis (mis. ['stasiun'])
     * @param  string  $syarat  potongan "AND ..." tambahan (mis. SYARAT['zen'])
     * @return ?object  {nama, meter}; null bila tidak ada fasilitas di dalam isochrone
     */
    private function terdekatDalamIsochrone(array $jenis, float $lat, float $lng, ?string $isoGeomJson, string $syarat = ''): ?object
    {
        // Placeholder "?, ?, ..." sebanyak jenis fasilitas, untuk klausa IN.
        $tanda = implode(',', array_fill(0, count($jenis), '?'));

        if ($isoGeomJson !== null) {
            // [POSTGIS] Filter ST_Intersects dengan poligon isochrone, urut KNN `<->`, jarak dalam meter (geography).
            return DB::selectOne(
                "SELECT nama, ST_Distance(geom::geography, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography) AS meter
                 FROM fitur_peta
                 WHERE jenis IN ({$tanda}) {$syarat}
                   AND ST_Intersects(geom, ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(?), 4326)))
                 ORDER BY geom <-> ST_SetSRID(ST_MakePoint(?, ?), 4326)
                 LIMIT 1",
                [$lng, $lat, ...$jenis, $isoGeomJson, $lng, $lat],
            );
        }

        // Fallback bila layanan Valhalla sedang tidak tersedia
        // [CADANGAN] Terdekat garis lurus tanpa batas jarak (KNN `<->` + ST_Distance geography).
        return DB::selectOne(
            "SELECT nama, ST_Distance(geom::geography, ST_SetSRID(ST_MakePoint(?, ?), 4326)::geography) AS meter
             FROM fitur_peta WHERE jenis IN ({$tanda}) {$syarat}
             ORDER BY geom <-> ST_SetSRID(ST_MakePoint(?, ?), 4326) LIMIT 1",
            [$lng, $lat, ...$jenis, $lng, $lat],
        );
    }

    // ===== [BAGIAN] Respons khusus & teks =====

    /** Titik di luar batas kelurahan Jabodetabek: tanpa skor, alih-alih skor 0 yang menyesatkan. */
    private function luarCakupan(float $lat, float $lng): JsonResponse
    {
        $kosong = array_fill_keys(PersonaScoring::PERSONA, null);

        return response()->json([
            'jenis_geometri' => 'titik',
            'nama' => 'Titik terpilih',
            'wilayah' => self::LUAR_CAKUPAN,
            'wilayah_id' => null,
            'lat' => $lat,
            'lng' => $lng,
            'isochrone_meta' => null,
            'isochrone' => null,
            'stars' => $kosong,
            'jarak_meter' => $kosong,
            'ringkasan_layer' => [],
            'fakta' => $kosong,
            'kesimpulan' => [],
            'data_tidak_lengkap' => true,
            'zonasi' => null,
            'catatan' => 'Lokasi ini di luar Jabodetabek, jadi belum bisa dinilai.',
        ]);
    }

    /** "Zona Perumahan (R-2), KDB 60%, KLB 1,2 (RDTR DKI 2022)". */
    private function teksZonasi(object $z): string
    {
        $rinci = array_filter([
            $z->kdb !== null ? 'KDB '.rtrim(rtrim(number_format($z->kdb, 1, ',', ''), '0'), ',').'%' : null,
            $z->klb !== null ? 'KLB '.rtrim(rtrim(number_format($z->klb, 1, ',', ''), '0'), ',') : null,
        ]);

        return $z->zona.($z->subzona ? " ({$z->subzona})" : '').($rinci ? ', '.implode(', ', $rinci) : '').' (RDTR DKI 2022)';
    }

    // ===== [BAGIAN] Penilaian WILAYAH (kelurahan) dan AREA gambar (centang) =====

    /**
     * [FR-08] [FR-09] Penilaian satu kelurahan: centang cocok/belum per persona, jumlah fasilitas di dalamnya,
     * fasilitas terdekat dari batasnya, kualitas udara, dan penduduk.
     *
     * @param  int  $id  wilayah.id (dikirim klien saat kelurahan diklik)
     */
    private function wilayah(int $id, array $persona): JsonResponse
    {
        // Baris kelurahan + atribut hasil seeder (pm25, penduduk, kepadatan) + geometri GeoJSON 6 desimal untuk disorot.
        $w = DB::selectOne("SELECT id, nama, kecamatan, kota, tipe_kawasan, kualitas_udara, (atribut->>'pm25')::float AS pm25, (atribut->>'penduduk')::int AS penduduk, (atribut->>'kepadatan')::int AS kepadatan, ST_AsGeoJSON(geom, 6) AS geojson FROM wilayah WHERE id = ?", [$id]);
        if (! $w) {
            return response()->json(['message' => 'Wilayah tidak ditemukan.'], 404);
        }

        // [POSTGIS] Jumlah fasilitas utama tiap persona yang berada di dalam kelurahan (ST_Intersects).
        $jumlah = [];
        foreach (self::FASILITAS as $p => $jenis) {
            $tanda = implode(',', array_fill(0, count($jenis), '?'));
            $jumlah[$p] = (int) DB::selectOne(
                "SELECT count(*) AS n FROM fitur_peta f JOIN wilayah w ON w.id = ? WHERE f.jenis IN ({$tanda}) ".str_replace('atribut', 'f.atribut', self::SYARAT[$p] ?? '').' AND ST_Intersects(f.geom, w.geom)',
                [$id, ...$jenis],
            )->n;
        }

        // Fasilitas utama terdekat dari batas kawasan (0 m bila di dalamnya). Cocok bila <= 2,5 km (TBD-09, 23 Okt 2026).
        $terdekat = [];
        foreach (self::FASILITAS as $p => $jenis) {
            $tanda = implode(',', array_fill(0, count($jenis), '?'));
            $b = DB::selectOne(
                "SELECT f.nama, ST_Distance(f.geom::geography, w.geom::geography) AS meter
                 FROM fitur_peta f JOIN wilayah w ON w.id = ?
                 WHERE f.jenis IN ({$tanda}) ".str_replace('atribut', 'f.atribut', self::SYARAT[$p] ?? '').'
                 ORDER BY f.geom <-> w.geom LIMIT 1',
                [$id, ...$jenis],
            );
            $terdekat[$p] = $b ? ['nama' => $this->namaFasilitas($p, $b->nama), 'meter' => (int) round($b->meter)] : null;
        }

        // [RUMUS] Porsi banjir kelurahan = maks(porsi bahaya InaRISK, porsi genangan 2020), dihitung seeder.
        $cocok = [];
        $rincian = [];
        $banjirWilayah = DB::selectOne("SELECT greatest(coalesce((atribut->>'porsi_banjir')::float, 0), coalesce((atribut->>'porsi_genangan')::float, 0)) AS porsi FROM wilayah WHERE id = ?", [$id]);
        foreach (PersonaScoring::PERSONA as $p) {
            // Persona SRS dengan subpreferensi bawaan: aturan lama (cocokWilayah). Selain itu: kawasanSub().
            if (PersonaScoring::caraLama($p, $this->sub[$p])) {
                $cocok[$p] = $this->skor->cocokWilayah($p, isset($terdekat[$p]) ? (float) $terdekat[$p]['meter'] : null, $w->kualitas_udara);

                continue;
            }
            $k = $this->kawasanSub($p, '(SELECT geom AS g FROM wilayah WHERE id = ?) a', [$id], $w->kualitas_udara, (float) ($banjirWilayah->porsi ?? 0));
            [$cocok[$p], $jumlah[$p], $terdekat[$p], $rincian[$p]] = [$k['cocok'], $k['jumlah'], $k['terdekat'], $k['rincian']];
        }

        return response()->json([
            'jenis_geometri' => 'wilayah',
            'nama' => $w->nama,
            'wilayah' => trim(implode(', ', array_filter([$w->kecamatan ? 'Kec. '.$w->kecamatan : null, $w->kota]))),
            'wilayah_id' => $w->id,
            'geometri' => json_decode($w->geojson),
            'match' => $cocok,
            'jumlah_fasilitas' => $jumlah,
            'terdekat' => $terdekat,
            'rincian' => (object) $rincian,
            'kesimpulan' => array_map(fn ($p) => $this->skor->kesimpulanWilayah($p, $cocok[$p]), $persona),
            'data_tidak_lengkap' => $w->kualitas_udara === null,
            'udara' => ['kategori' => $w->kualitas_udara, 'pm25' => $w->pm25 === null ? null : (float) $w->pm25, 'sumber' => 'SatPM 2024 (ACAG)'],
            'penduduk' => $w->penduduk ? ['jumlah' => (int) $w->penduduk, 'kepadatan_per_km2' => (int) $w->kepadatan, 'sumber' => 'Estimasi WorldPop 2025'] : null,
        ]);
    }

    /**
     * Area yang digambar pengguna: dinilai seperti wilayah (cocok bila fasilitas utama di dalam area atau
     * paling jauh 2,5 km dari batasnya). Udara diambil dari kelurahan yang paling banyak tercakup.
     *
     * [FR-08] [FR-09] Validasi area: luas 500 m² - 25 km², minimal 90% di dalam kelurahan Jabodetabek
     * (konstanta di App\Services\AreaPoligon). Gagal validasi -> HTTP 422 dengan pesan.
     *
     * @param  string  $teks  "lng,lat;lng,lat;..." dari alat Area di klien
     */
    private function area(string $teks, array $persona): JsonResponse
    {
        try {
            $cincin = AreaPoligon::urai($teks);
        } catch (InvalidArgumentException $e) {
            return response()->json(['message' => $e->getMessage()], 422);
        }

        // Poligon yang garisnya saling memotong dirapikan PostGIS; hanya bagian poligonnya yang diambil.
        $a = DB::selectOne(
            'SELECT ST_AsGeoJSON(g, 7) AS geojson, ST_Area(g::geography) AS luas
             FROM (SELECT ST_CollectionExtract(ST_MakeValid(ST_GeomFromText(?, 4326)), 3) AS g) s',
            [AreaPoligon::wkt($cincin)],
        );
        $luas = (float) ($a->luas ?? 0);
        if (! $a?->geojson || $luas <= 0) {
            return response()->json(['message' => 'Bentuk area tidak valid. Coba gambar ulang tanpa garis yang saling memotong.'], 422);
        }
        if ($luas < AreaPoligon::LUAS_MIN_M2) {
            return response()->json(['message' => 'Area terlalu kecil (minimal 500 m²).'], 422);
        }
        if ($luas > AreaPoligon::LUAS_MAKS_M2) {
            return response()->json(['message' => 'Area terlalu luas (maksimal 25 km²). Perkecil areanya.'], 422);
        }

        // Subkueri FROM yang dipakai ulang: area sebagai kolom `g` beralias `a` (bind: GeoJSON area).
        $g = '(SELECT ST_SetSRID(ST_GeomFromGeoJSON(?), 4326) AS g) a';
        // [POSTGIS] Kelurahan yang beririsan dengan area + luas irisannya (m², geography), terbesar dulu.
        $kelurahan = DB::select(
            "SELECT w.id, w.nama, w.kecamatan, w.kota, w.kualitas_udara, (w.atribut->>'pm25')::float AS pm25,
                    ST_Area(ST_Intersection(ST_MakeValid(w.geom), a.g)::geography) AS irisan
             FROM wilayah w, {$g} WHERE ST_Intersects(w.geom, a.g) ORDER BY irisan DESC",
            [$a->geojson],
        );
        // [RUMUS] Porsi tercakup = total luas irisan / luas area; harus >= CAKUPAN_MIN (0,9).
        $tercakup = array_sum(array_map(fn ($k) => (float) $k->irisan, $kelurahan));
        if (! $kelurahan || $tercakup / $luas < AreaPoligon::CAKUPAN_MIN) {
            return response()->json(['message' => 'Sebagian besar area berada di luar Jabodetabek. Gambar area di dalam batas peta.'], 422);
        }
        // Kelurahan dengan irisan terbesar = sumber kualitas udara dan wilayah_id area.
        $utama = $kelurahan[0];

        // [POSTGIS] Per persona SRS: jumlah fasilitas di dalam area dan yang terdekat dari batas area (meter).
        $jumlah = [];
        $terdekat = [];
        foreach (self::FASILITAS as $p => $jenis) {
            $tanda = implode(',', array_fill(0, count($jenis), '?'));
            $syarat = str_replace('atribut', 'f.atribut', self::SYARAT[$p] ?? '');
            $jumlah[$p] = (int) DB::selectOne(
                "SELECT count(*) AS n FROM fitur_peta f, {$g} WHERE f.jenis IN ({$tanda}) {$syarat} AND ST_Intersects(f.geom, a.g)",
                [$a->geojson, ...$jenis],
            )->n;
            $b = DB::selectOne(
                "SELECT f.nama, ST_Distance(f.geom::geography, a.g::geography) AS meter
                 FROM fitur_peta f, {$g} WHERE f.jenis IN ({$tanda}) {$syarat}
                 ORDER BY f.geom <-> a.g LIMIT 1",
                [$a->geojson, ...$jenis],
            );
            $terdekat[$p] = $b ? ['nama' => $this->namaFasilitas($p, $b->nama), 'meter' => (int) round($b->meter)] : null;
        }

        // Porsi luas area yang masuk tampilan rawan banjir (indeks InaRISK >= 0,50; bentuk lahan, bukan peluang).
        $rawan = (float) DB::selectOne(
            "SELECT coalesce(sum(ST_Area(ST_Intersection(ST_MakeValid(f.geom), a.g)::geography)), 0) AS m2
             FROM fitur_peta f, {$g} WHERE f.jenis = 'banjir_tampil' AND ST_Intersects(f.geom, a.g)",
            [$a->geojson],
        )->m2;

        $cocok = [];
        $rincian = [];
        foreach (PersonaScoring::PERSONA as $p) {
            if (PersonaScoring::caraLama($p, $this->sub[$p])) {
                $cocok[$p] = $this->skor->cocokWilayah($p, isset($terdekat[$p]) ? (float) $terdekat[$p]['meter'] : null, $utama->kualitas_udara);

                continue;
            }
            $k = $this->kawasanSub($p, $g, [$a->geojson], $utama->kualitas_udara, min(1, $rawan / $luas));
            [$cocok[$p], $jumlah[$p], $terdekat[$p], $rincian[$p]] = [$k['cocok'], $k['jumlah'], $k['terdekat'], $k['rincian']];
        }

        $lain = count($kelurahan) - 1;
        $lokasi = trim(implode(', ', array_filter(['Kel. '.$utama->nama, $utama->kecamatan ? 'Kec. '.$utama->kecamatan : null, $utama->kota])));

        return response()->json([
            'jenis_geometri' => 'area',
            'nama' => 'Area yang kamu gambar',
            'wilayah' => $lokasi.($lain > 0 ? " dan {$lain} kelurahan lain" : ''),
            'wilayah_id' => $utama->id,
            'geometri' => json_decode($a->geojson),
            'luas_m2' => (int) round($luas),
            'kelurahan' => array_map(fn ($k) => [
                'id' => $k->id,
                'nama' => $k->nama,
                'kecamatan' => $k->kecamatan,
                'kota' => $k->kota,
                'porsi' => round(min(1, (float) $k->irisan / $luas), 3),
            ], array_slice($kelurahan, 0, 5)),
            'match' => $cocok,
            'jumlah_fasilitas' => $jumlah,
            'terdekat' => $terdekat,
            'rincian' => (object) $rincian,
            'kesimpulan' => array_map(fn ($p) => $this->skor->kesimpulanWilayah($p, $cocok[$p]), $persona),
            'data_tidak_lengkap' => $utama->kualitas_udara === null,
            'udara' => ['kategori' => $utama->kualitas_udara, 'pm25' => $utama->pm25 === null ? null : (float) $utama->pm25, 'sumber' => 'SatPM 2024 (ACAG)'],
            'banjir' => ['porsi_rawan' => round(min(1, $rawan / $luas), 3), 'sumber' => 'InaRISK BNPB'],
        ]);
    }

    /** Nama fasilitas tanpa awalan jenis (nama gerbang tol di OSM tidak seragam: "Toll Gate X", "Gerbang Tol X", "X"). */
    private function namaFasilitas(string $persona, ?string $nama): string
    {
        $nama = trim((string) $nama);

        return match ($persona) {
            'driver' => trim((string) preg_replace('/^(toll gate|gerbang tol|gt)\s+/i', '', $nama)),
            'commuter' => trim((string) preg_replace('/^stasiun\s+/i', '', $nama)),
            default => $nama,
        };
    }

    /** Jarak untuk teks ringkasan: di bawah 1 km dibulatkan ke 10 m ("450 m"), selain itu "2,1 km". */
    private function format(float $meter): string
    {
        return $meter < 1000 ? round($meter / 10) * 10 .' m' : number_format($meter / 1000, 1, ',', '.').' km';
    }
}