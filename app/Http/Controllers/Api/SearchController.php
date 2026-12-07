<?php

/*
 * =====================================================================================================
 * SearchController — Requirement Search / Top 3 rekomendasi  [FR-05] [FR-06] [FR-15] [API] GET /api/search
 * =====================================================================================================
 * Peran: mengubah kalimat pencarian (atau persona sesi saja) menjadi TEPAT tiga kelurahan terbaik beserta
 * persen kecocokan, titik pusat (untuk fly-to [FR-07]), geometri (untuk sorot [FR-02]), dan alasan singkat.
 *
 * Parameter: q (teks bebas), kota[] (filter kota dari klien), persona[] (persona sesi [BR-6]), sub[] ([SUBPREF]).
 *
 * [ALUR] Search bar (Components/Pencarian.tsx, mode rekomendasi) -> Pages/Peta.tsx -> api.cari() di
 *        resources/js/lib/api.ts -> rute routes/api.php -> __invoke() di sini
 *        -> QueryParser::parse() (teks -> persona/kota/banjir/nama wilayah)
 *        -> SELECT metrik wilayah yang SUDAH dihitung DemoPetaSeeder::hitungMetrikWilayah() (d_commuter, d_driver, ...)
 *        -> skor halus 0-1 per persona -> persen kecocokan -> urut -> ambil 3 -> JSON {persona, hasil[]}.
 *
 * Kenapa metrik dibaca dari atribut, bukan dihitung saat pencarian: jarak ke stasiun/tol/taman untuk ribuan
 * kelurahan terlalu berat bila dihitung tiap permintaan; seeder menghitungnya sekali saat impor data [DATA].
 *
 * Daftar isi: __invoke() (alur utama + rumus persen), wilayahBernama() (cocokkan nama kelurahan/kecamatan),
 * alasan() (kalimat alasan kartu Top 3), km() (format jarak).
 */

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Services\PersonaScoring;
use App\Services\QueryParser;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * GET /api/search (FR-05, FR-06, FR-15). Tepat tiga rekomendasi wilayah (BR 1).
 * Persen kecocokan = rata-rata skor halus (0–1) persona yang diminta x 100, dikurangi penalti banjir
 * (porsi x 70 bila minta bebas banjir, selain itu x 20), lalu ditampilkan sebagai 35 + skor x 0,65 dijepit 5–97%.
 * (Bintang 0–3 hanya dipakai di Detail Lokasi, bukan di sini.)
 */
class SearchController extends Controller
{
    /** QueryParser (parsing teks) dan PersonaScoring (rumus) disuntik otomatis oleh service container Laravel. */
    public function __construct(private QueryParser $parser, private PersonaScoring $skor)
    {
    }

    /**
     * [API] GET /api/search — pintu masuk tunggal (controller satu aksi).
     *
     * Respons sukses: {persona, hindari_banjir, hasil: [3 x {wilayah_id, nama, tipe_kawasan, kota, match, pusat, geometri, alasan}]}.
     * Respons tanpa hasil: {message, hasil: [], persona} (luar cakupan, tidak dipahami, atau < 3 kandidat).
     */
    public function __invoke(Request $request): JsonResponse
    {
        // [ALUR] Langkah 1: parsing teks bebas. Tanpa teks (mis. hanya filter kota/persona) dipakai hasil kosong.
        $q = trim((string) $request->query('q', ''));
        $kosong = ['persona' => [], 'kota' => [], 'hindari_banjir' => false, 'nama_wilayah' => null, 'urutkan' => null, 'luar_cakupan' => false, 'persona_dibalik' => []];
        $hasil = $q !== '' ? $this->parser->parse($q) : $kosong;

        // Kota dari kalimat digabung dengan kota[] dari klien.
        $kota = array_values(array_filter(array_merge($hasil['kota'], (array) $request->query('kota', []))));
        // [BR-6] Persona sesi datang dari query tiap permintaan, disaring ke daftar resmi; tidak disimpan di server.
        $personaSesi = array_values(array_intersect((array) $request->query('persona', []), PersonaScoring::PERSONA));
        // [SUBPREF] Subpreferensi "persona.kunci"; persona tanpa item sah memakai SUB_BAWAAN.
        $sub = PersonaScoring::subTerpilih(array_map('strval', (array) $request->query('sub', [])));
        // Prioritas persona: yang disebut di kalimat > persona sesi (dikurangi yang dibalik, mis. "tidak suka mall").
        $persona = $hasil['persona'] ?: array_values(array_diff($personaSesi, $hasil['persona_dibalik']));
        if (! $persona) {
            // Cadangan bila tidak ada persona sama sekali: "jauh dari tol" -> Zen, selain itu Commuter.
            $persona = $hasil['urutkan'] === 'jauh_dari_tol' ? ['zen'] : ['commuter'];
        }

        // Kalimat menyebut tempat di luar Jabodetabek (mis. "Bandung") tanpa kota Jabodetabek -> tolak dengan pesan.
        if ($hasil['luar_cakupan'] && ! $kota) {
            return response()->json(['message' => QueryParser::pesan('luar_cakupan'), 'hasil' => [], 'persona' => $persona]);
        }

        // FR-05: nama kelurahan/kecamatan di kalimat -> kandidat dibatasi ke wilayah itu dan sekitarnya (2 km).
        [$cocokNama, $persis] = $this->wilayahBernama($hasil['nama_wilayah'] ?? null);

        // Kalimat yang tidak berisi kebutuhan, kota, banjir, maupun nama wilayah yang dikenal: jangan menebak.
        $dipahami = $hasil['persona'] || $hasil['persona_dibalik'] || $hasil['kota'] || $hasil['hindari_banjir'] || $cocokNama || $hasil['urutkan'];
        if ($q !== '' && ! $dipahami) {
            return response()->json(['message' => QueryParser::pesan('tidak_dipahami'), 'hasil' => [], 'persona' => $persona]);
        }

        // [ALUR] Langkah 2: susun klausa WHERE kandidat (filter kota dan/atau sekitar nama wilayah).
        $syarat = [];
        $nilai = [];
        if ($kota) {
            // Nama umum ("bogor") mencakup kota dan kabupaten; nama lengkap ("kota tangerang") harus persis.
            $syarat[] = '('.implode(' OR ', array_fill(0, count($kota), 'kota ILIKE ?')).')';
            $nilai = array_map(fn ($k) => str_contains($k, ' ') ? $k : '%'.$k.'%', $kota);
        }
        if ($cocokNama) {
            // [POSTGIS] Kandidat = kelurahan dalam ~2 km dari gabungan (ST_Collect) kelurahan bernama itu.
            // Geometri berderajat (0,018 derajat = +-2 km di Jabodetabek) agar indeks GIST terpakai; geography per baris lambat (6-10 dtk).
            $syarat[] = 'ST_DWithin(geom, (SELECT ST_Collect(geom) FROM wilayah WHERE id IN ('.implode(',', $cocokNama).')), 0.018)';
        }
        $syaratKota = $syarat ? 'WHERE '.implode(' AND ', $syarat) : '';

        // [ALUR] Langkah 3: baca metrik kandidat.
        // Metrik dihitung sekali oleh DemoPetaSeeder (atribut wilayah); di sini cukup dibaca.
        // d_* = jarak (meter) dari titik pusat kelurahan (ST_PointOnSurface) ke fasilitas terdekat; n_poi = jumlah POI
        // di dalam kelurahan; porsi_* = porsi luas (0-1) yang rawan/tergenang banjir; d_sub = jarak per subpreferensi.
        $baris = DB::select("
            SELECT id, nama, kecamatan, kota, tipe_kawasan, kualitas_udara,
                   (atribut->>'pusat_lat')::float AS lat, (atribut->>'pusat_lng')::float AS lng,
                   (atribut->>'d_commuter')::float AS d_commuter, (atribut->>'d_driver')::float AS d_driver,
                   (atribut->>'d_social')::float AS d_social, (atribut->>'n_poi')::int AS n_poi,
                   (atribut->>'d_rth')::float AS d_rth, (atribut->>'porsi_banjir')::float AS porsi_banjir,
                   (atribut->>'porsi_genangan')::float AS porsi_genangan, (atribut->>'pm25')::float AS pm25,
                   atribut->'d_sub' AS d_sub, atribut->>'zona_pusat' AS zona_pusat, (atribut->>'klb_pusat')::float AS klb_pusat
            FROM wilayah {$syaratKota}
        ", $nilai);

        // ===== [BAGIAN] Pemeringkatan Top 3 [FR-06] =====
        $peringkat = [];
        foreach ($baris as $b) {
            // Skor halus 0–1 per persona agar peringkat tidak seri; ambang bintang tetap dipakai di Detail Lokasi.
            // [RUMUS] dekat(m, jauh) = max(0, 1 - m/jauh): 0 m -> 1,0; separuh "jauh" -> 0,5; >= "jauh" atau tanpa data -> 0.
            $dekat = fn (?float $m, float $jauh = 5000) => $m === null ? 0.0 : max(0.0, 1 - $m / $jauh);
            $udara = PersonaScoring::UDARA[$b->kualitas_udara] ?? 0;
            // [RUMUS] Skor per persona SRS (0-1):
            //   commuter    = dekat(stasiun, 5 km)
            //   driver      = dekat(gerbang tol, 9 km)
            //   social_vibe = 50% dekat(POI, 3 km) + 50% min(1, jumlah POI / 10)
            //   zen         = 60% (bintang udara / 3) + 40% dekat(taman, 3 km)
            $s = [
                'commuter' => $dekat($b->d_commuter),
                'driver' => $dekat($b->d_driver, 9000),
                'social_vibe' => 0.5 * $dekat($b->d_social, 3000) + 0.5 * min(1, $b->n_poi / 10),
                'zen' => 0.6 * ($udara / 3) + 0.4 * $dekat($b->d_rth, 3000),
            ];
            $dSub = json_decode((string) ($b->d_sub ?? '{}'), true) ?: [];
            // [SUBPREF] Persona baru atau subpreferensi non-bawaan: skor dari PersonaScoring::skorCariSub().
            foreach ($persona as $p) {
                if (! PersonaScoring::caraLama($p, $sub[$p])) {
                    $s[$p] = $this->skor->skorCariSub($p, $sub[$p], $dSub, $b->kualitas_udara, $b->zona_pusat, $b->klb_pusat);
                }
            }
            // Disimpan di objek baris agar alasan() bisa memakai jarak subpreferensi tanpa decode ulang.
            $b->d_sub_arr = $dSub;
            // Kriteria = skor persona yang diminta saja (persona lain diabaikan).
            $kriteria = array_map(fn ($p) => $s[$p], $persona);
            if ($hasil['urutkan'] === 'jauh_dari_tol') {
                // "Tidak mau dekat tol": makin jauh dari gerbang tol makin baik (penuh pada 5 km).
                $kriteria[] = $b->d_driver === null ? 1.0 : min(1.0, $b->d_driver / 5000);
            }
            // [RUMUS] Skor mentah 0-100 = rata-rata kriteria x 100.
            $match = array_sum($kriteria) / count($kriteria) * 100;
            // Banjir: indeks bahaya InaRISK atau genangan nyata Januari 2020 (BNPB), mana yang lebih luas.
            $banjir = max((float) ($b->porsi_banjir ?? 0), (float) ($b->porsi_genangan ?? 0));
            // [RUMUS] Penalti banjir = porsi banjir x 70 bila pengguna minta "bebas banjir" (teks atau subpreferensi Zen),
            // selain itu x 20 (banjir tetap sedikit menurunkan peringkat).
            $hindari = $hasil['hindari_banjir'] || (in_array('zen', $persona, true) && in_array('bebas_banjir', $sub['zen'], true));
            $match -= $banjir * ($hindari ? 70 : 20);
            $disebut = in_array($b->id, $cocokNama, true);
            // [RUMUS] [FR-06] Persen kecocokan tampilan = 35 + skor x 0,65, dijepit 5-97%
            // (tidak pernah 0% atau 100% agar tidak terkesan mutlak). Pengurutan tetap memakai skor mentah.
            $peringkat[] = [
                'b' => $b, 'match' => max(5, min(97, (int) round(35 + $match * 0.65))), 'skor' => $match, 'banjir' => $banjir,
                'disebut' => $disebut, 'persis' => in_array($b->id, $persis, true),
            ];
        }

        // Wilayah yang namanya disebut persis di depan, lalu yang namanya mirip, lalu tetangganya menurut skor.
        usort($peringkat, fn ($a, $b) => [$b['persis'], $b['disebut'], $b['skor']] <=> [$a['persis'], $a['disebut'], $a['skor']]);
        // BR 1: tepat tiga rekomendasi.
        $teratas = array_slice($peringkat, 0, 3);
        // [POSTGIS] Geometri hanya diambil untuk 3 pemenang (bukan semua kandidat) agar respons ringan; dipakai klien
        // untuk menyorot kawasan [FR-02]. ST_AsGeoJSON 6 desimal (~0,1 m).
        $geometri = [];
        if ($teratas) {
            foreach (DB::select('SELECT id, ST_AsGeoJSON(geom, 6) AS geojson FROM wilayah WHERE id IN ('.implode(',', array_map(fn ($r) => (int) $r['b']->id, $teratas)).')') as $g) {
                $geometri[$g->id] = json_decode($g->geojson);
            }
        }

        // Kurang dari tiga kandidat (filter terlalu sempit) -> tidak menampilkan Top 3 parsial.
        if (count($teratas) < 3) {
            return response()->json(['message' => 'Belum ada kawasan yang cocok', 'hasil' => [], 'persona' => $persona]);
        }

        // [ALUR] Langkah akhir: bentuk respons sesuai tipe SearchResponse di resources/js/types (kontrak docs/SISTEM.md bagian 2).
        // `pusat` dipakai klien untuk fly-to [FR-07]; `wilayah_id` untuk membuka Detail Lokasi kelurahan [FR-08].
        return response()->json([
            'persona' => $persona,
            'hindari_banjir' => $hasil['hindari_banjir'],
            'hasil' => array_map(fn ($r) => [
                'wilayah_id' => $r['b']->id,
                'nama' => $r['b']->nama,
                'tipe_kawasan' => $r['b']->tipe_kawasan ?? 'Permukiman',
                'kota' => $r['b']->kota,
                'match' => $r['match'],
                'pusat' => ['lat' => (float) $r['b']->lat, 'lng' => (float) $r['b']->lng],
                'geometri' => $geometri[$r['b']->id] ?? null,
                'alasan' => $this->alasan($r['b'], $persona, $hasil, $sub),
            ], $teratas),
        ]);
    }

    // ===== [BAGIAN] Pencocokan nama wilayah dan teks alasan =====

    /**
     * [FR-05] id wilayah yang nama kelurahan atau kecamatannya cocok dengan frasa, dan id yang namanya persis sama.
     * Urutan: nama persis, lalu kata utuh ("Kemang" bukan "Kemanggisan"), lalu bagian kata;
     * frasa utuh dulu, lalu per kata >= 4 huruf.
     *
     * @param  ?string  $frasa  QueryParser `nama_wilayah` (huruf kecil), mis. "cibubur"
     * @return array{0: list<int>, 1: list<int>}  [semua id yang cocok (maks. 60 + persis), id yang persis]
     */
    private function wilayahBernama(?string $frasa): array
    {
        if (! $frasa) {
            return [[], []];
        }
        // Persis: nama kelurahan sama; kelurahan di kecamatan bernama sama ikut "disebut" di bawahnya.
        $persis = array_map(fn ($r) => (int) $r->id, DB::select('SELECT id FROM wilayah WHERE lower(nama) = ?', [$frasa]));
        // Dua putaran calon: frasa utuh, lalu tiap kata >= 4 huruf. Berhenti di pencocokan pertama yang berhasil.
        foreach ([[$frasa], array_filter(explode(' ', $frasa), fn ($w) => mb_strlen($w) >= 4)] as $calon) {
            foreach ($calon as $c) {
                // Regex PostgreSQL: \m = awal kata, \M = akhir kata (operator ~* = cocok regex tanpa peduli huruf besar).
                $kata = '\\m'.preg_quote($c).'\\M';
                // Coba kata utuh dulu, baru ILIKE '%...%' (bagian kata).
                foreach ([['nama ~* ? OR kecamatan ~* ?', [$kata, $kata]], ['nama ILIKE ? OR kecamatan ILIKE ?', ['%'.$c.'%', '%'.$c.'%']]] as [$sql, $nilai]) {
                    $id = array_map(fn ($r) => (int) $r->id, DB::select("SELECT id FROM wilayah WHERE {$sql} LIMIT 60", $nilai));
                    if ($id) {
                        return [array_values(array_unique(array_merge($persis, $id))), $persis];
                    }
                }
            }
        }

        return [$persis, $persis];
    }

    /**
     * [FR-06] Alasan singkat Top 3; kriteria yang dicari disebut lebih dulu.
     * Contoh: "Stasiun 0,8 km, 12 kafe/restoran, minim area banjir."
     */
    private function alasan(object $b, array $persona, array $hasil, array $sub = []): string
    {
        $bagian = [];
        // Persona baru/subpreferensi: kebutuhan terdekat dari pusat kawasan (maks. tiga per persona).
        foreach ($persona as $p) {
            if (! isset($sub[$p]) || PersonaScoring::caraLama($p, $sub[$p])) {
                continue;
            }
            $grup = [];
            foreach ($sub[$p] as $k) {
                $g = PersonaScoring::SUB[$p][$k][0] ?? null;
                $m = $b->d_sub_arr["{$p}.{$k}"] ?? null;
                if ($g !== null && $m !== null) {
                    $grup[$g] = min($grup[$g] ?? INF, (float) $m);
                }
            }
            asort($grup);
            foreach (array_slice($grup, 0, 3, true) as $g => $m) {
                $bagian[] = PersonaScoring::labelGrup($p, $g, $sub[$p]).' '.$this->km($m);
            }
            if ($p === 'investor' && $b->zona_pusat) {
                $bagian[] = mb_strtolower($b->zona_pusat);
            }
        }
        if (in_array('zen', $persona, true) && $b->pm25 !== null) {
            $bagian[] = 'PM2.5 '.number_format($b->pm25, 0, ',', '.').' µg/m³';
        }
        if (in_array('zen', $persona, true) && $b->d_rth !== null && $b->d_rth <= 1500) {
            $bagian[] = 'taman '.$this->km($b->d_rth);
        }
        if (in_array('driver', $persona, true) && $b->d_driver !== null) {
            $bagian[] = 'gerbang tol '.$this->km($b->d_driver);
        }
        if ($hasil['urutkan'] === 'jauh_dari_tol' && $b->d_driver !== null) {
            $bagian[] = 'jauh dari tol ('.$this->km($b->d_driver).')';
        }
        // Fakta umum (stasiun dekat, jumlah POI, banjir) disebut untuk semua persona bila memenuhi ambang.
        if ($b->d_commuter !== null && $b->d_commuter <= 1500) {
            $bagian[] = 'stasiun '.$this->km($b->d_commuter);
        }
        if ($b->n_poi > 0) {
            $bagian[] = $b->n_poi.' kafe/restoran';
        }
        // "Minim area banjir" = kurang dari 5% luas kelurahan rawan/tergenang.
        if (max($b->porsi_banjir ?? 0, $b->porsi_genangan ?? 0) < 0.05) {
            $bagian[] = 'minim area banjir';
        }

        return $bagian ? ucfirst(implode(', ', $bagian)).'.' : 'Kawasan permukiman.';
    }

    /** Jarak dari titik tengah kawasan: "1,2 km", atau "< 0,1 km" bila fasilitasnya di tengah kawasan. */
    private function km(float $meter): string
    {
        return $meter < 100 ? '< 0,1 km' : number_format($meter / 1000, 1, ',', '.').' km';
    }
}
