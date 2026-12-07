<?php

/*
 * =====================================================================================================================
 * LahanController — [FR-23] Uji Lahan, [API] POST /api/lahan
 * =====================================================================================================================
 *
 * PERAN: pengguna menggambar batas lahan di peta, memilih tipe bangunan (rumah tapak / rumah pribadi / kos / apartemen),
 * lalu server menghitung "berapa yang muat di sini": luas, zona RDTR, risiko banjir, kecocokan persona, kapasitas
 * (jumlah kavling/kamar/unit, lantai, parkir) beserta geometri tata letaknya untuk digambar 2D/3D di peta.
 *
 * DIPANGGIL OLEH (dicek dengan Grep):
 *   - routes/api.php            : Route::post('/lahan', LahanController::class)  (controller satu aksi, __invoke)
 *   - resources/js/lib/api.ts   : api.lahan(badan, signal)  ->  dipanggil dari resources/js/Pages/Peta.tsx
 *   - tests/Feature/LahanTest.php
 *
 * [ALUR] klik/gambar lahan di peta (Map/GambarLahan.ts, Components/PanelLahan.tsx) -> Peta.tsx -> api.ts POST /api/lahan
 *        -> __invoke(): validasi -> cek geometri (PostGIS) -> wilayah -> zonasi/intensitas/banjir/persona
 *        -> keUtm() -> hitungDenganTarget() -> rumah()/pribadi()/bangunan() -> ringkasan + catatan -> JSON
 *        -> klien menggambar kavling/unit/slot/zona (PetaMapLibre/PetaExplorer, Lahan3D).
 *
 * [POSTGIS] KONVENSI SRID: masukan dan keluaran GeoJSON dalam EPSG:4326 (derajat). Semua hitungan jarak/luas dalam meter
 *   dilakukan setelah ST_Transform ke UTM zona 48S (EPSG:32748), atau dengan cast ::geography. Antar-fungsi pembantu,
 *   geometri dipertukarkan sebagai teks EWKT UTM ("SRID=32748;POLYGON(...)").
 *
 * KEAMANAN SQL: angka hasil hitungan PHP disisipkan ke SQL lewat self::n() (sprintf %.6F, pasti angka); teks dan
 *   GeoJSON dari pengguna selalu lewat binding '?'. Logika murni (aturan KDB/KLB, parkir, asumsi) ada di
 *   App\Services\KapasitasLahan dan App\Services\IntiGedung; controller ini fokus ke geometri PostGIS.
 *
 * DAFTAR ISI (cari dengan Ctrl+F "[BAGIAN]"):
 *   [BAGIAN] Konstanta & state per permintaan
 *   [BAGIAN] Endpoint utama __invoke
 *   [BAGIAN] Target jumlah (hitungDenganTarget, pangkasGedung)
 *   [BAGIAN] Analisis lokasi: zonasi, intensitas, banjir, persona
 *   [BAGIAN] Grid petak (kavling & slot parkir)
 *   [BAGIAN] Pembantu geometri UTM
 *   [BAGIAN] Zona pengguna, larangan banjir, rekomendasi parkir
 *   [BAGIAN] Akses: gerbang kendaraan dan pintu gedung
 *   [BAGIAN] Rumah tapak
 *   [BAGIAN] Rumah pribadi
 *   [BAGIAN] Kos dan apartemen (gedung berkoridor, inti tangga/lift, parkir)
 */

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\IntiGedung;
use App\Services\KapasitasLahan;
use App\Services\PersonaScoring;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * POST /api/lahan — Uji Lahan (FR-23, terinspirasi TestFit).
 *
 * Masukan: batas lahan yang digambar pengguna (GeoJSON Polygon, EPSG:4326), tipe bangunan, asumsi, persona sesi.
 * Keluaran: luas, zona RDTR dominan, porsi rawan banjir, kecocokan 4 persona (aturan wilayah, TBD-09),
 * estimasi kapasitas, ringkasan kepatuhan (KDB/KLB/KDH/parkir), zona yang bisa ditarik sendiri (bangunan/parkir/taman)
 * dan isinya (kavling, unit per tipe, koridor, slot parkir). Pola tata letak (grid, keliling, wrap, tower, ...) menentukan
 * zona bawaan; bila pengguna mengirim zona sendiri, zona itu yang diisi.
 *
 * Semua perhitungan meter dilakukan di UTM 48S (EPSG:32748) atau geography; penyimpanan tetap EPSG:4326.
 * POST dipakai karena koordinat poligon bisa terlalu panjang untuk query string.
 */
class LahanController extends Controller
{
    // ===== [BAGIAN] Konstanta & state per permintaan =====

    /** Batas luas lahan (m²): minimal satu persil kecil, maksimal 20 ha supaya grid kavling tetap ringan. */
    public const LUAS_MIN = 30;

    /** 200.000 m² = 20 ha. Klien memakai batas yang sama (resources/js/lib/batasLahan.ts). */
    public const LUAS_MAKS = 200000;

    /** Batas jumlah titik sudut poligon. */
    private const TITIK_MAKS = 200;

    /** [POSTGIS] SRID UTM zona 48S (satuan meter) untuk semua hitungan luas/jarak/buffer di Jabodetabek. */
    private const UTM = 32748;

    /** Paling banyak zona yang bisa ditarik sendiri. */
    private const ZONA_MAKS = 12;

    /** Area larangan bangun dari area banjir (EWKT UTM) untuk permintaan yang sedang dihitung; null = tidak dipakai. */
    private ?string $laranganOtomatis = null;

    // Catatan: dua docblock di bawah ini menjelaskan properti yang sama; yang kedua (dengan 'rekomendasi') yang terbaru.
    /** Isi sisa lahan yang tidak tertutup zona mana pun dengan taman (hanya kos dan apartemen; rumah tapak memakai sisa sebagai jalan). */
    /** Isi lahan kosong di luar zona pengguna: 'rekomendasi' (parkir bila kurang, sisanya taman), 'taman', atau null. */
    private ?string $isiSisa = null;

    /** Posisi lift/tangga yang digeser pengguna (`inti[]`, WGS84); null = penempatan otomatis. @var ?list<array{fungsi: string, lng: float, lat: float}> */
    private ?array $intiManual = null;

    /** Jumlah pin `inti[]` yang dilewati karena jauh dari gedung pada perhitungan terakhir. */
    private int $intiLewat = 0;

    /**
     * Dependensi disuntik oleh service container Laravel.
     *
     * @param  PersonaScoring  $skor  aturan kecocokan persona per wilayah dan teks kesimpulan ([FR-09], [FR-17])
     * @param  KapasitasLahan  $kapasitas  logika murni kapasitas: asumsi, KDB/KLB, jumlah lantai, kebutuhan parkir ([RUMUS])
     */
    public function __construct(private PersonaScoring $skor, private KapasitasLahan $kapasitas)
    {
    }

    // ===== [BAGIAN] Endpoint utama __invoke =====

    /**
     * [API] POST /api/lahan — [FR-23] Uji Lahan. Satu-satunya aksi publik controller ini.
     *
     * Langkah:
     *   1. Validasi badan permintaan (geometri lahan, tipe, asumsi, pola, zona/akses/inti buatan pengguna, target, persona).
     *   2. Siapkan state per permintaan (isiSisa, intiManual, larangan banjir) dan normalisasi zona pengguna.
     *   3. [POSTGIS] Cek poligon sah + luas/keliling (geography, m²/m) + titik di dalam lahan; tolak 422 bila tidak sah/luas di luar batas.
     *   4. Cari kelurahan (tabel `wilayah`) yang memuat titik itu; di luar Jabodetabek -> 422.
     *   5. Analisis lokasi: zonasi RDTR, intensitas KDB/KLB/KDH, porsi banjir, kecocokan persona.
     *   6. Hitung tata letak di UTM (hitungDenganTarget) lalu ringkasan kepatuhan KDB/KLB/KDH/parkir.
     *   7. Susun catatan peringatan dan kembalikan JSON (bentuk respons: LahanResponse di resources/js/types/index.d.ts).
     *
     * [BR-6] Persona hanya dipakai untuk menyusun `kesimpulan` di respons ini; tidak disimpan ke basis data.
     *
     * @return JsonResponse 200 berisi hasil, atau 422 berisi `message` bila lahan tidak bisa diuji
     */
    public function __invoke(Request $request): JsonResponse
    {
        // Validasi Laravel: gagal -> otomatis 422 dengan daftar error per kolom.
        $request->validate([
            'geometri' => 'required|array',
            'geometri.type' => 'required|in:Polygon',
            'geometri.coordinates' => 'required|array|min:1',
            'geometri.coordinates.0' => 'required|array|min:4|max:'.self::TITIK_MAKS,
            'geometri.coordinates.0.*' => 'required|array|size:2',
            'geometri.coordinates.0.*.*' => 'required|numeric',
            'tipe' => 'required|in:'.implode(',', KapasitasLahan::TIPE),
            'asumsi' => 'nullable|array',
            'pola' => 'nullable|string|max:20',
            // Zona yang ditarik sendiri oleh pengguna (bangunan/parkir/taman); tanpa ini zona dibuat dari pola.
            'zona' => 'nullable|array|max:'.self::ZONA_MAKS,
            'zona.*.jenis' => 'required|in:'.implode(',', KapasitasLahan::JENIS_ZONA),
            // Sub-layer: nomor zona induk (urutan di larik ini). Zona ini dipotong ke bentuk induknya dan induk kehilangan bagian ini.
            'zona.*.induk' => 'nullable|integer|min:0',
            // Prioritas saat zona bertumpuk: angka lebih besar menang dan zona lain menyesuaikan diri. Kosong = bangunan > parkir > taman.
            'zona.*.prioritas' => 'nullable|integer|min:0|max:1000',
            // Arah deret slot parkir yang dikunci pengguna (derajat searah jarum jam dari utara; 0 = deret utara–selatan, 90 = barat–timur).
            // Kosong = mengikuti sisi terpanjang zona. Hanya dipakai zona parkir.
            'zona.*.arah' => 'nullable|numeric|min:0|max:180',
            'zona.*.geometri' => 'required|array',
            'zona.*.geometri.type' => 'required|in:Polygon',
            'zona.*.geometri.coordinates' => 'required|array|min:1|max:5',
            'zona.*.geometri.coordinates.*' => 'required|array|min:4|max:'.self::TITIK_MAKS,
            'zona.*.geometri.coordinates.*.*' => 'required|array|size:2',
            'zona.*.geometri.coordinates.*.*.*' => 'required|numeric',
            // Gerbang kendaraan (tepi lahan) dan pintu gedung (tepi zona bangunan) yang ditaruh sendiri.
            'akses' => 'nullable|array|max:'.KapasitasLahan::AKSES_MAKS,
            'akses.*.jenis' => 'required|in:'.implode(',', KapasitasLahan::JENIS_AKSES),
            'akses.*.titik' => 'required|array|size:2',
            'akses.*.titik.*' => 'required|numeric',
            'akses.*.lebar' => 'nullable|numeric',
            'akses.*.panjang' => 'nullable|numeric',
            // Posisi lift/tangga yang digeser pengguna (kos/apartemen bertingkat). Tanpa ini inti ditempatkan otomatis.
            'inti' => 'nullable|array|max:'.IntiGedung::PIN_MAKS,
            'inti.*.fungsi' => 'required|in:lift,tangga',
            'inti.*.titik' => 'required|array|size:2',
            'inti.*.titik.*' => 'required|numeric',
            // Sisa lahan di luar semua zona (termasuk sempadan) menjadi taman; hanya berlaku untuk zona yang ditarik sendiri pada kos/apartemen.
            'isi_sisa_taman' => 'nullable|boolean',
            // Isi lahan kosong: 'rekomendasi' = bagian dekat gerbang/gedung jadi parkir seluas kekurangan slot, sisanya taman;
            // 'taman' = semua jadi taman (sama dengan isi_sisa_taman). Hanya kos/apartemen dengan zona sendiri.
            'isi_sisa' => 'nullable|in:rekomendasi,taman',
            // Area rawan banjir InaRISK dengan tingkat sekurang-kurangnya ini (1 rendah … 3 tinggi) menjadi area larangan bangun otomatis.
            'larangan_banjir' => 'nullable|integer|min:1|max:3',
            // Target jumlah (kamar/unit/rumah): lantai dan ukuran menyesuaikan. kunci_ukuran = ukuran tidak boleh berubah (hanya lantai).
            'target' => 'nullable|array',
            'target.jumlah' => 'required_with:target|integer|min:1|max:'.KapasitasLahan::TARGET_MAKS,
            'target.kunci_ukuran' => 'nullable|boolean',
            'persona' => 'nullable|array',
            'persona.*' => 'string',
        ]);

        $tipe = (string) $request->input('tipe');
        // State per permintaan disimpan di properti supaya fungsi pembantu (potongManual, pasangInti) bisa membacanya.
        // isi_sisa_taman (lama) setara isi_sisa = 'taman'; rumah tapak tidak memakai isi sisa (sisa lahan = jalan).
        $isiSisa = $request->input('isi_sisa') ?? ($request->boolean('isi_sisa_taman') ? 'taman' : null);
        $this->isiSisa = $tipe !== 'rumah' && is_string($isiSisa) ? $isiSisa : null;
        $this->laranganOtomatis = null;
        $this->intiLewat = 0;
        // Pin lift/tangga manual hanya berlaku untuk gedung bertingkat (kos/apartemen), bukan rumah tapak/pribadi.
        $this->intiManual = is_array($request->input('inti')) && $tipe !== 'rumah' && $tipe !== 'pribadi'
            ? array_map(fn ($p) => ['fungsi' => (string) $p['fungsi'], 'lng' => (float) $p['titik'][0], 'lat' => (float) $p['titik'][1]], array_values((array) $request->input('inti')))
            : null;
        // Pola tidak dikenal untuk tipe ini diganti pola bawaan oleh KapasitasLahan::polaSah.
        $pola = KapasitasLahan::polaSah($tipe, $request->input('pola'));
        // $manual = zona yang ditarik pengguna (null = zona dibuat otomatis dari pola). Geometri disimpan sebagai teks GeoJSON.
        $manual = null;
        if (is_array($request->input('zona')) && $request->input('zona') !== []) {
            $manual = [];
            foreach (array_values((array) $request->input('zona')) as $z) {
                $manual[] = [
                    'jenis' => (string) $z['jenis'],
                    'geojson' => (string) json_encode(['type' => 'Polygon', 'coordinates' => $z['geometri']['coordinates']]),
                    'induk' => isset($z['induk']) ? (int) $z['induk'] : null,
                    'prioritas' => isset($z['prioritas']) ? (int) $z['prioritas'] : null,
                    'arah' => isset($z['arah']) && is_numeric($z['arah']) ? fmod((float) $z['arah'], 180.0) : null,
                ];
            }
            // Rantai induk sub-layer harus menunjuk zona lain yang ada dan tidak berputar (A induk B, B induk A).
            if (! self::indukSah($manual)) {
                return response()->json(['message' => 'Sub-layer zona tidak sah: induk harus zona lain di daftar yang sama dan tidak boleh berputar.'], 422);
            }
        }
        // [BR-6] Persona sesi klien hanya disaring ke daftar persona sah; tidak disimpan di mana pun.
        $persona = array_values(array_intersect((array) $request->input('persona', []), PersonaScoring::PERSONA));
        // [RUMUS] Asumsi pengguna digabung dengan asumsi bawaan per tipe (lebar kavling, luas kamar, sempadan, dst.).
        $asumsi = $this->kapasitas->asumsi($tipe, (array) $request->input('asumsi', []));
        // Hanya cincin luar yang dipakai: lahan yang digambar tidak punya lubang. Cincin ditutup bila belum.
        $cincin = array_map(fn ($t) => [(float) $t[0], (float) $t[1]], (array) $request->input('geometri.coordinates.0'));
        if ($cincin[0] !== $cincin[count($cincin) - 1]) {
            $cincin[] = $cincin[0];
        }
        $geojson = (string) json_encode(['type' => 'Polygon', 'coordinates' => [$cincin]]);

        // [POSTGIS] Satu query untuk memeriksa lahan:
        //   - ST_IsValid: poligon tidak boleh menyilang diri sendiri;
        //   - ST_Area/ST_Perimeter pada ::geography -> luas m² dan keliling m langsung di elipsoid (tanpa proyeksi);
        //   - ST_PointOnSurface: titik yang PASTI di dalam poligon (berbeda dengan centroid yang bisa jatuh di luar bentuk L/U),
        //     dipakai untuk mencari kelurahan. Dihitung hanya bila poligon sah supaya tidak error.
        $lahan = 'ST_SetSRID(ST_GeomFromGeoJSON(?), 4326)';
        $cek = DB::selectOne(
            "SELECT ST_IsValid(g) AS valid, ST_Area(g::geography) AS luas, ST_Perimeter(g::geography) AS keliling,
                    CASE WHEN ST_IsValid(g) THEN ST_Y(ST_PointOnSurface(g)) END AS lat,
                    CASE WHEN ST_IsValid(g) THEN ST_X(ST_PointOnSurface(g)) END AS lng
             FROM (SELECT {$lahan} AS g) x",
            [$geojson],
        );

        if (! $cek->valid) {
            return response()->json(['message' => 'Garis batas lahan saling bersilangan. Geser titik sudutnya supaya tidak menyilang.'], 422);
        }
        $luas = (float) $cek->luas;
        if ($luas < self::LUAS_MIN) {
            return response()->json(['message' => 'Lahan terlalu kecil. Gambar lahan minimal '.self::LUAS_MIN.' m².'], 422);
        }
        if ($luas > self::LUAS_MAKS) {
            return response()->json(['message' => 'Lahan terlalu luas. Uji Lahan dibatasi sampai 20 hektare.'], 422);
        }

        // [POSTGIS] Kelurahan yang memuat titik lahan (ST_Contains, EPSG:4326). Tabel `wilayah` hanya berisi Jabodetabek,
        // jadi tidak ketemu = di luar cakupan (SRS: analisis di luar Jabodetabek di luar cakupan).
        $wilayah = DB::selectOne(
            'SELECT id, nama, kecamatan, kota, kualitas_udara FROM wilayah WHERE ST_Contains(geom, ST_SetSRID(ST_MakePoint(?, ?), 4326)) LIMIT 1',
            [(float) $cek->lng, (float) $cek->lat],
        );
        if (! $wilayah) {
            return response()->json(['message' => 'Lahan ini di luar Jabodetabek, jadi belum bisa diuji.'], 422);
        }

        // [ALUR] Analisis lokasi (semua query PostGIS di fungsi masing-masing, lihat [BAGIAN] Analisis lokasi).
        $zonasi = $this->zonasi($geojson, $luas);
        $intensitas = $this->intensitas($tipe, $zonasi, $asumsi, $luas);
        $banjir = $this->banjir($geojson, $luas);
        [$cocok, $terdekat, $jumlah] = $this->persona($geojson, $wilayah->kualitas_udara);

        // [POSTGIS] Dari sini geometri lahan dipakai dalam UTM 48S (meter) untuk menata kavling/unit/parkir.
        $lahanUtm = $this->keUtm($geojson);
        // Opsional: area rawan banjir InaRISK (tingkat >= nilai ini) otomatis jadi zona larangan bangun.
        if ($request->filled('larangan_banjir')) {
            $this->laranganOtomatis = $this->laranganBanjir($geojson, (int) $request->input('larangan_banjir'));
        }
        // Akses: id = urutan di permintaan; pintu gedung diabaikan untuk rumah tapak.
        $akses = [];
        foreach (array_values((array) $request->input('akses', [])) as $id => $a) {
            if (KapasitasLahan::aksesBerlaku($tipe, (string) $a['jenis'])) {
                $akses[$id] = [
                    'jenis' => (string) $a['jenis'],
                    'ewkt' => $this->titikUtm((float) $a['titik'][0], (float) $a['titik'][1]),
                    // Lebar gerbang yang ditarik pengguna; pintu memakai lebar jalur pejalan.
                    // Gerbang: lebar gerbang + panjang jalan masuk (null = otomatis sampai jalan/parkir).
                    // Pintu: lebar bukaan + kedalaman lobi ke dalam gedung (null = otomatis sedalam satu unit).
                    'lebar' => $a['jenis'] === 'gerbang' ? KapasitasLahan::lebarGerbang($tipe, $asumsi, $a['lebar'] ?? null) : KapasitasLahan::lebarPintu($a['lebar'] ?? null),
                    'panjang' => $a['jenis'] === 'gerbang' ? KapasitasLahan::panjangGerbang($a['panjang'] ?? null) : KapasitasLahan::panjangPintu($a['panjang'] ?? null),
                    // Panjang tidak lagi otomatis: kosong = bawaan 1 m. Kunci `otomatis` tetap dikirim (selalu false) demi kontrak lama.
                    'otomatis' => false,
                ];
            }
        }
        $target = $request->filled('target.jumlah')
            ? ['jumlah' => (int) $request->input('target.jumlah'), 'kunci_ukuran' => $request->boolean('target.kunci_ukuran')]
            : null;
        // [ALUR] Inti perhitungan: tata letak + kapasitas sesuai tipe (rumah/pribadi/kos/apartemen), dengan target bila ada.
        [$kapasitas, $geometri, $zona, $luasTaman, $aksesFc, $asumsi, $infoTarget] = $this->hitungDenganTarget($tipe, $lahanUtm, $luas, $asumsi, $intensitas, $pola, $manual, $akses, $target);
        // [RUMUS] Ringkasan kepatuhan: tapak vs KDB, luas lantai vs KLB, taman vs KDH, slot parkir vs kebutuhan
        // (aturannya di KapasitasLahan::ringkasan; `pelanggaran` berisi kunci aturan yang dilanggar).
        $ringkasan = KapasitasLahan::ringkasan(
            $tipe, $luas, (float) $kapasitas['luas_tapak_m2'], (float) $kapasitas['luas_lantai_m2'], $luasTaman,
            (int) $kapasitas['lantai'], (float) $intensitas['kdb'], (float) $intensitas['klb'], $intensitas['kdh'], $kapasitas['parkir'] ?? null,
        );

        // Catatan = peringatan teks untuk pengguna (diterjemahkan di klien lewat teksServer()). Urutannya = urutan tampil.
        $catatan = [];
        if ($zonasi && $zonasi['bukan_hunian']) {
            $catatan[] = "Sebagian besar lahan berada di {$zonasi['zona']} menurut RDTR DKI 2022, bukan zona hunian. Estimasi hanya ilustrasi.";
        }
        if ($intensitas['sumber'] === 'asumsi') {
            $catatan[] = $zonasi
                ? 'Zona ini tidak mencantumkan KDB/KLB, jadi dipakai angka asumsi.'
                : 'Zonasi resmi baru tersedia untuk DKI Jakarta. KDB/KLB di sini angka asumsi, bukan aturan resmi.';
        }
        if (in_array('kdb', $ringkasan['pelanggaran'], true)) {
            $catatan[] = 'Tapak bangunan melebihi KDB '.self::angka($intensitas['kdb']).'%. Perkecil zona bangunan atau parkir bertingkat.';
        }
        if (in_array('parkir', $ringkasan['pelanggaran'], true)) {
            $kurang = $kapasitas['parkir']['butuh'] - $kapasitas['parkir']['muat'];
            $catatan[] = "Parkir {$kapasitas['parkir']['jenis']} kurang {$kurang} slot; sisanya perlu basement atau zona parkir lebih luas.";
        }
        if (($kapasitas['inti']['jauh'] ?? 0) > 0) {
            $catatan[] = "{$kapasitas['inti']['jauh']} {$kapasitas['satuan']} per lantai lebih dari 20 m dari tangga. Geser tangga atau atur otomatis lagi.";
        }
        if ($this->intiLewat > 0) {
            $catatan[] = "{$this->intiLewat} posisi lift/tangga di luar gedung dilewati.";
        }
        // [RUMUS] Ambang peringatan banjir: >= 25% luas lahan di area rawan InaRISK.
        if ($banjir['porsi_rawan'] >= 0.25) {
            $catatan[] = 'Sekitar '.(int) round($banjir['porsi_rawan'] * 100).'% lahan berada di area rawan tergenang (InaRISK).';
        }
        if ($kapasitas['pribadi']['tidak_muat'] ?? false) {
            $catatan[] = 'Luas bangunan yang diminta tidak muat di zona bangunan; rumah digambar sebesar yang muat. Perbesar zona bangunan atau tambah lantai.';
        }
        if ($infoTarget !== null && ! $infoTarget['tercapai']) {
            $satuan = $kapasitas['satuan'];
            $catatan[] = "Target {$infoTarget['diminta']} {$satuan} tidak muat; maksimum {$infoTarget['maks']} {$satuan} pada pengaturan ini.";
        }
        $catatan[] = 'Estimasi indikatif dari aturan sederhana, bukan rancangan tapak atau izin bangunan.';

        // [API] Bentuk respons POST /api/lahan (kontrak di docs/SISTEM.md bagian 2; tipe TS: LahanResponse).
        // Semua geometri (geometri_kapasitas, zona, akses) berupa GeoJSON FeatureCollection EPSG:4326.
        return response()->json([
            'luas_m2' => round($luas, 1),
            'keliling_m' => round((float) $cek->keliling, 1),
            'pusat' => ['lat' => round((float) $cek->lat, 6), 'lng' => round((float) $cek->lng, 6)],
            'wilayah' => trim(implode(', ', array_filter(['Kel. '.$wilayah->nama, $wilayah->kecamatan ? 'Kec. '.$wilayah->kecamatan : null, $wilayah->kota]))),
            'wilayah_id' => $wilayah->id,
            'zonasi' => $zonasi ? [
                'zona' => $zonasi['zona'],
                'subzona' => $zonasi['subzona'],
                'porsi' => $zonasi['porsi'],
                'sumber' => 'RDTR DKI 2022',
            ] : null,
            'intensitas' => $intensitas,
            'banjir' => $banjir,
            'match' => $cocok,
            'terdekat' => $terdekat,
            'jumlah_fasilitas' => $jumlah,
            // [FR-17] Auto-summary per persona yang dipilih sesi.
            'kesimpulan' => array_map(fn ($p) => $this->skor->kesimpulanWilayah($p, $cocok[$p]), $persona),
            'tipe' => $tipe,
            'pola' => $pola,
            'pola_tersedia' => KapasitasLahan::POLA[$tipe],
            'asumsi' => $asumsi,
            'target' => $infoTarget,
            'kapasitas' => $kapasitas,
            'ringkasan' => $ringkasan,
            'geometri_kapasitas' => $geometri,
            'zona' => $zona,
            'zona_manual' => $manual !== null,
            'akses' => $aksesFc,
            'catatan' => $catatan,
        ]);
    }

    // ===== [BAGIAN] Target jumlah (hitungDenganTarget, pangkasGedung) =====

    /**
     * [FR-23] [RUMUS] Hitung tata letak; bila ada target jumlah, ulangi dengan asumsi yang disesuaikan (paling banyak 5 putaran tambahan) sampai jumlahnya
     * muat, lalu potong kelebihannya supaya jumlahnya persis. Tanpa target, satu kali hitung seperti biasa.
     *
     * @param  array<string, mixed>  $asumsi
     * @param  ?array{jumlah: int, kunci_ukuran: bool}  $target
     * @return array{0: array<string, mixed>, 1: array<string, mixed>, 2: array<string, mixed>, 3: float, 4: array<string, mixed>, 5: array<string, mixed>, 6: ?array<string, mixed>}
     *         [kapasitas, geometri kapasitas, zona, luas taman, akses, asumsi yang dipakai, info target]
     */
    private function hitungDenganTarget(string $tipe, string $lahanUtm, float $luas, array $asumsi, array $intensitas, string $pola, ?array $manual, array $akses, ?array $target): array
    {
        // Satu kali hitung tata letak untuk asumsi $a; dispatch per tipe bangunan (kos & apartemen -> bangunan()).
        $hitung = fn (array $a): array => match ($tipe) {
            'rumah' => $this->rumah($lahanUtm, $luas, $a, $intensitas, $pola, $manual, $akses),
            'pribadi' => $this->pribadi($lahanUtm, $luas, $a, $intensitas, $pola, $manual, $akses),
            default => $this->bangunan($tipe, $lahanUtm, $luas, $a, $intensitas, $pola, $manual, $akses),
        };

        $hasil = $hitung($asumsi);
        // Rumah pribadi selalu satu rumah: target jumlah tidak berlaku.
        if ($target === null || $tipe === 'pribadi') {
            return [...$hasil, $asumsi, null];
        }

        $diminta = $target['jumlah'];
        // Hasil terbaik yang memenuhi target: yang jumlahnya paling dekat di atas target (ukuran paling lega).
        $terbaik = null;
        $catat = function () use (&$terbaik, &$hasil, &$asumsi, $diminta): void {
            $n = (int) $hasil[0]['jumlah'];
            if ($n >= $diminta && ($terbaik === null || $n < (int) $terbaik[0][0]['jumlah'])) {
                $terbaik = [$hasil, $asumsi];
            }
        };
        $catat();

        if ($tipe === 'rumah') {
            // Rumah tapak: jumlah kavling diatur dengan mengubah lebar kavling (pencarian bertahap dengan batas bawah/atas
            // $lo/$hi di KapasitasLahan::lebarKavlingBerikut), paling banyak 5 putaran. Bila ukuran dikunci, tidak diubah.
            if (! $target['kunci_ukuran']) {
                $lo = $hi = null;
                for ($i = 0; $i < 5; $i++) {
                    [$berikut, $lo, $hi] = KapasitasLahan::lebarKavlingBerikut($diminta, (float) $asumsi['lebar_kavling'], (int) $hasil[0]['jumlah'], $lo, $hi);
                    if ($berikut === null) {
                        break;
                    }
                    $asumsi['lebar_kavling'] = $berikut;
                    $hasil = $hitung($asumsi);
                    $catat();
                }
            }
        } else {
            // Parkir ikut berubah bersama jumlah (lebih banyak kamar = lebih banyak parkir = gedung lebih sempit), jadi bisa perlu
            // beberapa putaran sampai lantai dan unit per lantai cocok.
            for ($i = 0; $i < 5; $i++) {
                $kap = $hasil[0];
                $ukur = ['per_lantai' => (int) ($kap['unit_per_lantai'] ?? 0), 'lantai_maks' => (int) ($kap['lantai_maks'] ?? 1), 'ukuran' => (float) ($kap['luas_per_unit_m2'] ?? 0)];
                $langkah = KapasitasLahan::langkahTarget($tipe, $diminta, $target['kunci_ukuran'], $asumsi, $ukur);
                if (! $langkah['ubah']) {
                    break;
                }
                $asumsi = $langkah['asumsi'];
                $hasil = $hitung($asumsi);
                $catat();
            }
        }
        if ($terbaik !== null) {
            [$hasil, $asumsi] = $terbaik;
        }

        [$kapasitas, $geometri, $zona, $luasTaman, $aksesFc] = $hasil;
        // $maks = kapasitas maksimum pada pengaturan ini (untuk catatan "target tidak muat; maksimum N").
        $ada = (int) $kapasitas['jumlah'];
        $tercapai = $ada >= $diminta;
        $maks = $ada;

        if ($tipe !== 'rumah') {
            $maks = (int) ($kapasitas['unit_per_lantai'] ?? 0) * (int) ($kapasitas['lantai_maks'] ?? 0);
        }

        // Kelebihan dipotong supaya jumlahnya persis: rumah = kavling terakhir dibuang, kos/apartemen = lantai teratas terisi sebagian.
        if ($tercapai && $ada > $diminta) {
            if ($tipe === 'rumah') {
                $sisa = $diminta;
                $geometri['features'] = array_values(array_filter($geometri['features'], function ($f) use (&$sisa) {
                    if (($f['properties']['jenis'] ?? null) !== 'kavling') {
                        return true;
                    }

                    return $sisa-- > 0;
                }));
                $kapasitas = $this->kapasitas->rumah($luas, $diminta, $asumsi, $intensitas['kdb'], $intensitas['klb']);
            } else {
                // Denah = satu lantai tipikal: unit per lantai dibagi rata (lantai lebih dulu), unit sisanya, koridor, dan inti
                // yang tidak lagi melayani unit dihapus dari peta, lalu tapak dan luas lantai mengikuti gedung yang lebih pendek.
                // [RUMUS] unit per lantai = ceil(target / jumlah lantai).
                $lantai = max(1, (int) $kapasitas['lantai']);
                $perLantai = (int) ceil($diminta / $lantai);
                [$geometri, $berkurang] = $this->pangkasGedung($tipe, $geometri, $perLantai);
                if (isset($kapasitas['inti'])) {
                    $kapasitas['inti'] = self::hitungInti($geometri['features']) + ['manual' => $kapasitas['inti']['manual'] ?? false, 'jauh' => $kapasitas['inti']['jauh'] ?? 0];
                }
                if ($berkurang > 0) {
                    $tapakGedung = max(0.0, (float) $kapasitas['luas_lantai_m2'] / $lantai - $berkurang);
                    $kapasitas['luas_tapak_m2'] = round(max(0.0, (float) $kapasitas['luas_tapak_m2'] - $berkurang), 1);
                    $kapasitas['luas_lantai_m2'] = round($tapakGedung * $lantai, 1);
                    $kapasitas['porsi_tapak'] = $luas > 0 ? round((float) $kapasitas['luas_tapak_m2'] / $luas, 3) : null;
                }
                $kapasitas['unit_per_lantai'] = min((int) ($kapasitas['unit_per_lantai'] ?? $perLantai), $perLantai);
                // Label "N lantai · M unit" di peta mengikuti jumlah yang diminta.
                foreach ($geometri['features'] as &$f) {
                    if (isset($f['properties']['jumlah'])) {
                        $f['properties']['jumlah'] = $diminta;
                    }
                }
                unset($f);
                $kapasitas['jumlah'] = $diminta;
                $kapasitas['komposisi'] = KapasitasLahan::skalaKomposisi($kapasitas['komposisi'] ?? [], $diminta);
                if (isset($kapasitas['parkir'])) {
                    $kapasitas['parkir']['butuh'] = $this->kapasitas->butuhParkir($tipe, $diminta, $asumsi);
                }
                $kapasitas['kepadatan_per_ha'] = $luas > 0 ? round($diminta / ($luas / 10000), 1) : null;
            }
        }

        // Ukuran yang akhirnya dipakai setelah penyesuaian target (dikirim ke klien sebagai target.ukuran).
        $ukuran = match ($tipe) {
            'rumah' => ['nama' => 'lebar_kavling', 'nilai' => (float) $asumsi['lebar_kavling']],
            'kos' => ['nama' => 'luas_kamar', 'nilai' => (float) $asumsi['luas_kamar']],
            default => ['nama' => 'luas_rata_unit', 'nilai' => round($this->kapasitas->luasRataUnit($asumsi), 1)],
        };

        return [$kapasitas, $geometri, $zona, $luasTaman, $aksesFc, $asumsi, [
            'diminta' => $diminta,
            'tercapai' => $tercapai,
            'jumlah' => (int) $kapasitas['jumlah'],
            'maks' => $maks,
            'kunci_ukuran' => $target['kunci_ukuran'],
            'lantai' => $tipe === 'rumah' ? null : (int) ($kapasitas['lantai'] ?? 0),
            'ukuran' => $ukuran,
        ]];
    }

    /**
     * Ringkasan inti tangga/lift dari fitur gedung (sama dengan IntiGedung::ringkas). Dipakai setelah pangkasGedung,
     * karena inti yang tidak lagi menempel unit sudah dihapus. Setiap inti dihitung sebagai satu tangga; inti ber-fungsi lift
     * juga menambah hitungan lift.
     *
     * @param list<array<string, mixed>> $fitur
     */
    private static function hitungInti(array $fitur): array
    {
        $hasil = ['lift' => 0, 'tangga' => 0, 'slot' => 0];
        foreach ($fitur as $f) {
            $p = $f['properties'] ?? [];
            if (($p['jenis'] ?? null) !== 'inti' || ! in_array($p['fungsi'] ?? null, ['lift', 'tangga'], true)) {
                continue;
            }
            $hasil['tangga']++;
            $hasil['lift'] += $p['fungsi'] === 'lift' ? 1 : 0;
            $hasil['slot'] += (int) ($p['slot'] ?? 0);
        }

        return $hasil;
    }

    /**
     * Pangkas denah gedung kos/apartemen menjadi `$perLantai` unit: unit pertama (urut mengelilingi pusat zona; bila ada inti
     * tangga/lift, urut dari yang terdekat ke inti utama), jadi yang tersisa berupa satu potongan gedung yang utuh, dipertahankan,
     * sisanya dihapus. Koridor dipotong ke sekitar unit yang tersisa; inti utama selalu dipertahankan, inti lain bila masih menempel,
     * halaman dalam (void) dihapus karena gedung tidak lagi melingkar.
     *
     * @param  array<string, mixed>  $geometri
     * @return array{0: array<string, mixed>, 1: float} [geometri baru, luas tapak gedung yang hilang (m²)]
     */
    private function pangkasGedung(string $tipe, array $geometri, int $perLantai): array
    {
        $fitur = $geometri['features'];
        $unit = array_keys(array_filter($fitur, fn ($f) => ($f['properties']['jenis'] ?? null) === 'unit'));
        if ($perLantai <= 0 || count($unit) <= $perLantai) {
            return [$geometri, 0.0];
        }
        $geo = fn (int $i): string => (string) json_encode($fitur[$i]['geometry']);
        $utm = self::UTM;
        // Dengan inti (tangga/lift): unit diurut dari yang terdekat ke inti utama, jadi potongan gedung yang tersisa tumbuh dari
        // inti itu dan selalu punya tangga. Inti utama = inti tangga/lift pertama (zona pertama).
        $utama = null;
        foreach ($fitur as $i => $f) {
            if (($f['properties']['jenis'] ?? null) === 'inti' && in_array($f['properties']['fungsi'] ?? null, ['lift', 'tangga'], true)) {
                $utama = $i;
                break;
            }
        }
        if ($utama !== null) {
            // [POSTGIS] Urutkan unit menurut jarak (meter, UTM) ke inti utama. json_array_elements_text WITH ORDINALITY
            // membuka larik GeoJSON unit menjadi baris bernomor 1..n, jadi hasilnya bisa dipetakan balik ke indeks $unit.
            $urut = DB::select(
                "WITH c AS (SELECT ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(?), 4326), {$utm}) AS g)
                 SELECT x.i FROM json_array_elements_text(?::json) WITH ORDINALITY AS x(e, i), c
                 ORDER BY ST_Distance(ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(x.e), 4326), {$utm}), c.g), x.i",
                [$geo($utama), json_encode(array_map($geo, $unit))],
            );
            $unit = array_map(fn ($r) => $unit[(int) $r->i - 1], $urut);
        }
        $simpan = array_slice($unit, 0, $perLantai);
        $buang = array_slice($unit, $perLantai);
        $lebarKoridor = self::n(KapasitasLahan::LEBAR_KORIDOR[$tipe] + 0.5);
        $jarakInti = self::n(KapasitasLahan::LEBAR_KORIDOR[$tipe] + 1.0);

        // [POSTGIS] Luas unit yang dibuang dan gabungan unit yang disimpan (UTM), sekali jalan.
        // $tanda membuat deretan placeholder "ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(?), 4326), 32748)" sebanyak isi daftar.
        $tanda = fn (array $daftar) => implode(',', array_fill(0, count($daftar), 'ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(?), 4326), '.$utm.')'));
        $r = DB::selectOne(
            'SELECT (SELECT COALESCE(sum(ST_Area(g)), 0) FROM unnest(ARRAY['.$tanda($buang).']) AS g) AS luas_buang,
                    ST_AsEWKT(ST_Union(ARRAY['.$tanda($simpan).'])) AS simpan',
            [...array_map($geo, $buang), ...array_map($geo, $simpan)],
        );
        $berkurang = (float) $r->luas_buang;
        $simpanEwkt = (string) $r->simpan;

        foreach ($fitur as $i => $f) {
            $jenis = $f['properties']['jenis'] ?? null;
            if (! in_array($jenis, ['koridor', 'inti', 'void'], true) || $i === $utama) {
                continue;
            }
            // [POSTGIS] Per fitur pendukung: koridor dipotong ke penyangga unit tersisa (ST_Buffer + ST_Intersection);
            // inti dipertahankan bila masih dalam jarak $jarakInti m (ST_DWithin, UTM); void selalu dibuang (POLYGON EMPTY).
            // `hilang` = luas yang hilang (m²), mengurangi tapak gedung.
            $g = DB::selectOne(
                "WITH a AS (SELECT ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(?), 4326), {$utm}) AS g),
                      s AS (SELECT ST_GeomFromEWKT(?) AS g),
                      b AS (SELECT CASE ? WHEN 'koridor' THEN ST_CollectionExtract(ST_Intersection(a.g, ST_Buffer(s.g, {$lebarKoridor})), 3)
                                          WHEN 'inti' THEN CASE WHEN ST_DWithin(a.g, s.g, {$jarakInti}) THEN a.g ELSE ST_GeomFromText('POLYGON EMPTY', {$utm}) END
                                          ELSE ST_GeomFromText('POLYGON EMPTY', {$utm}) END AS g FROM a, s)
                 SELECT ST_Area(a.g) - ST_Area(b.g) AS hilang, ST_Area(b.g) AS luas, ST_AsGeoJSON(ST_Transform(b.g, 4326), 6) AS geo FROM a, b",
                [$geo($i), $simpanEwkt, $jenis],
            );
            $berkurang += max(0.0, (float) $g->hilang);
            if ((float) $g->luas < 1) {
                unset($fitur[$i]);
            } else {
                $fitur[$i]['geometry'] = json_decode((string) $g->geo);
            }
        }
        foreach ($buang as $i) {
            unset($fitur[$i]);
        }
        $geometri['features'] = array_values($fitur);

        return [$geometri, $berkurang];
    }

    // ===== [BAGIAN] Analisis lokasi: zonasi, intensitas, banjir, persona =====

    /**
     * [DATA] Zona RDTR yang paling luas menutupi lahan (hanya DKI). Teks KDB/KLB bertingkat dibaca dari *_teks
     * (disimpan DataNyataSeeder); angka tunggal dari kdb/klb.
     *
     * @return array{zona: string, subzona: ?string, porsi: float, kdb: ?float, klb: ?float, kdb_teks: ?string, klb_teks: ?string, bukan_hunian: bool}|null
     */
    private function zonasi(string $geojson, float $luas): ?array
    {
        // [POSTGIS] Poligon zonasi (fitur_peta, layer 'zonasi') yang bersinggungan dengan lahan (ST_Intersects memakai
        // indeks GIST), diurut menurut luas irisan dalam m² (ST_Intersection lalu ::geography); ambil yang terbesar.
        $z = DB::selectOne(
            "WITH l AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON(?), 4326) AS g)
             SELECT f.atribut->>'zona' AS zona, f.atribut->>'kode_subzona' AS subzona,
                    (f.atribut->>'kdb')::float AS kdb, (f.atribut->>'klb')::float AS klb,
                    f.atribut->>'kdb_teks' AS kdb_teks, f.atribut->>'klb_teks' AS klb_teks, (f.atribut->>'kdh')::float AS kdh,
                    ST_Area(ST_Intersection(f.geom, l.g)::geography) AS irisan
             FROM fitur_peta f, l
             WHERE f.layer_id = 'zonasi' AND f.atribut->>'zona' IS NOT NULL AND ST_Intersects(f.geom, l.g)
             ORDER BY irisan DESC LIMIT 1",
            [$geojson],
        );

        if (! $z || ! $z->zona) {
            return null;
        }

        // Zona yang tidak untuk hunian -> estimasi hanya ilustrasi (memunculkan catatan di __invoke).
        $bukanHunian = in_array($z->zona, [
            'Zona Badan Air', 'Zona Pertahanan dan Keamanan', 'Zona Transportasi', 'Zona Hutan Lindung',
            'Zona Ekosistem Mangrove', 'Zona Pembangkit Tenaga Listrik', 'Zona Perlindungan Setempat', 'Zona Konservasi',
            'Zona Ruang Terbuka Hijau',
        ], true);

        return [
            'zona' => $z->zona,
            'subzona' => $z->subzona,
            'porsi' => $luas > 0 ? round(min(1, (float) $z->irisan / $luas), 3) : 0.0,
            'kdb' => $z->kdb === null ? null : (float) $z->kdb,
            'klb' => $z->klb === null ? null : (float) $z->klb,
            'kdb_teks' => $z->kdb_teks,
            'klb_teks' => $z->klb_teks,
            'kdh' => $z->kdh === null ? null : (float) $z->kdh,
            'bukan_hunian' => $bukanHunian,
        ];
    }

    /**
     * [RUMUS] KDB (%) dan KLB yang dipakai. Urutan sumber: angka tunggal RDTR -> teks bertingkat RDTR (dibaca
     * KapasitasLahan::intensitas menurut luas persil dan Alternatif 1/2) -> [CADANGAN] ASUMSI_INTENSITAS per tipe.
     * Luas persil: satu kavling untuk rumah tapak, seluruh lahan untuk kos/apartemen.
     *
     * KDH (%) hanya dari RDTR; di luar DKI null (tidak diperiksa).
     *
     * @return array{kdb: float, klb: float, kdh: ?float, sumber: string, alternatif: int, luas_persil_m2: float}
     */
    private function intensitas(string $tipe, ?array $zonasi, array $asumsi, float $luas): array
    {
        $persil = $tipe === 'rumah' ? $asumsi['lebar_kavling'] * $asumsi['panjang_kavling'] : $luas;
        $alt = KapasitasLahan::ALTERNATIF[$tipe];

        $kdb = null;
        $klb = null;
        if ($zonasi) {
            $kdb = $zonasi['kdb'] ?? KapasitasLahan::intensitas($zonasi['kdb_teks'], $persil, $alt);
            $klb = $zonasi['klb'] ?? KapasitasLahan::intensitas($zonasi['klb_teks'], $persil, $alt);
        }

        // Hanya bila KDB dan KLB sama-sama didapat dari RDTR; bila salah satu kosong, keduanya memakai asumsi.
        $dariZona = $kdb !== null && $klb !== null;

        return [
            'kdb' => $dariZona ? $kdb : KapasitasLahan::ASUMSI_INTENSITAS[$tipe]['kdb'],
            'klb' => $dariZona ? $klb : KapasitasLahan::ASUMSI_INTENSITAS[$tipe]['klb'],
            'kdh' => $zonasi['kdh'] ?? null,
            'sumber' => $dariZona ? 'RDTR DKI 2022' : 'asumsi',
            'alternatif' => $alt,
            'luas_persil_m2' => round($persil, 1),
        ];
    }

    /**
     * [FR-03] [DATA] Risiko banjir lahan (layer Historis & Risiko): porsi luas lahan yang masuk area rawan InaRISK
     * (fitur jenis 'banjir_tampil'), tingkat rawan tertinggi (1 rendah … 3 tinggi), dan apakah ada titik/area genangan
     * BNPB 2020 (jenis 'genangan') di dalam lahan.
     *
     * @return array{porsi_rawan: float, tingkat_maks: ?int, genangan_2020: bool}
     */
    private function banjir(string $geojson, float $luas): array
    {
        // [POSTGIS] Poligon rawan yang bersinggungan disatukan dulu (ST_Union + ST_MakeValid) supaya irisan yang tumpang
        // tindih tidak terhitung dua kali, lalu luas irisannya dengan lahan dihitung dalam m² (::geography).
        $b = DB::selectOne(
            "WITH l AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON(?), 4326) AS g),
                  b AS (SELECT f.geom, (f.atribut->>'tingkat')::int AS tingkat FROM fitur_peta f, l
                        WHERE f.jenis = 'banjir_tampil' AND ST_Intersects(f.geom, l.g))
             SELECT ST_Area(ST_Intersection((SELECT ST_Union(ST_MakeValid(b.geom)) FROM b), l.g)::geography) AS irisan,
                    (SELECT max(tingkat) FROM b) AS tingkat,
                    EXISTS (SELECT 1 FROM fitur_peta f WHERE f.jenis = 'genangan' AND ST_Intersects(f.geom, l.g)) AS genangan
             FROM l",
            [$geojson],
        );

        return [
            'porsi_rawan' => $b && $b->irisan && $luas > 0 ? round(min(1, (float) $b->irisan / $luas), 3) : 0.0,
            'tingkat_maks' => $b && $b->tingkat !== null ? (int) $b->tingkat : null,
            'genangan_2020' => (bool) ($b->genangan ?? false),
        ];
    }

    /**
     * [FR-09] Kecocokan persona dengan aturan wilayah (TBD-09): fasilitas utama di dalam lahan atau paling jauh 2,5 km dari batasnya.
     *
     * Dua putaran:
     *   1. Persona asli (InspectController::FASILITAS: jenis fasilitas utama per persona) -> fasilitas terdekat dari batas
     *      lahan, jumlah fasilitas di dalam lahan, dan cocok/tidak menurut PersonaScoring::cocokWilayah.
     *   2. [SUBPREF] Persona fase 6 (Family/Wellness/Investor) memakai subpreferensi bawaan (SUB_BAWAAN): SEMUA grup kebutuhan
     *      harus <= BATAS_WILAYAH (2.500 m). `terdekat` untuk persona ini = kebutuhan yang paling jauh (penentu cocok/tidak).
     *
     * @return array{0: array<string, bool>, 1: array<string, ?array{nama: string, meter: int}>, 2: array<string, int>}
     *         [cocok per persona, fasilitas terdekat per persona, jumlah fasilitas di dalam lahan per persona]
     */
    private function persona(string $geojson, ?string $kualitasUdara): array
    {
        $cocok = [];
        $terdekat = [];
        $jumlah = [];
        foreach (InspectController::FASILITAS as $p => $jenis) {
            $tanda = implode(',', array_fill(0, count($jenis), '?'));
            $syarat = str_replace('atribut', 'f.atribut', InspectController::SYARAT[$p] ?? '');
            // [POSTGIS] Fasilitas terdekat ke lahan memakai operator KNN `<->` (indeks GIST, urutan jarak derajat 4326)
            // sebagai pengurut cepat, lalu jaraknya diukur ulang dalam meter dengan ST_Distance(::geography) ke BATAS
            // lahan (0 bila di dalam). Subquery `n` = jumlah fasilitas sejenis di dalam lahan (ST_Intersects).
            $b = DB::selectOne(
                "WITH l AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON(?), 4326) AS g)
                 SELECT f.nama, ST_Distance(f.geom::geography, l.g::geography) AS meter,
                        (SELECT count(*) FROM fitur_peta f2 WHERE f2.jenis IN ({$tanda}) ".str_replace('f.atribut', 'f2.atribut', $syarat)." AND ST_Intersects(f2.geom, l.g)) AS n
                 FROM fitur_peta f, l
                 WHERE f.jenis IN ({$tanda}) {$syarat}
                 ORDER BY f.geom <-> l.g LIMIT 1",
                [$geojson, ...$jenis, ...$jenis],
            );
            $terdekat[$p] = $b ? ['nama' => (string) $b->nama, 'meter' => (int) round((float) $b->meter)] : null;
            $jumlah[$p] = $b ? (int) $b->n : 0;
            // [RUMUS] Aturan cocok wilayah (<= 2,5 km dari batas; Zen juga memakai kualitas udara) ada di PersonaScoring.
            $cocok[$p] = $this->skor->cocokWilayah($p, $b ? (float) $b->meter : null, $kualitasUdara);
        }

        // Persona baru (fase 6) dengan subpreferensi bawaan: setiap kebutuhan paling jauh 2,5 km dari batas lahan.
        foreach (PersonaScoring::PERSONA as $p) {
            if (isset(InspectController::FASILITAS[$p])) {
                continue;
            }
            [$cocok[$p], $terdekat[$p], $jumlah[$p]] = [true, null, 0];
            // [SUBPREF] Satu query per grup kebutuhan (potongan WHERE dari PersonaScoring::grupJarak); pola KNN sama seperti di atas.
            foreach (PersonaScoring::grupJarak($p, PersonaScoring::SUB_BAWAAN[$p], 'f.') as $syarat) {
                $b = DB::selectOne(
                    "WITH l AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON(?), 4326) AS g)
                     SELECT f.nama, ST_Distance(f.geom::geography, l.g::geography) AS meter,
                            (SELECT count(*) FROM fitur_peta f, l WHERE {$syarat} AND ST_Intersects(f.geom, l.g)) AS n
                     FROM fitur_peta f, l WHERE {$syarat} ORDER BY f.geom <-> l.g LIMIT 1",
                    [$geojson],
                );
                $meter = $b ? (int) round((float) $b->meter) : null;
                $jumlah[$p] += $b ? (int) $b->n : 0;
                $cocok[$p] = $cocok[$p] && $meter !== null && $meter <= PersonaScoring::BATAS_WILAYAH;
                if ($meter !== null && ($terdekat[$p] === null || $meter > $terdekat[$p]['meter'])) {
                    $terdekat[$p] = ['nama' => (string) $b->nama, 'meter' => $meter];
                }
            }
        }

        return [$cocok, $terdekat, $jumlah];
    }

    /** Format angka gaya Indonesia untuk teks catatan: 1 desimal, koma desimal, tanpa ",0" di belakang (60,0 -> "60"). */
    private static function angka(float $x): string
    {
        return rtrim(rtrim(number_format($x, 1, ',', '.'), '0'), ',');
    }

    /** Angka yang sudah dijepit (float) ditulis langsung ke SQL; masukan teks tetap lewat binding. */
    private static function n(float $x): string
    {
        return sprintf('%.6F', $x);
    }

    // ===== [BAGIAN] Grid petak (kavling & slot parkir) =====

    /**
     * [POSTGIS] [RUMUS] Petak-petak persegi panjang di dalam poligon (UTM 48S, EWKT), diputar searah sisi terpanjangnya, berpola
     * lorong/jalan + dua baris petak saling membelakangi. Dipakai untuk kavling rumah dan slot parkir.
     * Hanya petak yang utuh di dalam poligon yang dikembalikan, terurut per blok, baris, lalu kolom.
     *
     * Cara kerja (satu query SQL): poligon diputar sehingga arah deret mendatar -> dibuat grid blok (lorong + 2 baris petak,
     * tinggi blok = lorong + 2 x panjang) -> petak yang tertutup penuh oleh poligon (ST_CoveredBy, toleransi 5 cm) disimpan
     * -> diputar balik dan diubah ke 4326. Pita lorong tiap blok dikembalikan sebagai `jalan`.
     *
     * @param  float  $lebar  lebar petak (m), mis. lebar kavling atau lebar slot parkir
     * @param  float  $panjang  kedalaman petak (m)
     * @param  float  $lorong  lebar jalan/lorong di antara dua baris petak (m)
     * @param  float  $sudut  sudut slot parkir (90 = tegak lurus; < 89,5 = slot miring jajar genjang)
     * @param  int  $maksBaris  Max Run: tiap N slot disela satu kolom kosong (0/1 = tanpa sela)
     * @param  bool  $kunciDunia  true = grid dikunci ke kelipatan ukuran di koordinat dunia; false = ke tepi zona
     * @param  ?float  $arah  arah deret yang dikunci pengguna (derajat dari utara), null = sisi terpanjang
     *
     * @return array{petak: list<object>, jalan: list<string>, jalan_ewkt: list<string>}
     */
    private function petak(string $ewkt, float $lebar, float $panjang, float $lorong, float $sudut = 90.0, int $maksBaris = 0, bool $kunciDunia = true, ?float $arah = null): array
    {
        // Arah deret: dikunci pengguna (derajat dari utara) atau mengikuti sisi terpanjang amplop berorientasi zona.
        $azKunci = $arah !== null ? self::n(deg2rad($arah)) : null;
        // Slot miring: jarak antar slot, tebal deret, dan lorong berubah; tiap slot menjadi jajar genjang (geser = pergeseran sisi atasnya).
        $geser = 0.0;
        if ($sudut < 89.5) {
            $m = KapasitasLahan::slotMiring($lebar, $panjang, $lorong, $sudut);
            [$lebar, $panjang, $lorong, $geser] = [$m['pitch'], $m['kedalaman'], $m['lorong'], $m['geser']];
        }
        // [RUMUS] $per = tinggi satu blok = lorong + 2 baris petak saling membelakangi.
        [$w, $p, $j, $per] = array_map([self::class, 'n'], [$lebar, $panjang, $lorong, $lorong + 2 * $panjang]);
        $sh = self::n($geser);
        $utm = self::UTM;
        // Potongan SQL koordinat petak: kolom k, blok b, baris s (0 = di bawah, 1 = di atas, saling membelakangi).
        $x = "(blok.x0 + k * {$w})";
        $y0 = "(blok.y0 + blok.b * {$per} + {$j} + s * {$p})";
        $bentuk = $geser > 0.0
            ? "ST_SetSRID(ST_MakePolygon(ST_MakeLine(ARRAY[ST_MakePoint({$x} + s * {$sh}, {$y0}), ST_MakePoint({$x} + s * {$sh} + {$w}, {$y0}), ST_MakePoint({$x} + (1 - s) * {$sh} + {$w}, {$y0} + {$p}), ST_MakePoint({$x} + (1 - s) * {$sh}, {$y0} + {$p}), ST_MakePoint({$x} + s * {$sh}, {$y0})])), {$utm})"
            : "ST_MakeEnvelope({$x}, {$y0}, blok.x0 + (k + 1) * {$w}, {$y0} + {$p}, {$utm})";
        // Grid dikunci ke kelipatan ukuran petak di koordinat dunia (petak tidak bergeser saat lahan ditarik), atau ke tepi zona
        // sendiri (gedung kos pola grid: blok yang tebalnya pas beberapa deret terisi penuh, kamar ikut zona saat ditarik).
        [$asalX, $asalY] = $kunciDunia
            ? ["floor(ST_XMin(g) / {$w}) * {$w}", "floor(ST_YMin(g) / {$per}) * {$per}"]
            : ['ST_XMin(g)', 'ST_YMin(g)'];
        // Max Run: setiap deret `maksBaris` slot disela satu kolom kosong.
        $selaan = $maksBaris >= 2 ? ' AND mod(k, '.($maksBaris + 1).') <> '.$maksBaris : '';

        // [POSTGIS] CTE berurutan: l (lahan) -> o (amplop berorientasi, ST_OrientedEnvelope) -> sudut0/sudut (azimut
        // sisi terpanjang lewat ST_Azimuth, atau arah kunci pengguna) -> r (diputar, ST_Rotate) -> e (batas) -> blok (generate_series) -> petak & jalan.
        // Titik putar tetap (700000, 9300000) di UTM 48S supaya grid stabil antar-permintaan.
        $baris = DB::select(
            "WITH l AS (SELECT ST_GeomFromEWKT(?) AS g),
             o AS (SELECT g, ST_SetSRID(ST_MakePoint(700000, 9300000), {$utm}) AS pusat, ST_ExteriorRing(ST_OrientedEnvelope(g)) AS cincin FROM l),
             sudut0 AS (
                 SELECT g, pusat,
                        ".($azKunci ?? "CASE WHEN ST_Distance(ST_PointN(cincin, 1), ST_PointN(cincin, 2)) >= ST_Distance(ST_PointN(cincin, 2), ST_PointN(cincin, 3))
                             THEN ST_Azimuth(ST_PointN(cincin, 1), ST_PointN(cincin, 2))
                             ELSE ST_Azimuth(ST_PointN(cincin, 2), ST_PointN(cincin, 3)) END")." AS az
                 FROM o
             ),
             -- Arah dinormalkan ke [0, pi) dan diputar terhadap titik tetap, lalu grid dikunci ke kelipatan ukuran petak:
             -- saat lahan ditarik, petak yang sudah ada tidak bergeser, hanya bertambah/berkurang di tepi.
             sudut AS (SELECT g, pusat, az - pi() * floor(az / pi()) AS az FROM sudut0),
             r AS (SELECT ST_Rotate(g, az - pi() / 2, pusat) AS g, az, pusat FROM sudut),
             e AS (SELECT g, ST_Buffer(g, 0.05) AS gb, az, pusat, {$asalX} AS x0, {$asalY} AS y0, ST_XMax(g) AS x1, ST_YMax(g) AS y1 FROM r),
             blok AS (SELECT e.*, b FROM e, generate_series(0, ceil((e.y1 - e.y0) / {$per})::int) AS b),
             petak AS (
                 SELECT blok.gb, blok.az, blok.pusat, blok.b, k, s,
                        {$bentuk} AS kotak
                 FROM blok, generate_series(0, ceil((blok.x1 - blok.x0) / {$w})::int) AS k, generate_series(0, 1) AS s
             ),
             jalan AS (
                 SELECT blok.az, blok.pusat,
                        ST_Intersection(blok.g, ST_MakeEnvelope(blok.x0, blok.y0 + blok.b * {$per}, blok.x1, blok.y0 + blok.b * {$per} + {$j}, {$utm})) AS kotak
                 FROM blok
             )
             SELECT 'petak' AS jenis, b, k, s, ST_AsGeoJSON(ST_Transform(ST_Rotate(kotak, pi() / 2 - az, pusat), 4326), 6) AS geo,
                    ST_AsEWKT(ST_Rotate(kotak, pi() / 2 - az, pusat)) AS ewkt
             FROM petak WHERE ST_CoveredBy(kotak, gb){$selaan}
             UNION ALL
             SELECT 'jalan', 0, 0, 0, ST_AsGeoJSON(ST_Transform(ST_Rotate(kotak, pi() / 2 - az, pusat), 4326), 6), ST_AsEWKT(ST_Rotate(kotak, pi() / 2 - az, pusat))
             FROM jalan WHERE NOT ST_IsEmpty(kotak) AND ST_Area(kotak) > 1
             ORDER BY 2, 4, 3",
            [$ewkt],
        );

        return [
            'petak' => array_values(array_filter($baris, fn ($b) => $b->jenis === 'petak')),
            'jalan' => array_map(fn ($b) => $b->geo, array_values(array_filter($baris, fn ($b) => $b->jenis === 'jalan'))),
            'jalan_ewkt' => array_map(fn ($b) => (string) $b->ewkt, array_values(array_filter($baris, fn ($b) => $b->jenis === 'jalan'))),
        ];
    }

    /**
     * Bungkus teks GeoJSON geometri + properti menjadi satu GeoJSON Feature (untuk FeatureCollection respons).
     *
     * @return array<string, mixed>
     */
    private static function fitur(string $geo, array $properti): array
    {
        return ['type' => 'Feature', 'properties' => $properti, 'geometry' => json_decode($geo)];
    }

    // ---------------------------------------------------------------------------------------------------------
    // ===== [BAGIAN] Pembantu geometri UTM =====
    // Pembantu geometri (semua dalam UTM 48S, dipertukarkan sebagai EWKT; angka ditulis lewat n(), teks lewat binding)
    // Catatan kinerja: tiap pembantu = satu query PostGIS kecil; geometri tidak pernah diolah di PHP.
    // ---------------------------------------------------------------------------------------------------------

    /** Poligon kosong (UTM) sebagai nilai awal gabungan/irisan. */
    private const KOSONG = 'SRID=32748;POLYGON EMPTY';

    /**
     * [POSTGIS] GeoJSON 4326 -> EWKT UTM 48S (meter). ST_MakeValid memperbaiki poligon cacat, ST_CollectionExtract(…, 3)
     * hanya menyisakan bagian poligon (membuang garis/titik sisa perbaikan).
     */
    private function keUtm(string $geojson): string
    {
        return (string) DB::selectOne(
            'SELECT ST_AsEWKT(ST_CollectionExtract(ST_MakeValid(ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(?), 4326), '.self::UTM.')), 3)) AS g',
            [$geojson],
        )->g;
    }

    /** [POSTGIS] EWKT UTM -> teks GeoJSON EPSG:4326 (6 desimal ≈ presisi 10 cm) untuk dikirim ke klien. */
    private function keGeo(string $ewkt): string
    {
        return (string) DB::selectOne('SELECT ST_AsGeoJSON(ST_Transform(ST_GeomFromEWKT(?), 4326), 6) AS g', [$ewkt])->g;
    }

    /** [POSTGIS] Luas (m²) geometri UTM: ST_Area planar, karena satuan UTM sudah meter. */
    private function luasUtm(string $ewkt): float
    {
        return (float) DB::selectOne('SELECT ST_Area(ST_GeomFromEWKT(?)) AS a', [$ewkt])->a;
    }

    /** Operasi dua geometri (ST_Intersection / ST_Difference / ST_Union), hasilnya hanya bagian poligon. */
    private function op(string $fungsi, string $a, string $b): string
    {
        // Daftar putih nama fungsi: nama fungsi ditempel langsung ke SQL, jadi tidak boleh berasal dari masukan bebas.
        $fungsi = in_array($fungsi, ['ST_Intersection', 'ST_Difference', 'ST_Union'], true) ? $fungsi : 'ST_Intersection';

        return (string) DB::selectOne(
            "SELECT ST_AsEWKT(ST_CollectionExtract(ST_MakeValid({$fungsi}(ST_MakeValid(ST_GeomFromEWKT(?)), ST_MakeValid(ST_GeomFromEWKT(?)))), 3)) AS g",
            [$a, $b],
        )->g;
    }

    /**
     * [POSTGIS] Penyangga (buffer) $d meter: positif = membesar, negatif = mengecil (dipakai untuk sempadan, tebal gedung,
     * pagar). Sudut tajam dipertahankan (join=mitre) supaya bentuk persegi tidak membulat.
     */
    private function buf(string $a, float $d): string
    {
        return (string) DB::selectOne(
            "SELECT ST_AsEWKT(ST_CollectionExtract(ST_Buffer(ST_GeomFromEWKT(?), ".self::n($d).", 'join=mitre mitre_limit=5'), 3)) AS g",
            [$a],
        )->g;
    }

    /**
     * Bingkai lokal sebuah poligon: arah sisi terpanjang (dinormalkan ke [0, pi)), titik putar = pusatnya, dan kotak
     * batas setelah diputar sehingga sisi terpanjang mendatar. Zona bawaan disusun di bingkai ini lalu diputar balik.
     */
    private function bingkai(string $ewkt): object
    {
        return DB::selectOne(
            "WITH l AS (SELECT ST_GeomFromEWKT(?) AS g),
             c AS (SELECT g, ST_Centroid(g) AS p, ST_ExteriorRing(ST_OrientedEnvelope(g)) AS r FROM l),
             s AS (SELECT g, p, CASE WHEN ST_Distance(ST_PointN(r, 1), ST_PointN(r, 2)) >= ST_Distance(ST_PointN(r, 2), ST_PointN(r, 3))
                                     THEN ST_Azimuth(ST_PointN(r, 1), ST_PointN(r, 2))
                                     ELSE ST_Azimuth(ST_PointN(r, 2), ST_PointN(r, 3)) END AS az0 FROM c),
             t AS (SELECT g, p, coalesce(az0, 0) - pi() * floor(coalesce(az0, 0) / pi()) AS az FROM s),
             r AS (SELECT p, az, ST_Rotate(g, az - pi() / 2, p) AS rg FROM t)
             SELECT az, ST_X(p) AS px, ST_Y(p) AS py, ST_XMin(rg) AS x0, ST_YMin(rg) AS y0, ST_XMax(rg) AS x1, ST_YMax(rg) AS y1 FROM r",
            [$ewkt],
        );
    }

    /** Kotak batas $ewkt di dalam bingkai $b. @return array{0: float, 1: float, 2: float, 3: float} */
    private function batasDalam(string $ewkt, object $b): array
    {
        $r = DB::selectOne(
            'WITH r AS (SELECT ST_Rotate(ST_GeomFromEWKT(?), '.self::n((float) $b->az).' - pi() / 2, ST_SetSRID(ST_MakePoint('.self::n((float) $b->px).', '.self::n((float) $b->py).'), '.self::UTM.')) AS g)
             SELECT ST_XMin(g) AS x0, ST_YMin(g) AS y0, ST_XMax(g) AS x1, ST_YMax(g) AS y1 FROM r',
            [$ewkt],
        );

        return [(float) $r->x0, (float) $r->y0, (float) $r->x1, (float) $r->y1];
    }

    /** Persegi panjang [x0, x1] x [y0, y1] di bingkai $b, diputar balik ke UTM. */
    private function kotak(object $b, float $x0, float $y0, float $x1, float $y1): string
    {
        [$a, $c, $d, $e, $az, $px, $py] = array_map([self::class, 'n'], [min($x0, $x1), min($y0, $y1), max($x0, $x1), max($y0, $y1), (float) $b->az, (float) $b->px, (float) $b->py]);
        $utm = self::UTM;

        return (string) DB::selectOne(
            "SELECT ST_AsEWKT(ST_Rotate(ST_MakeEnvelope({$a}, {$c}, {$d}, {$e}, {$utm}), pi() / 2 - {$az}, ST_SetSRID(ST_MakePoint({$px}, {$py}), {$utm}))) AS g",
        )->g;
    }

    /** Juring dari titik ($px, $py) mulai utara searah jarum jam sebesar $porsi x 360 derajat (untuk memotong gedung keliling ke batas KDB). */
    private function juring(float $px, float $py, float $porsi): string
    {
        // [RUMUS] Busur 36 ruas berjari-jari 5 km (pasti melampaui lahan maks 20 ha), sudut dari utara: x = sin, y = cos.
        $titik = [[$px, $py]];
        $n = 36;
        for ($k = 0; $k <= $n; $k++) {
            $a = 2 * M_PI * $porsi * $k / $n;
            $titik[] = [$px + 5000 * sin($a), $py + 5000 * cos($a)];
        }
        $titik[] = [$px, $py];
        $wkt = 'POLYGON(('.implode(',', array_map(fn ($t) => self::n($t[0]).' '.self::n($t[1]), $titik)).'))';

        return (string) DB::selectOne('SELECT ST_AsEWKT(ST_MakeValid(ST_GeomFromText(?, '.self::UTM.'))) AS g', [$wkt])->g;
    }

    /** Pecah geometri menjadi poligon-poligon tunggal yang disederhanakan; yang lebih kecil dari $min m² dibuang. @return list<string> */
    private function pecah(string $ewkt, float $min = 1.0): array
    {
        // [POSTGIS] ST_Dump memecah MultiPolygon; ST_SimplifyPreserveTopology toleransi 0,25 m; urut dari yang terluas.
        $baris = DB::select(
            'SELECT ST_AsEWKT(ST_SimplifyPreserveTopology(d.geom, 0.25)) AS g FROM ST_Dump(ST_GeomFromEWKT(?)) AS d
             WHERE ST_Area(d.geom) >= '.self::n($min).' ORDER BY ST_Area(d.geom) DESC',
            [$ewkt],
        );

        return array_map(fn ($b) => (string) $b->g, $baris);
    }

    // ===== [BAGIAN] Zona pengguna, larangan banjir, rekomendasi parkir =====

    /**
     * Zona yang ditarik pengguna: dibuat sah, dipotong ke lahan (bangunan ke lahan dikurangi sempadan), lalu tumpang tindih
     * diselesaikan dengan prioritas bangunan > parkir > taman. Nomor zona dari pengguna dipertahankan.
     * Sub-layer (`induk`) dipotong ke bentuk induknya dan menang atas induknya di dalam bentuk itu (masking).
     *
     * @param  list<array{jenis: string, geojson: string, induk: ?int}>  $masuk
     * @return array<int, array{jenis: string, ewkt: string}>
     */
    private function potongManual(array $masuk, string $lahan, string $lahanSempadan): array
    {
        $kedalaman = self::kedalamanInduk($masuk);
        // Prioritas zona: yang dikirim klien; bila kosong, bangunan (3) > parkir (2) > taman (1) seperti semula.
        $prioritas = fn (int $id): int => $masuk[$id]['prioritas'] ?? KapasitasLahan::PRIORITAS_BAWAAN[$masuk[$id]['jenis']];
        // Anak diproses lebih dulu (kedalaman terbesar dahulu), jadi anak menang atas induknya di dalam bentuk induk;
        // di antara yang sekaliber, prioritas terbesar diproses dulu (yang diproses dulu memegang daerahnya, yang lain
        // dipotong di sekelilingnya), lalu urutan di daftar.
        $urut = array_keys($masuk);
        usort($urut, fn ($a, $b) => $kedalaman[$b] <=> $kedalaman[$a] ?: $prioritas($b) <=> $prioritas($a) ?: $a <=> $b);

        // Bentuk tiap zona dipotong ke lahan (gedung ke lahan dikurangi sempadan) dan, bila sub-layer, ke bentuk induknya (masking).
        $asli = [];
        $bentuk = function (int $id) use (&$bentuk, &$asli, $masuk, $lahan, $lahanSempadan): string {
            if (isset($asli[$id])) {
                return $asli[$id];
            }
            $z = $masuk[$id];
            $g = $this->op('ST_Intersection', $this->keUtm($z['geojson']), $z['jenis'] === 'bangunan' ? $lahanSempadan : $lahan);
            if ($z['induk'] !== null) {
                $g = $this->op('ST_Intersection', $g, $bentuk($z['induk']));
            }

            return $asli[$id] = $g;
        };

        // Area larangan otomatis (banjir) dipegang lebih dulu dari semua zona: zona pengguna dan sisa taman menyesuaikan diri.
        $terisi = $this->laranganOtomatis !== null ? $this->op('ST_Intersection', $this->laranganOtomatis, $lahan) : self::KOSONG;
        $hasil = [];
        foreach ($urut as $id) {
            $z = $masuk[$id];
            $g = $bentuk($id);
            $g = $this->op('ST_Difference', $g, $terisi);
            $terisi = $this->op('ST_Union', $terisi, $g);
            $hasil[$id] = ['jenis' => $z['jenis'], 'ewkt' => $g, 'arah' => $z['arah'] ?? null];
        }

        // Isi sisa dengan taman: zona tambahan bernomor setelah zona pengguna (tidak ada di daftar klien).
        if ($this->isiSisa !== null) {
            $sisa = $this->op('ST_Difference', $lahan, $terisi);
            if ($this->luasUtm($sisa) >= 1) {
                $hasil[count($masuk)] = ['jenis' => 'taman', 'ewkt' => $sisa];
            }
        }
        ksort($hasil);
        if ($this->laranganOtomatis !== null) {
            $hasil = $this->tambahLaranganOtomatis($hasil, $lahan, false);
        }

        return $hasil;
    }

    /**
     * Rekomendasi isi lahan kosong: bila zona parkir pengguna belum cukup untuk kebutuhan slot, bagian sisa lahan (zona taman sisa
     * bernomor $idSisa) yang paling dekat ke $jangkar (gerbang pertama, atau gedung bila tanpa gerbang) dijadikan zona parkir seluas
     * kekurangannya; sisanya tetap taman. Perkiraan slot dari luas (KapasitasLahan::LUAS_PER_SLOT, sudah termasuk lorong).
     *
     * @param  array<int, array{jenis: string, ewkt: string}>  $zona
     * @return array<int, array{jenis: string, ewkt: string, isi_otomatis?: bool}>
     */
    private function rekomendasiParkir(array $zona, int $idSisa, int $butuh, string $jenisParkir, string $jangkar): array
    {
        if (($zona[$idSisa]['jenis'] ?? null) !== 'taman' || $butuh <= 0) {
            return $zona;
        }
        $perSlot = KapasitasLahan::LUAS_PER_SLOT[$jenisParkir] ?? KapasitasLahan::LUAS_PER_SLOT['mobil'];
        $ada = 0.0;
        foreach (self::saring($zona, 'parkir') as $z) {
            $ada += $this->luasUtm($z['ewkt']);
        }
        $kurang = $butuh - (int) floor($ada / $perSlot);
        $sisa = $zona[$idSisa]['ewkt'];
        $luasSisa = $this->luasUtm($sisa);
        if ($kurang <= 0 || $luasSisa < 30) {
            return $zona;
        }
        // Sedikit dilebihkan karena bentuk sisa jarang persegi panjang penuh; paling banyak seluruh sisa.
        $target = min($luasSisa, $kurang * $perSlot * 1.15);

        // Jarak dari jangkar dicari dengan bagi dua sampai luas potongannya kira-kira sama dengan target.
        $bawah = 0.0;
        $atas = 400.0;
        for ($i = 0; $i < 14; $i++) {
            $tengah = ($bawah + $atas) / 2;
            $luas = $this->luasUtm($this->op('ST_Intersection', $sisa, $this->bufPersegi($jangkar, $tengah)));
            if ($luas < $target) {
                $bawah = $tengah;
            } else {
                $atas = $tengah;
            }
        }
        $parkir = $this->op('ST_Intersection', $sisa, $this->bufPersegi($jangkar, $atas));
        if ($this->luasUtm($parkir) < 30) {
            return $zona;
        }
        $zona[$idSisa]['ewkt'] = $this->op('ST_Difference', $sisa, $parkir);
        $zona[max(array_keys($zona)) + 1] = ['jenis' => 'parkir', 'ewkt' => $parkir, 'isi_otomatis' => true];

        return $zona;
    }

    /** Penyangga bersudut tegas (titik jadi persegi, garis/poligon bersudut siku), supaya slot parkir muat utuh. */
    private function bufPersegi(string $g, float $d): string
    {
        return (string) DB::selectOne(
            "SELECT ST_AsEWKT(ST_Buffer(ST_GeomFromEWKT(?), ".self::n($d).", 'endcap=square join=mitre')) AS g",
            [$g],
        )->g;
    }

    /**
     * Area larangan bangun otomatis ditambahkan sebagai zona terakhir (bernomor setelah semua zona lain) dan, bila `$potong`,
     * zona yang ada dipotong di sekelilingnya (jalur pola; jalur zona pengguna sudah memotongnya lebih dulu).
     *
     * @param  array<int, array{jenis: string, ewkt: string}>  $zona
     * @return array<int, array{jenis: string, ewkt: string, otomatis?: bool}>
     */
    private function tambahLaranganOtomatis(array $zona, string $lahan, bool $potong): array
    {
        $larangan = $this->op('ST_Intersection', (string) $this->laranganOtomatis, $lahan);
        if ($this->luasUtm($larangan) < 1) {
            return $zona;
        }
        if ($potong) {
            foreach ($zona as $id => $z) {
                $zona[$id]['ewkt'] = $this->op('ST_Difference', $z['ewkt'], $larangan);
            }
        }
        $zona[$zona === [] ? 0 : max(array_keys($zona)) + 1] = ['jenis' => 'larangan', 'ewkt' => $larangan, 'otomatis' => true];

        return $zona;
    }

    /** Area rawan banjir InaRISK (tingkat >= $min) di dalam lahan, sebagai EWKT UTM; null bila tidak ada atau terlalu kecil. */
    private function laranganBanjir(string $geojson, int $min): ?string
    {
        $b = DB::selectOne(
            "WITH l AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON(?), 4326) AS g),
                  u AS (SELECT ST_Union(ST_MakeValid(f.geom)) AS g FROM fitur_peta f, l
                        WHERE f.jenis = 'banjir_tampil' AND (f.atribut->>'tingkat')::int >= ? AND ST_Intersects(f.geom, l.g))
             SELECT ST_AsEWKT(ST_Transform(ST_CollectionExtract(ST_MakeValid(ST_Intersection(u.g, l.g)), 3), ".self::UTM.')) AS ewkt FROM u, l WHERE u.g IS NOT NULL',
            [$geojson, $min],
        );
        if (! $b || ! $b->ewkt) {
            return null;
        }

        return $this->luasUtm((string) $b->ewkt) >= 1 ? (string) $b->ewkt : null;
    }

    /**
     * Induk tiap zona sah: nomor zona lain yang ada di daftar, bukan diri sendiri, dan rantainya tidak berputar.
     *
     * @param  list<array{induk?: ?int}>  $zona
     */
    private static function indukSah(array $zona): bool
    {
        $n = count($zona);
        foreach ($zona as $i => $z) {
            $p = $z['induk'] ?? null;
            for ($langkah = 0; $p !== null; $langkah++) {
                if ($p === $i || $p >= $n || $langkah > $n) {
                    return false;
                }
                $p = $zona[$p]['induk'] ?? null;
            }
        }

        return true;
    }

    /**
     * Kedalaman tiap zona di pohon sub-layer (0 = tanpa induk). Hanya dipanggil setelah indukSah.
     *
     * @param  list<array{induk?: ?int}>  $zona
     * @return array<int, int>
     */
    private static function kedalamanInduk(array $zona): array
    {
        $hasil = [];
        foreach ($zona as $i => $z) {
            $d = 0;
            for ($p = $z['induk'] ?? null; $p !== null; $p = $zona[$p]['induk'] ?? null) {
                $d++;
            }
            $hasil[$i] = $d;
        }

        return $hasil;
    }

    /**
     * Ubah daftar zona (EWKT UTM) menjadi FeatureCollection EPSG:4326 untuk kunci `zona` di respons. Zona < 1 m² dilewati;
     * `id` = nomor zona (sama dengan urutan zona pengguna), properti null tidak dikirim.
     *
     * @param array<int, array{jenis: string, ewkt: string, lantai?: int}> $zona @return array<string, mixed> FeatureCollection
     */
    private function fiturZona(array $zona): array
    {
        $fitur = [];
        foreach ($zona as $id => $z) {
            $luas = $this->luasUtm($z['ewkt']);
            if ($luas < 1) {
                continue;
            }
            $fitur[] = self::fitur($this->keGeo($z['ewkt']), array_filter([
                'id' => $id,
                'jenis' => $z['jenis'],
                'luas_m2' => round($luas, 1),
                'lantai' => $z['lantai'] ?? null,
                'otomatis' => ($z['otomatis'] ?? false) ? true : null,
                'isi_otomatis' => ($z['isi_otomatis'] ?? false) ? true : null,
            ], fn ($v) => $v !== null));
        }

        return ['type' => 'FeatureCollection', 'features' => $fitur];
    }

    /** Ambil zona dengan jenis tertentu saja (kunci/nomor zona dipertahankan). @param array<int, array{jenis: string, ewkt: string}> $zona @return array<int, array{jenis: string, ewkt: string}> */
    private static function saring(array $zona, string $jenis): array
    {
        return array_filter($zona, fn ($z) => $z['jenis'] === $jenis);
    }

    /**
     * [POSTGIS] Gabungan (ST_Union) semua geometri zona menjadi satu EWKT UTM; KOSONG bila daftar kosong.
     * Satu query per zona (lewat op()); untuk banyak geometri sekaligus pakai satukan().
     */
    private function gabung(array $zona): string
    {
        $g = self::KOSONG;
        foreach ($zona as $z) {
            $g = $this->op('ST_Union', $g, $z['ewkt']);
        }

        return $g;
    }

    // ---------------------------------------------------------------------------------------------------------
    // Akses: gerbang kendaraan dan pintu gedung
    // ---------------------------------------------------------------------------------------------------------
    // ===== [BAGIAN] Akses: gerbang kendaraan dan pintu gedung =====

    /** [POSTGIS] Titik lng/lat (EPSG:4326, dari klik pengguna) -> EWKT titik UTM 48S (meter). Dipakai untuk akses[] di __invoke. */
    private function titikUtm(float $lng, float $lat): string
    {
        return (string) DB::selectOne(
            'SELECT ST_AsEWKT(ST_Transform(ST_SetSRID(ST_MakePoint(?::float8, ?::float8), 4326), '.self::UTM.')) AS g',
            [$lng, $lat],
        )->g;
    }

    /** Titik pada tepi $g (termasuk tepi dalam) yang paling dekat ke $titik; $titik sendiri bila $g kosong. */
    private function tepiTerdekat(string $titik, string $g): string
    {
        return (string) DB::selectOne(
            'WITH a AS (SELECT ST_GeomFromEWKT(?) AS p, ST_GeomFromEWKT(?) AS g)
             SELECT ST_AsEWKT(CASE WHEN ST_IsEmpty(g) THEN p ELSE ST_ClosestPoint(ST_Boundary(g), p) END) AS t FROM a',
            [$titik, $g],
        )->t;
    }

    /** Gabungkan banyak EWKT dalam satu query. */
    private function satukan(array $ewkt): string
    {
        if ($ewkt === []) {
            return self::KOSONG;
        }

        return (string) DB::selectOne(
            'SELECT ST_AsEWKT(ST_CollectionExtract(ST_MakeValid(ST_Union(ARRAY(SELECT ST_GeomFromEWKT(e) FROM unnest(?::text[]) AS e))), 3)) AS g',
            [self::larik($ewkt)],
        )->g;
    }

    /** Daftar EWKT -> literal larik teks PostgreSQL '{"..","..."}' untuk dibinding sebagai ?::text[]. @param list<string> $ewkt */
    private static function larik(array $ewkt): string
    {
        return '{'.implode(',', array_map(fn ($e) => '"'.$e.'"', $ewkt)).'}';
    }

    /**
     * Pita dari $dari ke titik terdekat pada $tujuan selebar $lebar (ujung persegi supaya menyambung).
     * KOSONG bila tujuan kosong atau jaraknya kurang dari 1 m (gerbang sudah menempel jalan/parkir).
     */
    private function pita(string $dari, string $tujuan, float $lebar): string
    {
        $r = DB::selectOne(
            "WITH a AS (SELECT ST_GeomFromEWKT(?) AS p, ST_MakeValid(ST_GeomFromEWKT(?)) AS t)
             SELECT CASE WHEN ST_IsEmpty(t) OR ST_Distance(p, t) < 1 THEN NULL
                         ELSE ST_AsEWKT(ST_Buffer(ST_MakeLine(p, ST_ClosestPoint(t, p)), ".self::n($lebar / 2).", 'endcap=square')) END AS g
             FROM a",
            [$dari, $tujuan],
        );

        return $r->g ?? self::KOSONG;
    }

    /**
     * Jalan masuk dari gerbang: bila panjangnya diatur, pita lurus tegak lurus tepi ke dalam lahan sepanjang itu;
     * bila tidak, pita sampai $tujuan terdekat (jalan/parkir). Mengisi $a['panjang'] dengan panjang yang dipakai.
     */
    private function jalanMasuk(array &$a, string $lahan, string $tujuan): string
    {
        if (! $a['otomatis'] && $a['panjang'] !== null) {
            return $this->pitaKeDalam($a['ewkt'], $lahan, (float) $a['lebar'], (float) $a['panjang']);
        }

        $a['panjang'] = round((float) DB::selectOne(
            'SELECT CASE WHEN ST_IsEmpty(t) THEN 0 ELSE ST_Distance(p, t) END AS d FROM (SELECT ST_GeomFromEWKT(?) AS p, ST_MakeValid(ST_GeomFromEWKT(?)) AS t) a',
            [$a['ewkt'], $tujuan],
        )->d, 1);

        return $this->op('ST_Intersection', $this->pita($a['ewkt'], $tujuan, $a['lebar']), $lahan);
    }

    /**
     * Pita lurus dari titik di tepi $wadah, tegak lurus tepi ke arah dalam, selebar $lebar dan sepanjang $panjang,
     * dipotong ke $wadah. Arah ke dalam = dari titik ke titik terdekat pada $wadah yang diperkecil 0,5 m.
     */
    private function pitaKeDalam(string $titik, string $wadah, float $lebar, float $panjang): string
    {
        $r = DB::selectOne(
            "WITH a AS (SELECT ST_GeomFromEWKT(?) AS p, ST_GeomFromEWKT(?) AS l),
             d AS (SELECT p, l, ST_ClosestPoint(ST_Buffer(l, -0.5), p) AS q FROM a),
             v AS (SELECT p, l, (ST_X(q) - ST_X(p)) AS dx, (ST_Y(q) - ST_Y(p)) AS dy FROM d)
             SELECT CASE WHEN sqrt(dx * dx + dy * dy) < 1e-6 THEN NULL ELSE ST_AsEWKT(ST_CollectionExtract(ST_Intersection(l,
                    ST_Buffer(ST_MakeLine(p, ST_Translate(p, dx / sqrt(dx * dx + dy * dy) * ".self::n($panjang).", dy / sqrt(dx * dx + dy * dy) * ".self::n($panjang).")),
                              ".self::n($lebar / 2).", 'endcap=flat')), 3)) END AS g
             FROM v",
            [$titik, $wadah],
        );

        return $r->g ?? self::KOSONG;
    }

    /**
     * Indeks EWKT yang terpotong $g (irisan > 0,5 m²), untuk membuang kavling/unit/slot yang dilewati jalan akses.
     *
     * @param  list<string>  $ewkt
     * @return array<int, true>
     */
    private function terpotong(array $ewkt, string $g): array
    {
        if ($ewkt === [] || $this->luasUtm($g) < 0.5) {
            return [];
        }
        $baris = DB::select(
            'WITH a AS (SELECT ST_GeomFromEWKT(?) AS g)
             SELECT (u.i - 1)::int AS i FROM a, unnest(?::text[]) WITH ORDINALITY AS u(e, i)
             WHERE ST_Intersects(ST_GeomFromEWKT(u.e), a.g) AND ST_Area(ST_Intersection(ST_GeomFromEWKT(u.e), a.g)) > 0.5',
            [$g, self::larik($ewkt)],
        );

        return array_fill_keys(array_map(fn ($b) => (int) $b->i, $baris), true);
    }

    /** Indeks EWKT terdekat ke $titik dalam jarak $maks m, atau null. @param list<string> $ewkt */
    private function terdekat(array $ewkt, string $titik, float $maks): ?int
    {
        if ($ewkt === []) {
            return null;
        }
        $r = DB::selectOne(
            'WITH a AS (SELECT ST_GeomFromEWKT(?) AS p)
             SELECT (u.i - 1)::int AS i FROM a, unnest(?::text[]) WITH ORDINALITY AS u(e, i)
             WHERE ST_DWithin(ST_GeomFromEWKT(u.e), a.p, '.self::n($maks).')
             ORDER BY ST_Distance(ST_GeomFromEWKT(u.e), a.p) LIMIT 1',
            [$titik, self::larik($ewkt)],
        );

        return $r ? (int) $r->i : null;
    }

    /** Gerbang/pintu (EWKT UTM) -> FeatureCollection titik EPSG:4326 untuk kunci `akses` di respons; `id` = urutan di permintaan. @param array<int, array{jenis: string, ewkt: string, lebar: float}> $akses @return array<string, mixed> FeatureCollection titik */
    private function fiturAkses(array $akses): array
    {
        $fitur = [];
        foreach ($akses as $id => $a) {
            $fitur[] = self::fitur($this->keGeo($a['ewkt']), array_filter([
                'id' => $id, 'jenis' => $a['jenis'], 'lebar' => $a['lebar'],
                'panjang' => (float) ($a['panjang'] ?? 0),
                'otomatis' => $a['otomatis'],
            ], fn ($v) => $v !== null));
        }

        return ['type' => 'FeatureCollection', 'features' => $fitur];
    }

    // ---------------------------------------------------------------------------------------------------------
    // Rumah tapak
    // ---------------------------------------------------------------------------------------------------------
    // ===== [BAGIAN] Rumah tapak =====

    /**
     * Rumah tapak. Zona bangunan = kawasan kavling (diisi grid kavling + jalan lingkungan), zona taman = taman/fasum,
     * sisa lahan = jalan. Tanpa zona dari pengguna, zona dibuat dari pola (grid atau cluster).
     *
     * @param  ?list<array{jenis: string, geojson: string}>  $manual
     * @return array{0: array<string, mixed>, 1: array<string, mixed>, 2: array<string, mixed>, 3: float, 4: array<string, mixed>}
     */
    private function rumah(string $lahan, float $luas, array $asumsi, array $intensitas, string $pola, ?array $manual, array $akses = []): array
    {
        $jalan = (float) $asumsi['lebar_jalan'];
        $zona = $manual !== null ? $this->potongManual($manual, $lahan, $lahan) : $this->zonaRumah($lahan, $luas, $pola, $jalan);
        if ($manual === null && $this->laranganOtomatis !== null) {
            $zona = $this->tambahLaranganOtomatis($zona, $lahan, true);
        }

        $fitur = [];
        // [POSTGIS] Sisa lahan di luar semua zona (ST_Difference) digambar sebagai jalan.
        $tanah = $this->gabung($zona);
        $sisa = $this->op('ST_Difference', $lahan, $tanah);
        $jalanEwkt = $this->luasUtm($sisa) > 1 ? [$sisa] : [];
        if ($jalanEwkt !== []) {
            $fitur[] = self::fitur($this->keGeo($sisa), ['jenis' => 'jalan']);
        }
        $luasTaman = 0.0;
        $kavling = [];
        foreach ($zona as $id => $z) {
            if ($z['jenis'] === 'taman') {
                $luasTaman += $this->luasUtm($z['ewkt']);
                $fitur[] = self::fitur($this->keGeo($z['ewkt']), ['jenis' => 'taman', 'zona' => $id]);

                continue;
            }
            if ($z['jenis'] !== 'bangunan' || $this->luasUtm($z['ewkt']) < 1) {
                continue;
            }
            $petak = $this->petak($z['ewkt'], (float) $asumsi['lebar_kavling'], (float) $asumsi['panjang_kavling'], $jalan);
            foreach ($petak['jalan'] as $geo) {
                $fitur[] = self::fitur($geo, ['jenis' => 'jalan', 'zona' => $id]);
            }
            $jalanEwkt = [...$jalanEwkt, ...$petak['jalan_ewkt']];
            foreach ($petak['petak'] as $p) {
                $kavling[] = ['geo' => $p->geo, 'ewkt' => (string) $p->ewkt, 'properti' => ['jenis' => 'kavling', 'varian' => ($p->k + $p->s + $p->b) % 3, 'zona' => $id]];
            }
        }

        // Gerbang: menempel ke tepi lahan, lalu jalan akses ditarik ke jaringan jalan terdekat; kavling yang dilewati dibuang.
        $jaringan = $this->satukan($jalanEwkt);
        $aksesJalan = [];
        foreach ($akses as $id => &$a) {
            $a['ewkt'] = $this->tepiTerdekat($a['ewkt'], $lahan);
            $pita = $this->jalanMasuk($a, $lahan, $jaringan);
            if ($this->luasUtm($pita) > 0.5) {
                $aksesJalan[] = $pita;
                $fitur[] = self::fitur($this->keGeo($pita), ['jenis' => 'akses', 'akses' => $id]);
            }
        }
        unset($a);
        $buang = $this->terpotong(array_column($kavling, 'ewkt'), $this->satukan($aksesJalan));
        foreach ($kavling as $i => $k) {
            if (! isset($buang[$i])) {
                $fitur[] = self::fitur($k['geo'], $k['properti']);
            }
        }

        // [RUMUS] Jumlah rumah = kavling yang tersisa setelah dipotong jalan akses; sisanya (KDB/KLB, luas) di KapasitasLahan::rumah.
        $kapasitas = $this->kapasitas->rumah($luas, count($kavling) - count($buang), $asumsi, $intensitas['kdb'], $intensitas['klb']);

        return [$kapasitas, ['type' => 'FeatureCollection', 'features' => $fitur], $this->fiturZona($zona), $luasTaman, $this->fiturAkses($akses)];
    }

    /**
     * Zona bawaan rumah tapak dari pola: `cluster` = taman/fasum di tengah (sisi = sqrt(PORSI_FASUM) x bingkai),
     * selain itu `grid` = jalan lingkar selebar $jalan di tepi + taman/fasum di satu ujung. Potongan < 20 m² dibuang.
     *
     * @return array<int, array{jenis: string, ewkt: string}>
     */
    private function zonaRumah(string $lahan, float $luas, string $pola, float $jalan): array
    {
        $b = $this->bingkai($lahan);
        $w = (float) $b->x1 - (float) $b->x0;
        $h = (float) $b->y1 - (float) $b->y0;
        $taman = self::KOSONG;

        if ($pola === 'cluster') {
            // Taman di tengah, kavling sampai tepi lahan, dipisah jalan selebar $jalan dari taman.
            $f = sqrt(KapasitasLahan::PORSI_FASUM);
            $cx = ((float) $b->x0 + (float) $b->x1) / 2;
            $cy = ((float) $b->y0 + (float) $b->y1) / 2;
            if ($w * $f > 2 * $jalan && $h * $f > 2 * $jalan) {
                $taman = $this->op('ST_Intersection', $this->kotak($b, $cx - $w * $f / 2, $cy - $h * $f / 2, $cx + $w * $f / 2, $cy + $h * $f / 2), $lahan);
            }
            $kavling = $this->op('ST_Difference', $lahan, $this->buf($taman, $jalan));
        } else {
            // Grid: jalan lingkar di tepi, taman/fasum di satu ujung lahan.
            $dalam = $this->buf($lahan, -$jalan);
            if ($this->luasUtm($dalam) < 1) {
                return [['jenis' => 'bangunan', 'ewkt' => $lahan]];
            }
            $lebarTaman = $h > 0 ? min($w * 0.3, KapasitasLahan::PORSI_FASUM * $luas / $h) : 0;
            if ($lebarTaman >= 6) {
                $taman = $this->op('ST_Intersection', $this->kotak($b, (float) $b->x1 - $lebarTaman, (float) $b->y0 - 1, (float) $b->x1 + 1, (float) $b->y1 + 1), $lahan);
            }
            $kavling = $this->op('ST_Difference', $dalam, $this->buf($taman, $jalan));
        }

        $zona = [];
        foreach ($this->pecah($kavling, 20) as $g) {
            $zona[] = ['jenis' => 'bangunan', 'ewkt' => $g];
        }
        foreach ($this->pecah($taman, 20) as $g) {
            $zona[] = ['jenis' => 'taman', 'ewkt' => $g];
        }

        return $zona;
    }

    // ---------------------------------------------------------------------------------------------------------
    // Rumah pribadi: satu rumah di satu lahan
    // ---------------------------------------------------------------------------------------------------------
    // ===== [BAGIAN] Rumah pribadi =====

    /**
     * Rumah pribadi: satu bangunan rumah seluas yang diminta (atau rekomendasi dari KDB/KLB), carport untuk sejumlah mobil,
     * kolam renang opsional, taman, halaman (sisa lahan), pagar keliling dengan bukaan di gerbang, dan pintu rumah.
     * Zona bawaan dari pola (`depan`: rumah di belakang carport dan halaman depan; `tengah`: rumah di tengah dikelilingi taman),
     * atau zona yang ditarik sendiri. Rumah mengisi zona bangunan, diperkecil sampai seluas tapak yang diminta.
     *
     * @param  ?list<array{jenis: string, geojson: string}>  $manual
     * @return array{0: array<string, mixed>, 1: array<string, mixed>, 2: array<string, mixed>, 3: float, 4: array<string, mixed>}
     */
    private function pribadi(string $lahan, float $luas, array $asumsi, array $intensitas, string $pola, ?array $manual, array $akses = []): array
    {
        $lahanSempadan = $this->buf($lahan, -(float) $asumsi['sempadan']);
        $luasTersedia = $this->luasUtm($lahanSempadan);
        if ($luasTersedia < 20) {
            $lahanSempadan = $lahan;
            $luasTersedia = $luas;
        }
        $r = KapasitasLahan::rumahPribadi($luas, $luasTersedia, $asumsi, (float) $intensitas['kdb'], (float) $intensitas['klb']);
        $mobil = (int) $asumsi['mobil'];

        // Gerbang menempel ke tepi lahan; gerbang pertama menentukan sisi depan pola bawaan.
        $gerbang = [];
        foreach ($akses as $id => &$a) {
            if ($a['jenis'] === 'gerbang') {
                $a['ewkt'] = $this->tepiTerdekat($a['ewkt'], $lahan);
                $gerbang[$id] = $a['ewkt'];
            }
        }
        unset($a);

        $zona = $manual !== null
            ? $this->potongManual($manual, $lahan, $lahanSempadan)
            : $this->zonaPribadi($pola, $lahan, $lahanSempadan, $r['tapak'], $mobil, (float) $asumsi['kolam'], (float) $asumsi['sempadan'], $gerbang === [] ? null : (string) reset($gerbang));
        if ($manual === null && $this->laranganOtomatis !== null) {
            $zona = $this->tambahLaranganOtomatis($zona, $lahan, true);
        }

        // 1. Rumah: zona bangunan diperkecil (bentuknya tetap) sampai seluas tapak yang diminta.
        $fitur = [];
        $rumah = $this->susutKe($this->gabung(self::saring($zona, 'bangunan')), $r['tapak']);
        $tapak = $this->luasUtm($rumah);
        $lantai = $r['lantai'];
        if ($tapak >= 1) {
            $fitur[] = self::fitur($this->keGeo($rumah), ['jenis' => 'tapak', 'lantai' => $lantai, 'jumlah' => 1, 'satuan' => 'rumah']);
        }

        // 2. Carport: slot mobil di zona parkir, paling banyak sejumlah mobil yang diminta.
        $slot = [];
        $muat = 0;
        foreach (self::saring($zona, 'parkir') as $id => $z) {
            $fitur[] = self::fitur($this->keGeo($z['ewkt']), ['jenis' => 'parkir', 'zona' => $id, 'lantai' => 1]);
            if ($muat >= $mobil) {
                continue;
            }
            $petak = $this->petak($z['ewkt'], KapasitasLahan::SLOT_PARKIR['lebar'], KapasitasLahan::SLOT_PARKIR['panjang'], 0.5, 90.0, 0, false, $z['arah'] ?? null);
            foreach ($petak['petak'] as $p) {
                if ($muat >= $mobil) {
                    break;
                }
                $slot[] = self::fitur($p->geo, ['jenis' => 'slot', 'zona' => $id]);
                $muat++;
            }
        }

        // 3. Kolam dan taman.
        $luasTaman = 0.0;
        $luasKolam = 0.0;
        foreach ($zona as $id => $z) {
            if ($z['jenis'] === 'kolam') {
                $luasKolam += $this->luasUtm($z['ewkt']);
                $fitur[] = self::fitur($this->keGeo($z['ewkt']), ['jenis' => 'kolam', 'zona' => $id]);
            } elseif ($z['jenis'] === 'taman') {
                $luasTaman += $this->luasUtm($z['ewkt']);
                $fitur[] = self::fitur($this->keGeo($z['ewkt']), ['jenis' => 'taman', 'zona' => $id]);
            }
        }

        // 4. Halaman = sisa lahan di luar rumah dan semua zona (berpaving, bukan ruang hijau).
        $halaman = $this->op('ST_Difference', $lahan, $this->op('ST_Union', $this->gabung($zona), $rumah));
        if ($this->luasUtm($halaman) >= 1) {
            array_unshift($fitur, self::fitur($this->keGeo($halaman), ['jenis' => 'halaman']));
        }

        // 5. Gerbang: jalan masuk ke carport (atau ke rumah); pintu: menempel tepi rumah, jalur ke gerbang terdekat.
        $atas = [];
        $bukaan = [];
        $tujuan = $muat > 0 ? $this->gabung(self::saring($zona, 'parkir')) : $rumah;
        foreach ($akses as $id => &$a) {
            if ($a['jenis'] === 'gerbang') {
                $pita = $this->jalanMasuk($a, $lahan, $tujuan);
                if ($this->luasUtm($pita) > 0.5) {
                    $atas[] = self::fitur($this->keGeo($pita), ['jenis' => 'akses', 'akses' => $id]);
                }
                $bukaan[] = $this->buf($a['ewkt'], (float) $a['lebar'] / 2);
            } elseif ($tapak >= 1) {
                $a['ewkt'] = $this->tepiTerdekat($a['ewkt'], $rumah);
                $ke = $gerbang === [] ? $this->tepiTerdekat($a['ewkt'], $lahan) : $this->terdekatTitik($a['ewkt'], array_values($gerbang));
                $jalur = $this->op('ST_Intersection', $this->op('ST_Difference', $this->pita($a['ewkt'], $ke, KapasitasLahan::LEBAR_JALUR), $rumah), $lahan);
                if ($this->luasUtm($jalur) > 0.5) {
                    $atas[] = self::fitur($this->keGeo($jalur), ['jenis' => 'jalur', 'akses' => $id]);
                }
            }
        }
        unset($a);

        // 6. Pagar keliling setebal 20 cm, terbuka di tiap gerbang.
        $pagar = $this->op('ST_Difference', $lahan, $this->buf($lahan, -0.2));
        if ($bukaan !== []) {
            $pagar = $this->op('ST_Difference', $pagar, $this->satukan($bukaan));
        }
        if ($this->luasUtm($pagar) >= 0.5) {
            $atas[] = self::fitur($this->keGeo($pagar), ['jenis' => 'pagar']);
        }

        $luasLantai = $tapak * $lantai;
        $kamar = KapasitasLahan::perkiraanKamar($luasLantai);
        $kapasitas = [
            'jumlah' => 1,
            'satuan' => 'rumah',
            'lantai' => $lantai,
            'lantai_maks' => $r['lantai_maks'],
            'luas_tapak_m2' => round($tapak, 1),
            'luas_lantai_m2' => round($luasLantai, 1),
            'porsi_tapak' => $luas > 0 ? round($tapak / $luas, 3) : null,
            'kepadatan_per_ha' => null,
            'pribadi' => [
                'luas_bangunan_m2' => round($luasLantai, 1),
                'luas_bangunan_diminta' => $r['diminta'],
                'rekomendasi_luas_bangunan' => $r['rekomendasi'],
                'tidak_muat' => $luasLantai + 1 < $r['diminta'],
                'kamar_tidur' => $kamar['kamar_tidur'],
                'kamar_mandi' => $kamar['kamar_mandi'],
                'mobil' => $muat,
                'kolam_m2' => round($luasKolam, 1),
            ],
            'parkir' => ['butuh' => $mobil, 'muat' => $muat, 'jenis' => 'mobil', 'lantai' => 1],
        ];

        return [$kapasitas, ['type' => 'FeatureCollection', 'features' => [...$fitur, ...$slot, ...$atas]], $this->fiturZona($zona), $luasTaman, $this->fiturAkses($akses)];
    }

    /**
     * Zona bawaan rumah pribadi di bingkai lahan, diukur dari sisi depan (sisi gerbang pertama, bawaan sisi y0):
     * carport di halaman depan, rumah di belakang garis sempadan (`depan`) atau di tengah (`tengah`), kolam di belakang rumah,
     * taman di belakang (dan di sekeliling rumah pada pola tengah).
     *
     * @return list<array{jenis: string, ewkt: string}>
     */
    private function zonaPribadi(string $pola, string $lahan, string $ls, float $tapak, int $mobil, float $kolam, float $sempadan, ?string $gerbang): array
    {
        $b = $this->bingkai($lahan);
        [$x0, $y0, $x1, $y1] = [(float) $b->x0, (float) $b->y0, (float) $b->x1, (float) $b->y1];
        $sisi = 'y0';
        if ($gerbang !== null) {
            [$gx, $gy] = $this->batasDalam($gerbang, $b);
            $sisi = KapasitasLahan::sisiTerdekat($gx, $gy, $x0, $y0, $x1, $y1);
        }
        $mendatar = $sisi[0] === 'y';
        $lebar = $mendatar ? $x1 - $x0 : $y1 - $y0;
        $dalam = $mendatar ? $y1 - $y0 : $x1 - $x0;
        // Persegi panjang: kedalaman [d0, d1] dari sisi depan, lateral [l0, l1] dari ujung sisi itu.
        $kotak = function (float $d0, float $d1, float $l0, float $l1) use ($b, $sisi, $x0, $y0, $x1, $y1): string {
            return match ($sisi) {
                'y0' => $this->kotak($b, $x0 + $l0, $y0 + $d0, $x0 + $l1, $y0 + $d1),
                'y1' => $this->kotak($b, $x0 + $l0, $y1 - $d1, $x0 + $l1, $y1 - $d0),
                'x0' => $this->kotak($b, $x0 + $d0, $y0 + $l0, $x0 + $d1, $y0 + $l1),
                default => $this->kotak($b, $x1 - $d1, $y0 + $l0, $x1 - $d0, $y0 + $l1),
            };
        };

        // Rumah: lebar secukupnya (rasio sekitar 1,3 : 1), tidak lebih lebar dari 85% sisi depan.
        $w = max(4.0, min($lebar * 0.85, sqrt($tapak * 1.3)));
        $h = max(4.0, min($dalam * 0.8, $tapak / $w));
        $depanRumah = max($sempadan, $mobil > 0 ? 7.5 : $sempadan);
        $d0 = $pola === 'tengah' ? max($depanRumah, ($dalam - $h) / 2) : $depanRumah;
        $l0 = ($lebar - $w) / 2;
        $rumah = $this->op('ST_Intersection', $kotak($d0, $d0 + $h, $l0, $l0 + $w), $ls);

        $zona = [['jenis' => 'bangunan', 'ewkt' => $rumah]];
        // Carport di halaman depan, sejajar tepi kiri rumah (lahan lebar: tidak terpencil di pojok): 3 m per mobil, sedalam
        // 7 m (slot 5 m + ruang manuver).
        $carport = self::KOSONG;
        if ($mobil > 0) {
            $cw = $mobil * 3.0 + 0.5;
            $cl0 = max(0.5, min($l0, $lebar - 0.5 - $cw));
            $carport = $this->op('ST_Intersection', $kotak(0.3, 7.0, $cl0, min($lebar - 0.5, $cl0 + $cw)), $lahan);
            if ($this->luasUtm($carport) >= 10) {
                $zona[] = ['jenis' => 'parkir', 'ewkt' => $carport];
            }
        }
        // Kolam di belakang rumah (rasio 2,5 : 1).
        $kolamG = self::KOSONG;
        if ($kolam >= 4) {
            $kh = sqrt($kolam / 2.5);
            $kw = min($lebar * 0.8, $kolam / $kh);
            $kd = $d0 + $h + 2.0;
            $kolamG = $this->op('ST_Intersection', $kotak($kd, $kd + $kolam / $kw, ($lebar - $kw) / 2, ($lebar + $kw) / 2), $lahan);
            if ($this->luasUtm($kolamG) >= 4) {
                $zona[] = ['jenis' => 'kolam', 'ewkt' => $kolamG];
            } else {
                $kolamG = self::KOSONG;
            }
        }
        // Taman: belakang rumah (pola depan) atau sekeliling rumah (pola tengah), di luar rumah+1 m, carport, dan kolam.
        $wilayahTaman = $pola === 'tengah' ? $kotak(max(0.0, $d0 - 3.0), $dalam + 1, -1, $lebar + 1) : $kotak($d0 + $h + 1.0, $dalam + 1, -1, $lebar + 1);
        $taman = $this->op('ST_Intersection', $wilayahTaman, $lahan);
        $taman = $this->op('ST_Difference', $taman, $this->satukan([$this->buf($rumah, 1.0), $carport, $kolamG]));
        foreach ($this->pecah($taman, 10) as $g) {
            $zona[] = ['jenis' => 'taman', 'ewkt' => $g];
        }

        return $zona;
    }

    /** Perkecil $g (bentuknya tetap, penyangga ke dalam) sampai luasnya kira-kira $target m²; utuh bila sudah lebih kecil. */
    private function susutKe(string $g, float $target): string
    {
        $luas = $this->luasUtm($g);
        if ($luas < 1 || $luas <= $target * 1.02) {
            return $g;
        }
        $bawah = 0.0;
        $atas = 100.0;
        for ($i = 0; $i < 16; $i++) {
            $d = ($bawah + $atas) / 2;
            if ($this->luasUtm($this->buf($g, -$d)) > $target) {
                $bawah = $d;
            } else {
                $atas = $d;
            }
        }

        return $this->buf($g, -$bawah);
    }

    // ---------------------------------------------------------------------------------------------------------
    // Kos dan apartemen
    // ---------------------------------------------------------------------------------------------------------
    // ===== [BAGIAN] Kos dan apartemen (gedung berkoridor, inti tangga/lift, parkir) =====

    /**
     * Kos/apartemen bergaya TestFit. Zona bangunan diisi gedung berkoridor tengah (dua deret unit di kiri-kanan koridor,
     * berupa persegi panjang tetap di sepanjang tiap tepi lurus; yang tidak muat utuh dibuang; beberapa slot tepi koridor menjadi
     * tangga/lift (pasangInti); sisa kecil di tengah gedung = ruang servis). Zona parkir diisi
     * slot (motor untuk kos, mobil untuk apartemen); pola wrap menjadikannya gedung parkir bertingkat. Zona taman = ruang
     * tengah/RTH. Tanpa zona dari pengguna, zona dibuat dari pola.
     *
     * @param  ?list<array{jenis: string, geojson: string}>  $manual
     * @return array{0: array<string, mixed>, 1: array<string, mixed>, 2: array<string, mixed>, 3: float, 4: array<string, mixed>}
     */
    private function bangunan(string $tipe, string $lahan, float $luas, array $asumsi, array $intensitas, string $pola, ?array $manual, array $akses = []): array
    {
        // [POSTGIS] Lahan dikurangi sempadan = penyangga negatif (ke dalam) selebar asumsi sempadan, dalam meter UTM.
        $lahanSempadan = $this->buf($lahan, -(float) $asumsi['sempadan']);
        // [CADANGAN] Sisa lahan setelah sempadan < 10 m²: tata letak berkoridor tidak mungkin, pakai hitungan sederhana.
        if ($this->luasUtm($lahanSempadan) < 10) {
            return $this->bangunanSederhana($tipe, $lahan, $luas, $asumsi, $intensitas);
        }

        $kdb = (float) $intensitas['kdb'];
        $zona = $manual !== null
            ? $this->potongManual($manual, $lahan, $lahanSempadan)
            : $this->zonaGedung($tipe, $pola, $lahanSempadan, $luas, $kdb);
        if ($manual === null && $this->laranganOtomatis !== null) {
            $zona = $this->tambahLaranganOtomatis($zona, $lahan, true);
        }

        // Gerbang menempel ke tepi lahan.
        $gerbang = [];
        foreach ($akses as $id => &$a) {
            if ($a['jenis'] === 'gerbang') {
                $a['ewkt'] = $this->tepiTerdekat($a['ewkt'], $lahan);
                $gerbang[$id] = $a['ewkt'];
            }
        }
        unset($a);

        // 1. Gedung: unit per zona bangunan.
        $fitur = [];
        $unit = [];
        $tapak = 0.0;
        foreach (self::saring($zona, 'bangunan') as $id => $z) {
            $isi = $pola === 'grid' ? $this->isiGrid($tipe, $z['ewkt'], $asumsi) : $this->isiGedung($tipe, $z['ewkt'], $asumsi);
            if ($isi['unit'] === []) {
                continue;
            }
            $tapak += $isi['luas'];
            foreach ($isi['unit'] as $u) {
                $unit[] = ['geo' => $u->geo, 'ewkt' => (string) $u->ewkt, 'zona' => $id];
            }
            foreach ($isi['fitur'] as $f) {
                $f['properties']['zona'] = $id;
                $fitur[] = $f;
            }
        }
        if ($unit === []) {
            return $this->bangunanSederhana($tipe, $lahan, $luas, $asumsi, $intensitas);
        }
        $gedung = $this->gabung(self::saring($zona, 'bangunan'));
        $jenisParkir = (string) KapasitasLahan::jenisParkir($tipe);

        // 2. Zona parkir dan taman bawaan disusun setelah kebutuhan parkir diketahui; parkir di sisi gerbang pertama.
        if ($manual === null) {
            $butuhAwal = $this->kapasitas->gedung($tipe, $luas, $tapak, array_fill(0, count($unit), 'kamar'), $asumsi, $kdb, $intensitas['klb'])['parkir']['butuh'];
            $zona = [...$zona, ...$this->zonaHalaman($pola, $lahanSempadan, $gedung, $butuhAwal, $jenisParkir, $luas, $kdb, $tapak, $gerbang === [] ? null : reset($gerbang))];
        }

        // 3. Jalan akses dari tiap gerbang ke zona parkir terdekat (atau ke gedung bila tidak ada parkir).
        $parkirGabung = $this->gabung(self::saring($zona, 'parkir'));
        $tujuan = $this->luasUtm($parkirGabung) > 1 ? $parkirGabung : $gedung;
        $aksesJalan = [];
        foreach ($gerbang as $id => $titik) {
            $pita = $this->jalanMasuk($akses[$id], $lahan, $tujuan);
            if ($this->luasUtm($pita) > 0.5) {
                $aksesJalan[] = $pita;
                $fitur[] = self::fitur($this->keGeo($pita), ['jenis' => 'akses', 'akses' => $id]);
            }
        }
        $aksesGabung = $this->satukan($aksesJalan);

        // 4. Pintu gedung menempel ke tepi zona bangunan; unit di depannya menjadi lobi, jalur pejalan ke gerbang terdekat.
        $ewktUnit = array_column($unit, 'ewkt');
        $buang = $this->terpotong($ewktUnit, $aksesGabung);
        $lobi = [];
        foreach ($akses as $id => &$a) {
            if ($a['jenis'] !== 'pintu') {
                continue;
            }
            $a['ewkt'] = $this->tepiTerdekat($a['ewkt'], $gedung);
            // Lobi: pita selebar pintu dari tepi gedung ke dalam sedalam `panjang` (otomatis: satu unit).
            if ($a['panjang'] === null) {
                $a['panjang'] = KapasitasLahan::KEDALAMAN_UNIT[$tipe];
            }
            $ruangLobi = $this->op('ST_Intersection', $this->pitaKeDalam($a['ewkt'], $gedung, (float) $a['lebar'], (float) $a['panjang']), $gedung);
            if ($this->luasUtm($ruangLobi) > 0.5) {
                $lobi += $this->terpotong($ewktUnit, $ruangLobi);
                $fitur[] = self::fitur($this->keGeo($ruangLobi), ['jenis' => 'lobi', 'akses' => $id]);
            }
            $ke = $gerbang === [] ? $this->tepiTerdekat($a['ewkt'], $lahan) : $this->terdekatTitik($a['ewkt'], array_values($gerbang));
            $jalur = $this->op('ST_Difference', $this->pita($a['ewkt'], $ke, KapasitasLahan::LEBAR_JALUR), $this->op('ST_Union', $gedung, $aksesGabung));
            $jalur = $this->op('ST_Intersection', $jalur, $lahan);
            if ($this->luasUtm($jalur) > 0.5) {
                $fitur[] = self::fitur($this->keGeo($jalur), ['jenis' => 'jalur', 'akses' => $id]);
            }
        }
        unset($a);

        // 5. Unit yang tersisa (tidak dilewati jalan akses, bukan lobi) diberi tipe dan dihitung. Sebagian slot di tepi koridor
        //    menjadi ruang inti (tangga; lift di apartemen) supaya lantai atas bisa dicapai; slot itu tidak dihitung sebagai unit.
        $sisa = array_values(array_filter($unit, fn ($i) => ! isset($buang[$i]) && ! isset($lobi[$i]), ARRAY_FILTER_USE_KEY));
        if ($sisa === []) {
            return $this->bangunanSederhana($tipe, $lahan, $luas, $asumsi, $intensitas);
        }
        [$sisa, $fiturInti, $ringkasInti] = $this->pasangInti($tipe, $unit, $sisa, $lobi, $buang, $gerbang, $asumsi, $luas, $tapak, $kdb, $intensitas['klb']);
        if ($sisa === []) {
            return $this->bangunanSederhana($tipe, $lahan, $luas, $asumsi, $intensitas);
        }
        array_push($fitur, ...$fiturInti);
        $porsiTipe = $tipe === 'kos' ? ['kamar' => 1.0] : $this->kapasitas->porsiTipe($asumsi);
        $urutan = KapasitasLahan::sebarTipe(count($sisa), $porsiTipe);
        foreach ($sisa as $i => $u) {
            $fitur[] = self::fitur($u['geo'], ['jenis' => 'unit', 'tipe' => $urutan[$i], 'zona' => $u['zona']]);
        }
        // Unit di depan pintu: lantai dasarnya menjadi lobi, tetapi bentuk gedungnya tetap (di 3D gedung berlanjut di atas lobi,
        // tidak berlubang). Tidak ikut dihitung sebagai unit.
        foreach (array_keys($lobi) as $i) {
            if (isset($unit[$i]) && ! isset($buang[$i])) {
                $fitur[] = self::fitur($unit[$i]['geo'], ['jenis' => 'lobi', 'zona' => $unit[$i]['zona'], 'unit' => true]);
            }
        }
        $kapasitas = $this->kapasitas->gedung($tipe, $luas, $tapak, $urutan, $asumsi, $kdb, $intensitas['klb']);
        if ($ringkasInti !== null) {
            $kapasitas['inti'] = $ringkasInti;
        }
        $butuh = $kapasitas['parkir']['butuh'];
        if ($this->isiSisa === 'rekomendasi' && $manual !== null) {
            $zona = $this->rekomendasiParkir($zona, count($manual), $butuh, $jenisParkir, $gerbang === [] ? $gedung : (string) reset($gerbang));
        }

        // 6. Parkir: slot di tiap zona parkir (yang dilewati jalan akses dibuang); pola wrap menumpuk lantai.
        $slot = KapasitasLahan::ukuranSlot($jenisParkir);
        $slotLantai = 0;
        $fiturSlot = [];
        foreach (self::saring($zona, 'parkir') as $id => $z) {
            // Padding = jarak slot dari tepi zona parkir; sudut dan Max Run mengatur bentuk deret slot (lihat petak()).
            $ruang = (float) ($asumsi['padding_parkir'] ?? 0) > 0 ? $this->buf($z['ewkt'], -(float) $asumsi['padding_parkir']) : $z['ewkt'];
            if ($this->luasUtm($ruang) < 1) {
                continue;
            }
            $petak = $this->petak($ruang, $slot['lebar'], $slot['panjang'], $slot['lorong'], (float) ($asumsi['sudut_parkir'] ?? 90), (int) ($asumsi['maks_baris'] ?? 0), true, $z['arah'] ?? null);
            $kena = $this->terpotong(array_map(fn ($p) => (string) $p->ewkt, $petak['petak']), $aksesGabung);
            foreach ($petak['petak'] as $i => $p) {
                if (! isset($kena[$i])) {
                    $slotLantai++;
                    $fiturSlot[] = self::fitur($p->geo, ['jenis' => 'slot', 'zona' => $id]);
                }
            }
        }
        $lantaiParkir = $pola === 'wrap' ? KapasitasLahan::lantaiParkir($butuh, $slotLantai, (int) $kapasitas['lantai']) : ($slotLantai > 0 ? 1 : 0);
        $kapasitas['parkir'] = ['butuh' => $butuh, 'muat' => $slotLantai * $lantaiParkir, 'jenis' => $jenisParkir, 'lantai' => $lantaiParkir];

        $luasTaman = 0.0;
        $luasParkir = 0.0;
        $berlabel = false;
        foreach ($zona as $id => &$z) {
            if ($z['jenis'] === 'parkir') {
                $z['lantai'] = max(1, $lantaiParkir);
                $luasParkir += $this->luasUtm($z['ewkt']);
                $fitur[] = self::fitur($this->keGeo($z['ewkt']), ['jenis' => 'parkir', 'zona' => $id, 'lantai' => $z['lantai']]);
            } elseif ($z['jenis'] === 'taman') {
                $luasZona = $this->luasUtm($z['ewkt']);
                $luasTaman += $luasZona;
                $properti = ['jenis' => 'taman', 'zona' => $id];
                // Label "N lantai · M unit" cukup sekali, di taman pertama yang cukup luas, supaya tidak menumpuk.
                if (! $berlabel && $luasZona >= 100) {
                    $properti += ['lantai' => $kapasitas['lantai'], 'jumlah' => $kapasitas['jumlah'], 'satuan' => $kapasitas['satuan']];
                    $berlabel = true;
                }
                $fitur[] = self::fitur($this->keGeo($z['ewkt']), $properti);
            }
        }
        unset($z);
        // Urutan gambar: halaman dulu, lalu slot, lalu jalan akses dan jalur di atasnya.
        $atas = array_values(array_filter($fitur, fn ($f) => in_array($f['properties']['jenis'], ['akses', 'jalur'], true)));
        $bawah = array_values(array_filter($fitur, fn ($f) => ! in_array($f['properties']['jenis'], ['akses', 'jalur'], true)));
        $fitur = [...$bawah, ...$fiturSlot, ...$atas];

        // Gedung parkir bertingkat ikut dihitung sebagai tapak bangunan (KDB).
        if ($lantaiParkir > 1) {
            $kapasitas['luas_tapak_m2'] = round($tapak + $luasParkir, 1);
            $kapasitas['porsi_tapak'] = $luas > 0 ? round(($tapak + $luasParkir) / $luas, 3) : null;
        }

        return [$kapasitas, ['type' => 'FeatureCollection', 'features' => $fitur], $this->fiturZona($zona), $luasTaman, $this->fiturAkses($akses)];
    }

    /**
     * Ruang inti (tangga, dan lift di apartemen) dari slot unit di tepi koridor; aturan penempatan di IntiGedung. Titik acuan
     * inti utama tiap zona: lobi pintunya, selain itu gerbang pertama, selain itu tengah zona. Gedung satu lantai tanpa inti.
     *
     * @param  array<int, array{geo: string, ewkt: string, zona: int|string}>  $unit  semua calon unit
     * @param  list<array{geo: string, ewkt: string, zona: int|string}>  $sisa  unit yang akan dihitung
     * @param  array<int, mixed>  $lobi  indeks $unit yang menjadi lobi
     * @param  array<int, mixed>  $buang  indeks $unit yang dilewati jalan akses
     * @param  array<int|string, string>  $gerbang  titik gerbang (EWKT UTM)
     * @return array{0: list<array{geo: string, ewkt: string, zona: int|string}>, 1: list<array<string, mixed>>, 2: ?array{lift: int, tangga: int, slot: int}}
     */
    private function pasangInti(string $tipe, array $unit, array $sisa, array $lobi, array $buang, array $gerbang, array $asumsi, float $luas, float $tapak, float $kdb, mixed $klb): array
    {
        $lantai = (int) $this->kapasitas->gedung($tipe, $luas, $tapak, array_fill(0, count($sisa), 'kamar'), $asumsi, $kdb, $klb)['lantai'];
        if (IntiGedung::fungsiUtama($tipe) === null || $lantai < 2) {
            return [$sisa, [], null];
        }
        $larik = fn (array $daftar) => '{'.implode(',', array_map(fn ($x) => '"'.$x.'"', $daftar)).'}';

        // Pusat unit, unit lobi, dan gerbang pertama (meter UTM) dalam satu query.
        $lobiUnit = array_values(array_filter(array_keys($lobi), fn ($i) => isset($unit[$i]) && ! isset($buang[$i])));
        $pin = $this->intiManual ?? [];
        $ewkt = [
            ...array_column($sisa, 'ewkt'),
            ...array_map(fn ($i) => $unit[$i]['ewkt'], $lobiUnit),
            ...array_map(fn ($p) => sprintf('SRID=4326;POINT(%.8F %.8F)', $p['lng'], $p['lat']), $pin),
        ];
        if ($gerbang !== []) {
            $ewkt[] = (string) reset($gerbang);
        }
        $utm = self::UTM;
        $xy = array_map(
            fn ($t) => [(float) $t->x, (float) $t->y],
            DB::select("SELECT ST_X(c) AS x, ST_Y(c) AS y FROM (SELECT i, ST_Centroid(ST_Transform(ST_GeomFromEWKT(e), {$utm})) AS c FROM unnest(?::text[]) WITH ORDINALITY AS x(e, i)) s ORDER BY i", [$larik($ewkt)]),
        );
        $n = count($sisa);
        $titikPin = array_slice($xy, $n + count($lobiUnit), count($pin));
        $pusat = array_slice($xy, 0, $n);
        $zona = array_map(fn ($u) => $u['zona'], $sisa);

        $acuan = [];
        foreach ($lobiUnit as $k => $i) {
            $acuan[(string) $unit[$i]['zona']][] = $xy[$n + $k];
        }
        $acuan = array_map(fn ($t) => [array_sum(array_column($t, 0)) / count($t), array_sum(array_column($t, 1)) / count($t)], $acuan);
        if ($gerbang !== []) {
            foreach (array_unique(array_map('strval', $zona)) as $z) {
                $acuan[$z] ??= $xy[count($xy) - 1];
            }
        }

        $lebar = $this->kapasitas->lebarUnit($tipe, $asumsi);
        $du = KapasitasLahan::KEDALAMAN_UNIT[$tipe];
        if ($this->intiManual !== null) {
            $inti = IntiGedung::pasangManual($tipe, $lantai, $pusat, array_map(fn ($p, $t) => ['fungsi' => $p['fungsi'], 'titik' => $t], $pin, $titikPin), $lebar, $du);
            $this->intiLewat = count($pin) - count($inti);
        } else {
            $inti = IntiGedung::pilih($tipe, $lantai, $pusat, $zona, $acuan, $lebar, $du);
        }
        if ($inti === []) {
            return [$sisa, [], null];
        }

        // Satu poligon per inti: slot-slot unitnya digabung (sedikit digembungkan lalu dikempiskan supaya tanpa celah rambut).
        $kunci = [];
        $isi = [];
        $pakai = [];
        foreach ($inti as $k => $g) {
            foreach ($g['unit'] as $i) {
                $kunci[] = $k + 1;
                $isi[] = $sisa[$i]['ewkt'];
                $pakai[$i] = true;
            }
        }
        $geo = DB::select(
            "SELECT k, ST_AsGeoJSON(ST_Transform(ST_CollectionExtract(ST_Buffer(ST_Union(ST_Buffer(ST_GeomFromEWKT(e), 0.02, 'join=mitre')), -0.02, 'join=mitre'), 3), 4326), 6) AS geo
             FROM unnest(?::int[], ?::text[]) AS x(k, e) GROUP BY k ORDER BY k",
            ['{'.implode(',', $kunci).'}', $larik($isi)],
        );
        $fitur = [];
        foreach ($geo as $r) {
            $g = $inti[(int) $r->k - 1];
            // id = urutan pin `inti[]` (posisi manual) atau urutan inti (otomatis): klik-geser di peta memakai id ini.
            $fitur[] = self::fitur((string) $r->geo, ['jenis' => 'inti', 'fungsi' => $g['fungsi'], 'slot' => count($g['unit']), 'id' => $g['pin'] ?? (int) $r->k - 1, 'zona' => $sisa[$g['unit'][0]]['zona']]);
        }
        $ringkas = IntiGedung::ringkas($inti) + ['manual' => $this->intiManual !== null, 'jauh' => IntiGedung::jauh($pusat, $inti)];

        return [array_values(array_filter($sisa, fn ($i) => ! isset($pakai[$i]), ARRAY_FILTER_USE_KEY)), $fitur, $ringkas];
    }

    /** Titik (EWKT) dari $titik-titik yang paling dekat ke $dari. @param list<string> $titik */
    private function terdekatTitik(string $dari, array $titik): string
    {
        $i = $this->terdekat($titik, $dari, 1e7);

        return $titik[$i ?? 0];
    }

    /**
     * Zona bangunan bawaan per pola, di dalam lahan setelah sempadan.
     *
     * @return array<int, array{jenis: string, ewkt: string}>
     */
    private function zonaGedung(string $tipe, string $pola, string $ls, float $luas, float $kdb): array
    {
        $tebal = KapasitasLahan::tebalGedung($tipe);
        $b = $this->bingkai($ls);
        $w = (float) $b->x1 - (float) $b->x0;
        $h = (float) $b->y1 - (float) $b->y0;
        $batasTapak = $luas * $kdb / 100;

        if ($pola === 'tower') {
            $sisi = KapasitasLahan::sisiTower($luas, $kdb, $this->luasUtm($ls));
            $lebar = min($w, $sisi * 1.25);
            $tinggi = $lebar > 0 ? min($h, $sisi * $sisi / $lebar) : 0;
            $cx = ((float) $b->x0 + (float) $b->x1) / 2;
            $cy = ((float) $b->y0 + (float) $b->y1) / 2;
            $gedung = $this->op('ST_Intersection', $this->kotak($b, $cx - $lebar / 2, $cy - $tinggi / 2, $cx + $lebar / 2, $cy + $tinggi / 2), $ls);
        } elseif ($pola === 'grid') {
            // Blok gedung di sisi belakang selebar lahan, setebal beberapa deret (koridor + dua deret kamar) sebanyak yang diizinkan KDB,
            // ditambah satu koridor penutup supaya deret teratas juga menghadap koridor.
            $per = KapasitasLahan::LEBAR_KORIDOR[$tipe] + 2 * KapasitasLahan::KEDALAMAN_UNIT[$tipe];
            $deret = $w > 0 ? max(1, (int) floor((($batasTapak / $w) - KapasitasLahan::LEBAR_KORIDOR[$tipe]) / $per)) : 1;
            $tebalBlok = min($h, $deret * $per + KapasitasLahan::LEBAR_KORIDOR[$tipe]);
            $gedung = $this->op('ST_Intersection', $this->kotak($b, (float) $b->x0, (float) $b->y1 - $tebalBlok, (float) $b->x1, (float) $b->y1), $ls);
        } elseif ($pola === 'koridor') {
            // Satu blok memanjang di sisi belakang; dipendekkan supaya tapak tidak melebihi KDB.
            $panjang = min($w, $batasTapak / $tebal);
            $gedung = $this->op('ST_Intersection', $this->kotak($b, (float) $b->x0, (float) $b->y1 - $tebal, (float) $b->x0 + $panjang, (float) $b->y1), $ls);
        } else {
            // keliling / wrap: gedung mengikuti tepi; dipotong (bentuk C/U) bila melebihi KDB.
            $dalam = $this->buf($ls, -$tebal);
            $gedung = $this->luasUtm($dalam) < 1 ? $ls : $this->op('ST_Difference', $ls, $dalam);
            $porsi = KapasitasLahan::porsiLingkar($luas, $kdb, $this->luasUtm($gedung));
            if ($porsi > 0 && $porsi < 1) {
                $gedung = $this->op('ST_Intersection', $gedung, $this->juring((float) $b->px, (float) $b->py, $porsi));
            }
        }

        return array_map(fn ($g) => ['jenis' => 'bangunan', 'ewkt' => $g], $this->pecah($gedung, 20));
    }

    /**
     * Zona parkir dan taman bawaan di halaman (lahan setelah sempadan, berjarak 3 m dari gedung). Parkir mengambil
     * pita di sisi depan halaman seluas kebutuhan; pola wrap memakai seluruh halaman yang masih diizinkan KDB sebagai
     * gedung parkir. Sisanya taman.
     *
     * @return list<array{jenis: string, ewkt: string}>
     */
    private function zonaHalaman(string $pola, string $ls, string $gedung, int $butuh, string $jenisParkir, float $luas, float $kdb, float $tapak, ?string $arah = null): array
    {
        $halaman = $this->op('ST_Difference', $ls, $this->buf($gedung, 3));
        $luasHalaman = $this->luasUtm($halaman);
        if ($luasHalaman < 20) {
            return [];
        }

        $target = $pola === 'wrap'
            ? min($luasHalaman, max(0, $luas * $kdb / 100 - $tapak))
            : min($luasHalaman * 0.7, $butuh * KapasitasLahan::LUAS_PER_SLOT[$jenisParkir]);

        $parkir = self::KOSONG;
        if ($butuh > 0 && $target >= 30) {
            $b = $this->bingkai($ls);
            [$x0, $y0, $x1, $y1] = $this->batasDalam($halaman, $b);
            // Parkir di sisi halaman yang paling dekat ke gerbang pertama (bawaan: sisi y0).
            $sisi = 'y0';
            if ($arah !== null) {
                [$gx, $gy] = $this->batasDalam($arah, $b);
                $sisi = KapasitasLahan::sisiTerdekat($gx, $gy, $x0, $y0, $x1, $y1);
            }
            $mendatar = $sisi[0] === 'y';
            $panjang = $mendatar ? $x1 - $x0 : $y1 - $y0;
            $ruang = $mendatar ? $y1 - $y0 : $x1 - $x0;
            // Tebal pita dinaikkan bertahap karena halaman tidak selalu persegi panjang penuh.
            $tebal = $panjang > 0 ? $target / $panjang : 0;
            for ($i = 0; $i < 4 && $tebal > 0; $i++) {
                $t = min($tebal, $ruang) + 1;
                $kotak = match ($sisi) {
                    'y0' => $this->kotak($b, $x0 - 1, $y0 - 1, $x1 + 1, $y0 + $t),
                    'y1' => $this->kotak($b, $x0 - 1, $y1 - $t, $x1 + 1, $y1 + 1),
                    'x0' => $this->kotak($b, $x0 - 1, $y0 - 1, $x0 + $t, $y1 + 1),
                    default => $this->kotak($b, $x1 - $t, $y0 - 1, $x1 + 1, $y1 + 1),
                };
                $parkir = $this->op('ST_Intersection', $halaman, $kotak);
                $dapat = $this->luasUtm($parkir);
                if ($dapat >= $target * 0.9 || $tebal >= $ruang) {
                    break;
                }
                $tebal *= $dapat > 0 ? min(3, $target / $dapat) : 2;
            }
        }
        $taman = $this->op('ST_Difference', $halaman, $parkir);

        $zona = [];
        foreach ($this->pecah($parkir, 30) as $g) {
            $zona[] = ['jenis' => 'parkir', 'ewkt' => $g];
        }
        foreach ($this->pecah($taman, 20) as $g) {
            $zona[] = ['jenis' => 'taman', 'ewkt' => $g];
        }

        return $zona;
    }

    /**
     * Pola grid: zona bangunan diisi deret kamar persegi panjang tetap seperti grid kavling rumah tapak (petak()): koridor, lalu dua
     * deret kamar saling membelakangi, berulang. Grid dikunci ke tepi zona dan searah sisi terpanjangnya. Kamar yang tidak muat utuh
     * atau tidak menghadap koridor dibuang; koridor dipotong ke depan kamar yang ada. Urutan unit per blok, deret, lalu kolom.
     *
     * @return array{unit: list<object>, fitur: list<array<string, mixed>>, luas: float}
     */
    private function isiGrid(string $tipe, string $ewkt, array $asumsi): array
    {
        $du = KapasitasLahan::KEDALAMAN_UNIT[$tipe];
        $c = KapasitasLahan::LEBAR_KORIDOR[$tipe];
        $w = $this->kapasitas->lebarUnit($tipe, $asumsi);
        $p = $this->petak($ewkt, $w, $du, $c, 90.0, 0, false);
        if ($p['petak'] === [] || $p['jalan_ewkt'] === []) {
            return ['unit' => [], 'fitur' => [], 'luas' => 0.0];
        }
        $larik = fn (array $daftar) => '{'.implode(',', array_map(fn ($x) => '"'.$x.'"', $daftar)).'}';
        $dekat = self::n($c + 0.5);

        // Kamar yang menghadap koridor (bersentuhan dengan pita koridor) dipertahankan.
        $hadap = DB::select(
            'WITH j AS (SELECT ST_Union(ST_GeomFromEWKT(e)) AS g FROM unnest(?::text[]) AS e)
             SELECT x.i FROM unnest(?::text[]) WITH ORDINALITY AS x(e, i), j WHERE ST_DWithin(ST_GeomFromEWKT(x.e), j.g, 0.3) ORDER BY x.i',
            [$larik($p['jalan_ewkt']), $larik(array_map(fn ($u) => (string) $u->ewkt, $p['petak']))],
        );
        $unit = array_map(fn ($r) => $p['petak'][(int) $r->i - 1], $hadap);
        if ($unit === []) {
            return ['unit' => [], 'fitur' => [], 'luas' => 0.0];
        }

        $sisa = DB::selectOne(
            "WITH u AS (SELECT ST_Union(ST_GeomFromEWKT(e)) AS g FROM unnest(?::text[]) AS e),
                  j AS (SELECT ST_Union(ST_GeomFromEWKT(e)) AS g FROM unnest(?::text[]) AS e),
                  k AS (SELECT ST_CollectionExtract(ST_Intersection(ST_Difference(j.g, u.g), ST_Buffer(u.g, {$dekat})), 3) AS kor, u.g AS ug FROM u, j)
             SELECT ST_AsGeoJSON(ST_Transform(kor, 4326), 6) AS koridor, ST_Area(kor) AS luas_koridor, ST_Area(ST_Union(ug, kor)) AS luas_gedung FROM k",
            [$larik(array_map(fn ($u) => (string) $u->ewkt, $unit)), $larik($p['jalan_ewkt'])],
        );
        $fitur = (float) $sisa->luas_koridor > 1 ? [self::fitur($sisa->koridor, ['jenis' => 'koridor'])] : [];

        return ['unit' => $unit, 'fitur' => $fitur, 'luas' => (float) $sisa->luas_gedung];
    }

    /**
     * Isi satu zona bangunan dengan kamar/unit berbentuk persegi panjang tetap (lebar x kedalaman unit), seperti grid kavling
     * rumah tapak: di sepanjang tiap tepi lurus zona (termasuk tepi dalam bila zona berlubang) dipasang deret luar, koridor,
     * dan deret dalam. Unit yang tidak muat utuh di zona dibuang, tidak dipotong, jadi tidak ada unit berbentuk rusak; di sudut,
     * unit dari tepi yang lebih panjang didahulukan dan unit lain yang menumpuk dibuang. Unit berurutan per tepi (terpanjang
     * dulu), deret, lalu posisi, sehingga potongan gedung yang tersisa saat target dipangkas tetap utuh.
     *
     * @return array{unit: list<object>, fitur: list<array<string, mixed>>, luas: float}
     */
    private function isiGedung(string $tipe, string $ewkt, array $asumsi): array
    {
        $du = KapasitasLahan::KEDALAMAN_UNIT[$tipe];
        $c = KapasitasLahan::LEBAR_KORIDOR[$tipe];
        $w = $this->kapasitas->lebarUnit($tipe, $asumsi);
        $utm = self::UTM;

        // Titik sudut semua cincin, berlawanan jarum jam untuk cincin luar (dan searah untuk lubang): sisi kiri tiap ruas = ke dalam zona.
        $titik = DB::select(
            "WITH z AS (SELECT ST_ForcePolygonCCW(ST_CollectionExtract(ST_MakeValid(ST_GeomFromEWKT(?)), 3)) AS g),
                  b AS (SELECT (ST_Dump(g)).path[1] AS bagian, (ST_Dump(g)).geom AS p FROM z),
                  r AS (SELECT bagian, (ST_DumpRings(p)).path[1] AS cincin, (ST_DumpRings(p)).geom AS g FROM b)
             SELECT bagian, cincin, (d).path[2] AS urut, ST_X((d).geom) AS x, ST_Y((d).geom) AS y
             FROM r, LATERAL ST_DumpPoints(r.g) AS d
             ORDER BY bagian, cincin, urut",
            [$ewkt],
        );

        // Calon unit dan pita koridor per ruas.
        $ruas = [];
        $cincin = [];
        foreach ($titik as $t) {
            $cincin["{$t->bagian}-{$t->cincin}"][] = [(float) $t->x, (float) $t->y];
        }
        foreach ($cincin as $kunci => $p) {
            for ($i = 0; $i + 1 < count($p); $i++) {
                [$ax, $ay] = $p[$i];
                [$bx, $by] = $p[$i + 1];
                $pjg = hypot($bx - $ax, $by - $ay);
                if ($pjg >= $w) {
                    $ruas[] = ['a' => [$ax, $ay], 'u' => [($bx - $ax) / $pjg, ($by - $ay) / $pjg], 'pjg' => $pjg, 'kunci' => "{$kunci}-{$i}"];
                }
            }
        }
        // Tepi terpanjang dulu: unitnya menang di sudut.
        usort($ruas, fn ($a, $b) => $b['pjg'] <=> $a['pjg'] ?: strcmp($a['kunci'], $b['kunci']));

        $wkt = fn (array $q) => 'POLYGON(('.implode(',', array_map(fn ($t) => sprintf('%.3F %.3F', $t[0], $t[1]), [...$q, $q[0]])).'))';
        $calon = [];
        $pita = [];
        foreach ($ruas as $r) {
            [$ux, $uy] = $r['u'];
            [$nx, $ny] = [-$uy, $ux];
            $n = (int) floor($r['pjg'] / $w + 1e-9);
            $awal = ($r['pjg'] - $n * $w) / 2;
            $titikDi = fn (float $s, float $d) => [$r['a'][0] + $ux * $s + $nx * $d, $r['a'][1] + $uy * $s + $ny * $d];
            foreach ([0.0, $du + $c] as $d0) {
                for ($k = 0; $k < $n; $k++) {
                    $s0 = $awal + $k * $w;
                    $calon[] = $wkt([$titikDi($s0, $d0), $titikDi($s0 + $w, $d0), $titikDi($s0 + $w, $d0 + $du), $titikDi($s0, $d0 + $du)]);
                }
            }
            $pita[] = $wkt([$titikDi(0, $du), $titikDi($r['pjg'], $du), $titikDi($r['pjg'], $du + $c), $titikDi(0, $du + $c)]);
        }
        if ($calon === []) {
            return ['unit' => [], 'fitur' => [], 'luas' => 0.0];
        }
        $larik = fn (array $daftar) => '{'.implode(',', array_map(fn ($x) => '"'.$x.'"', $daftar)).'}';
        $minLuas = self::n(0.98 * $w * $du);

        // Unit yang utuh di dalam zona dan tidak menumpuk unit yang didahulukan.
        $unit = DB::select(
            "WITH z AS (SELECT ST_Buffer(ST_GeomFromEWKT(?), 0.05) AS g),
                  c AS (SELECT i, ST_SetSRID(ST_GeomFromText(t), {$utm}) AS g FROM unnest(?::text[]) WITH ORDINALITY AS x(t, i)),
                  ok AS (SELECT c.i, c.g FROM c, z WHERE ST_CoveredBy(c.g, z.g) AND ST_Area(c.g) >= {$minLuas}),
                  pilih AS (SELECT a.i, a.g FROM ok a
                            WHERE NOT EXISTS (SELECT 1 FROM ok b WHERE b.i < a.i AND a.g && b.g AND ST_Area(ST_Intersection(a.g, b.g)) > 0.05))
             SELECT i, ST_AsGeoJSON(ST_Transform(g, 4326), 6) AS geo, ST_AsEWKT(g) AS ewkt FROM pilih ORDER BY i",
            [$ewkt, $larik($calon)],
        );
        if ($unit === []) {
            return ['unit' => [], 'fitur' => [], 'luas' => 0.0];
        }

        // Koridor = pita di depan unit yang tersisa (dipotong ke zona, tanpa unit); inti/halaman dalam = sisa di tengah gedung.
        $tebal = self::n(2 * $du + $c);
        $dekat = self::n($c + 0.5);
        $sisa = DB::selectOne(
            "WITH z AS (SELECT ST_GeomFromEWKT(?) AS g),
                  u AS (SELECT ST_Union(ST_GeomFromEWKT(e)) AS g FROM unnest(?::text[]) AS e),
                  p AS (SELECT ST_Union(ST_SetSRID(ST_GeomFromText(t), {$utm})) AS g FROM unnest(?::text[]) AS t),
                  k AS (SELECT ST_CollectionExtract(ST_Intersection(ST_Difference(ST_Intersection(p.g, z.g), u.g), ST_Buffer(u.g, {$dekat})), 3) AS kor,
                               ST_CollectionExtract(ST_Buffer(z.g, -{$tebal}, 'join=mitre'), 3) AS inti, u.g AS ug FROM z, u, p)
             SELECT ST_AsGeoJSON(ST_Transform(kor, 4326), 6) AS koridor, ST_Area(kor) AS luas_koridor,
                    ST_AsGeoJSON(ST_Transform(inti, 4326), 6) AS inti, ST_Area(inti) AS luas_inti,
                    ST_Area(ST_Union(ug, kor)) AS luas_gedung FROM k",
            [$ewkt, $larik(array_map(fn ($u) => (string) $u->ewkt, $unit)), $larik($pita)],
        );

        $fitur = [];
        if ((float) $sisa->luas_koridor > 1) {
            $fitur[] = self::fitur($sisa->koridor, ['jenis' => 'koridor']);
        }
        $luasGedung = (float) $sisa->luas_gedung;
        if ((float) $sisa->luas_inti > 4) {
            // Sisa kecil di tengah gedung = ruang servis/shaft (ikut tapak; tangga dan lift dipasang di slot unit tepi koridor, lihat
            // pasangInti); sisa besar = halaman dalam (void), bukan tapak.
            $inti = (float) $sisa->luas_inti <= 400;
            $fitur[] = self::fitur($sisa->inti, $inti ? ['jenis' => 'inti', 'fungsi' => 'servis'] : ['jenis' => 'void']);
            if ($inti) {
                $luasGedung += (float) $sisa->luas_inti;
            }
        }

        return ['unit' => $unit, 'fitur' => $fitur, 'luas' => $luasGedung];
    }

    /**
     * Cadangan untuk lahan yang terlalu sempit bagi gedung berkoridor: satu massa bangunan (lahan dikurangi sempadan,
     * diperkecil seimbang sampai seluas tapak KDB).
     *
     * @return array{0: array<string, mixed>, 1: array<string, mixed>, 2: array<string, mixed>, 3: float, 4: array<string, mixed>}
     */
    private function bangunanSederhana(string $tipe, string $lahan, float $luas, array $asumsi, array $intensitas): array
    {
        $t = DB::selectOne(
            "WITH s AS (SELECT ST_Buffer(ST_GeomFromEWKT(?), ".self::n(-(float) $asumsi['sempadan']).", 'join=mitre') AS g)
             SELECT ST_Area(g) AS luas, ST_AsEWKT(g) AS ewkt FROM s WHERE NOT ST_IsEmpty(g)",
            [$lahan],
        );

        $tersedia = $t ? (float) $t->luas : 0.0;
        $kapasitas = $this->kapasitas->bangunan($tipe, $luas, $tersedia, $asumsi, $intensitas['kdb'], $intensitas['klb']);
        $kapasitas += [
            'unit_per_lantai' => $kapasitas['lantai'] > 0 ? intdiv($kapasitas['jumlah'], $kapasitas['lantai']) : 0,
            'komposisi' => [],
            'parkir' => ['butuh' => $this->kapasitas->butuhParkir($tipe, $kapasitas['jumlah'], $asumsi), 'muat' => 0, 'jenis' => KapasitasLahan::jenisParkir($tipe), 'lantai' => 0],
        ];

        $fitur = [];
        $faktor = KapasitasLahan::faktorSkala($tersedia, (float) $kapasitas['luas_tapak_m2']);
        if ($t && $faktor > 0) {
            $f = self::n($faktor);
            $tapak = DB::selectOne(
                "WITH s AS (SELECT ST_GeomFromEWKT(?) AS g)
                 SELECT ST_AsGeoJSON(ST_Transform(ST_Scale(g, ST_MakePoint({$f}, {$f}), ST_Centroid(g)), 4326), 6) AS geo FROM s",
                [$t->ewkt],
            );
            $fitur[] = self::fitur($tapak->geo, ['jenis' => 'tapak', 'lantai' => $kapasitas['lantai'], 'jumlah' => $kapasitas['jumlah'], 'satuan' => $kapasitas['satuan']]);
        }

        return [$kapasitas, ['type' => 'FeatureCollection', 'features' => $fitur], ['type' => 'FeatureCollection', 'features' => []], 0.0, ['type' => 'FeatureCollection', 'features' => []]];
    }
}
