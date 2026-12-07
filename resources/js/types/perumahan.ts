/**
 * Tipe untuk FR-24 (listing properti, disetujui PM dan tim 26 Nov 2026). Sengaja tetap dipisah dari
 * types/index.d.ts (kontrak bersama Farrel/Adzkia/Nur'Afia di docs/SISTEM.md bagian 2) karena model
 * datanya berbeda (data primer pengguna, bukan sekunder publik). Lihat docs/RENCANA.md TBD-12.
 *
 * [FR-24][API] Dipakai lib/api.ts (api.perumahan), Components/PanelListing.tsx, Pages/Peta.tsx, dan Map/PetaExplorer.tsx.
 *   POST   /api/perumahan       badan PerumahanRequest   -> PerumahanUnggahResponse
 *   GET    /api/perumahan/cari  ?bbox=&tipe=             -> PerumahanFeatureCollection
 *   DELETE /api/perumahan/{id}  badan { token_kelola }   -> 204 tanpa isi
 * Tidak ada transaksi/pembayaran: harga hanya indikatif.
 */
import type { FeatureCollection, Point } from 'geojson';

/** Tipe properti listing. */
export type TipePerumahan = 'rumah' | 'kos' | 'apartemen';
/** Satuan harga: harga jual, sewa per bulan, atau sewa per tahun (sama dengan HARGA_SATUAN di PerumahanController). */
export type HargaSatuan = 'jual' | 'sewa_bulan' | 'sewa_tahun';

/**
 * Badan POST /api/perumahan. `lat`/`lng` = titik yang diklik penjual di peta (WGS84; server menolak di luar Jabodetabek).
 * `kontak_wa` divalidasi server: opsional '+', lalu 8–15 digit. `harga_satuan` wajib bila `harga` diisi.
 */
export type PerumahanRequest = {
    nama: string;
    deskripsi?: string;
    tipe: TipePerumahan;
    harga?: number;
    harga_satuan?: HargaSatuan;
    kontak_wa: string;
    lat: number;
    lng: number;
};

/**
 * Respons 201 POST /api/perumahan. `token_kelola` (pengganti akun) hanya diberikan sekali; server menyimpan hash-nya
 * saja. `kedaluwarsa_pada` = waktu ISO 8601 listing berhenti tampil (90 hari).
 */
export type PerumahanUnggahResponse = { id: number; token_kelola: string; kedaluwarsa_pada: string };

/** Properti satu listing di GeoJSON hasil GET /api/perumahan/cari (tanpa token; listing kedaluwarsa tidak ikut). */
export type PerumahanProperties = {
    id: number;
    nama: string;
    deskripsi: string | null;
    tipe: TipePerumahan;
    harga: number | null;
    harga_satuan: HargaSatuan | null;
    kontak_wa: string;
};

/** Kumpulan listing sebagai titik GeoJSON; koordinat [lng, lat]. */
export type PerumahanFeatureCollection = FeatureCollection<Point, PerumahanProperties>;
