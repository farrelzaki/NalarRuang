<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * FR-24 (listing properti, docs/RENCANA.md TBD-12) — disetujui PM dan tim (Farrel/Adzkia/Nur'Afia)
 * 26 Nov 2026. Bentuk respons di sini dibekukan sebagai kontrak di docs/SISTEM.md bagian 2.
 *
 * Data primer dari pengguna (beda dari fitur lain yang semuanya data sekunder publik, SRS BR 4):
 * disimpan di tabel listing_perumahan tersendiri, bukan fitur_peta/wilayah.
 * Tanpa akun (CLAUDE.md): kelola (hapus) listing sendiri lewat token_kelola yang hanya ditunjukkan
 * sekali saat upload (disimpan sebagai hash SHA-256, bukan plain text).
 * Tanpa moderasi untuk versi ini: listing tampil langsung setelah diunggah (lihat TBD-12).
 *
 * [FR-24] Endpoint (routes/api.php), dipanggil frontend lewat resources/js/lib/api.ts (objek perumahan):
 *   [API] POST   /api/perumahan          -> simpan()  unggah listing baru, balas id + token_kelola (201)
 *   [API] GET    /api/perumahan/cari     -> cari()    listing aktif di dalam bbox peta, sebagai GeoJSON
 *   [API] DELETE /api/perumahan/{id}     -> hapus()   hapus listing bila token_kelola cocok (204)
 * [ALUR] PanelListing.tsx (form/daftar) -> Pages/Peta.tsx (memanggil api.perumahan.cari/unggah/hapus) -> api.ts
 *        -> controller ini -> tabel listing_perumahan (PostGIS) -> JSON -> penanda di peta.
 *        token_kelola hasil unggah disimpan Peta.tsx di localStorage peramban penjual (bukan di server).
 * [DATA] Skema tabel: database/migrations/2026_11_23_000001_create_listing_perumahan_table.php.
 * Batas cakupan: harga hanya indikatif; tidak ada pembayaran/transaksi (CLAUDE.md aturan 1).
 */
class PerumahanController extends Controller
{
    /** Tipe properti yang diterima (divalidasi di simpan() dan cari()). */
    public const TIPE = ['rumah', 'kos', 'apartemen'];

    /** Satuan harga: harga jual, atau sewa per bulan / per tahun. */
    public const HARGA_SATUAN = ['jual', 'sewa_bulan', 'sewa_tahun'];

    /** Kedaluwarsa otomatis agar listing tidak menumpuk basi tanpa moderasi (lihat TBD-12). */
    private const HARI_KEDALUWARSA = 90;

    /**
     * [API] POST /api/perumahan — unggah listing baru.
     *
     * Langkah: validasi input -> pastikan titik di dalam Jabodetabek (PostGIS) -> buat token acak ->
     * simpan dengan hash token -> balas token asli SEKALI.
     *
     * @return JsonResponse 201 {id, token_kelola, kedaluwarsa_pada}; 422 bila validasi gagal atau titik di luar Jabodetabek
     */
    public function simpan(Request $request): JsonResponse
    {
        $request->validate([
            'nama' => 'required|string|max:120',
            'deskripsi' => 'nullable|string|max:2000',
            'tipe' => 'required|in:'.implode(',', self::TIPE),
            // Indikatif saja (bukan transaksi): sistem tidak memproses pembayaran apa pun.
            'harga' => 'nullable|integer|min:0',
            'harga_satuan' => 'nullable|required_with:harga|in:'.implode(',', self::HARGA_SATUAN),
            // Nomor WhatsApp: boleh diawali '+', lalu 8-15 digit angka saja.
            'kontak_wa' => ['required', 'string', 'regex:/^\+?[0-9]{8,15}$/'],
            'lat' => 'required|numeric|between:-90,90',
            'lng' => 'required|numeric|between:-180,180',
        ]);

        $lat = (float) $request->input('lat');
        $lng = (float) $request->input('lng');
        // [POSTGIS] Cek cakupan: titik harus berada di dalam salah satu poligon tabel wilayah (desa/kelurahan
        // Jabodetabek). ST_MakePoint menerima urutan (x=lng, y=lat), lalu diberi SRID 4326 agar sama dengan kolom geom.
        $wilayah = DB::selectOne(
            'SELECT id FROM wilayah WHERE ST_Contains(geom, ST_SetSRID(ST_MakePoint(?, ?), 4326)) LIMIT 1',
            [$lng, $lat],
        );
        if (! $wilayah) {
            return response()->json(['message' => 'Lokasi ini di luar Jabodetabek, jadi belum bisa dipasang.'], 422);
        }

        // Token kelola 40 karakter acak; hanya hash SHA-256-nya yang disimpan (seperti kata sandi),
        // jadi isi basis data yang bocor pun tidak bisa dipakai untuk menghapus listing.
        $token = Str::random(40);
        $kedaluwarsa = now()->addDays(self::HARI_KEDALUWARSA);
        // [POSTGIS] INSERT dengan SQL mentah agar geom bisa dibuat langsung oleh ST_SetSRID(ST_MakePoint(lng, lat), 4326);
        // RETURNING id mengembalikan id baris baru tanpa query kedua. Nilai dikirim lewat binding (?) -> aman dari SQL injection.
        $baris = DB::selectOne(
            "INSERT INTO listing_perumahan
                (nama, deskripsi, tipe, harga, harga_satuan, kontak_wa, geom, token_kelola_hash, kedaluwarsa_pada, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ST_SetSRID(ST_MakePoint(?, ?), 4326), ?, ?, now(), now())
             RETURNING id",
            [
                $request->input('nama'),
                $request->input('deskripsi'),
                $request->input('tipe'),
                $request->input('harga'),
                $request->input('harga_satuan'),
                $request->input('kontak_wa'),
                $lng,
                $lat,
                hash('sha256', $token),
                $kedaluwarsa,
            ],
        );

        return response()->json([
            'id' => $baris->id,
            // Ditunjukkan SEKALI: simpan sendiri, dipakai untuk DELETE /api/perumahan/{id} nanti.
            'token_kelola' => $token,
            'kedaluwarsa_pada' => $kedaluwarsa->toIso8601String(),
        ], 201);
    }

    /**
     * [API] GET /api/perumahan/cari?bbox=minLng,minLat,maxLng,maxLat[&tipe=rumah|kos|apartemen]
     *
     * Listing yang masih aktif (belum kedaluwarsa) di dalam kotak tampilan peta, maksimal 200 terbaru.
     *
     * @return JsonResponse GeoJSON FeatureCollection berisi Point; 422 bila bbox tidak berisi
     *                      tepat 4 bagian dipisah koma (isi bukan angka tidak ditolak, dibaca 0)
     */
    public function cari(Request $request): JsonResponse
    {
        $request->validate([
            'bbox' => 'required|string',
            'tipe' => 'nullable|in:'.implode(',', self::TIPE),
        ]);
        // "minLng,minLat,maxLng,maxLat" -> 4 float. Catatan: floatval mengubah teks bukan angka menjadi 0 (tidak ditolak).
        $bbox = array_map('floatval', explode(',', (string) $request->query('bbox')));
        if (count($bbox) !== 4) {
            return response()->json(['message' => 'bbox harus minLng,minLat,maxLng,maxLat.'], 422);
        }
        [$minLng, $minLat, $maxLng, $maxLat] = $bbox;

        $tipe = $request->query('tipe');
        // [POSTGIS] Filter bounding box: operator && membandingkan kotak pembatas geom dengan kotak
        // ST_MakeEnvelope(minLng, minLat, maxLng, maxLat, 4326) dan memakai indeks GIST listing_perumahan_geom_gist.
        // Satuan derajat (SRID 4326). Listing kedaluwarsa disaring di SQL; filter tipe hanya ditambahkan bila diminta.
        $baris = DB::select(
            "SELECT id, nama, deskripsi, tipe, harga, harga_satuan, kontak_wa, ST_X(geom) AS lng, ST_Y(geom) AS lat
             FROM listing_perumahan
             WHERE geom && ST_MakeEnvelope(?, ?, ?, ?, 4326) AND kedaluwarsa_pada > now()".($tipe ? ' AND tipe = ?' : '').'
             ORDER BY created_at DESC LIMIT 200',
            $tipe ? [$minLng, $minLat, $maxLng, $maxLat, $tipe] : [$minLng, $minLat, $maxLng, $maxLat],
        );

        // Bentuk GeoJSON standar agar bisa langsung dipakai sebagai sumber data peta di frontend.
        return response()->json([
            'type' => 'FeatureCollection',
            'features' => array_map(fn ($b) => [
                'type' => 'Feature',
                'geometry' => ['type' => 'Point', 'coordinates' => [(float) $b->lng, (float) $b->lat]],
                'properties' => [
                    'id' => $b->id, 'nama' => $b->nama, 'deskripsi' => $b->deskripsi, 'tipe' => $b->tipe,
                    'harga' => $b->harga, 'harga_satuan' => $b->harga_satuan, 'kontak_wa' => $b->kontak_wa,
                ],
            ], $baris),
        ]);
    }

    /**
     * [API] DELETE /api/perumahan/{id} — hapus listing sendiri (pengganti akun: bukti kepemilikan = token_kelola).
     *
     * @return JsonResponse 204 berhasil; 404 listing tidak ada; 403 token salah
     */
    public function hapus(Request $request, int $id): JsonResponse
    {
        $request->validate(['token_kelola' => 'required|string']);
        $baris = DB::selectOne('SELECT token_kelola_hash FROM listing_perumahan WHERE id = ?', [$id]);
        if (! $baris) {
            return response()->json(['message' => 'Listing tidak ditemukan.'], 404);
        }
        // hash_equals membandingkan dalam waktu konstan (mencegah serangan timing), bukan dengan ===.
        if (! hash_equals($baris->token_kelola_hash, hash('sha256', (string) $request->input('token_kelola')))) {
            return response()->json(['message' => 'Token kelola salah.'], 403);
        }
        // Hapus permanen (bukan soft delete): tidak ada data penjual yang tersisa setelah listing dihapus.
        DB::delete('DELETE FROM listing_perumahan WHERE id = ?', [$id]);

        return response()->json(null, 204);
    }
}
