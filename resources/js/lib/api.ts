/**
 * Klien endpoint docs/SISTEM.md bagian 2.
 *
 * KLIEN API NalarRuang [FR-12] — SATU-SATUNYA tempat frontend memanggil backend Laravel (routes/api.php).
 * Komponen React tidak memanggil fetch() langsung ke /api; mereka memakai objek `api` di bawah.
 * Pemakai: Pages/Peta.tsx (hampir semua endpoint) dan Components/SimulatorRute.tsx (api.lokasi untuk saran nama tempat).
 *
 * [ALUR] komponen -> api.xxx() -> fetch /api/... -> controller Laravel -> service -> PostGIS -> JSON -> komponen.
 *
 * Daftar isi (endpoint yang dipanggil):
 *   [API] GET    /api/lokasi?q=            api.lokasi    cari nama tempat/daerah saja (mode "Lokasi", T-060)
 *   [API] GET    /api/layers/{layer_id}    api.layer     GeoJSON satu dari enam layer [FR-03]
 *   [API] GET    /api/search               api.cari      Top 3 rekomendasi kawasan [FR-05][FR-06][FR-15]
 *   [API] GET    /api/inspect?lat&lng      api.titik     Detail Lokasi titik + isochrone [FR-08][FR-09]
 *   [API] GET    /api/inspect?wilayah_id   api.wilayah   Detail Lokasi satu kelurahan (klik Top 3)
 *   [API] GET    /api/inspect?area=        api.area      Detail Lokasi area yang digambar pengguna
 *   [API] GET    /api/commute              api.rute      estimasi rute A->B [FR-10][FR-11]
 *   [API] POST   /api/lahan                api.lahan     Uji Lahan [FR-23]
 *   [API] GET    /api/perumahan/cari       api.perumahan.cari    listing rumah dalam bbox [FR-24]
 *   [API] POST   /api/perumahan            api.perumahan.unggah  pasang listing [FR-24]
 *   [API] DELETE /api/perumahan/{id}       api.perumahan.hapus   hapus listing pakai token_kelola [FR-24]
 *
 * [BR-6] Persona dan subpreferensi ikut dikirim sebagai query string HANYA untuk menghitung skor saat itu;
 * server tidak menyimpannya. Sumbernya sessionStorage (lib/nalar.ts), bukan cookie atau basis data.
 */
import type { CommuteResponse, InspectResponse, LahanRequest, LahanResponse, LayerKey, LayerResponse, Persona, SaranLokasi, SearchResponse } from '@/types';
import type { PerumahanFeatureCollection, PerumahanRequest, PerumahanUnggahResponse } from '@/types/perumahan';
import type { FeatureCollection } from 'geojson';
import { bacaSubSesi, subKeParam } from './nalar';

/** Subpreferensi sesi (fase 6) ikut dikirim ke /api/search dan /api/inspect; kosong bila semua bawaan. */
// [SUBPREF][BR-6] Dibaca dari sessionStorage setiap kali dipanggil, jadi selalu pilihan terbaru di tab ini.
const sub = () => subKeParam(bacaSubSesi());

/**
 * GET JSON generik. `signal` (AbortController) dipakai untuk membatalkan permintaan lama saat pengguna
 * mengklik titik baru, supaya respons lama tidak menimpa yang baru.
 * Galat: bila status bukan 2xx, pesan `message` dari Laravel (mis. validasi 422) dilempar sebagai Error
 * sehingga bisa langsung ditampilkan (sering lewat teksServer() untuk terjemahan).
 */
async function ambil<T>(url: string, signal?: AbortSignal): Promise<T> {
    const r = await fetch(url, { headers: { Accept: 'application/json' }, signal });
    if (!r.ok) {
        const isi = await r.json().catch(() => ({}));
        throw new Error(isi.message ?? `Permintaan gagal (${r.status}).`);
    }
    return r.json() as Promise<T>;
}

/** DELETE JSON; dipakai hanya oleh perumahan.hapus() (FR-24). */
async function hapusJson<T>(url: string, badan: unknown, signal?: AbortSignal): Promise<T> {
    const r = await fetch(url, {
        method: 'DELETE',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(badan),
        signal,
    });
    if (!r.ok) {
        const isi = await r.json().catch(() => ({}));
        throw new Error(isi.message ?? `Permintaan gagal (${r.status}).`);
    }
    // 204 No Content = berhasil dihapus tanpa badan respons.
    return (r.status === 204 ? null : r.json()) as Promise<T>;
}

/** POST JSON; galat 422 membawa pesan yang bisa langsung ditampilkan. */
async function kirim<T>(url: string, badan: unknown, signal?: AbortSignal): Promise<T> {
    const r = await fetch(url, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(badan),
        signal,
    });
    if (!r.ok) {
        const isi = await r.json().catch(() => ({}));
        throw new Error(isi.message ?? `Permintaan gagal (${r.status}).`);
    }
    return r.json() as Promise<T>;
}

/**
 * Bangun query string. Nilai undefined dilewati (parameter opsional tidak dikirim);
 * larik dikirim gaya PHP `kunci[]=a&kunci[]=b` supaya Laravel membacanya sebagai array (mis. persona[], kota[], sub[]).
 */
const qs = (o: Record<string, string | string[] | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(o)) {
        if (v === undefined) continue;
        if (Array.isArray(v)) v.forEach((x) => p.append(`${k}[]`, x));
        else p.set(k, String(v));
    }
    return p.toString();
};

/** Objek klien API yang diimpor halaman/komponen: `import { api } from '@/lib/api'`. */
export const api = {
    /** [API] GET /api/lokasi — saran nama tempat/daerah (tanpa penilaian persona). */
    lokasi: (q: string, signal?: AbortSignal) => ambil<{ hasil: SaranLokasi[]; message?: string }>(`/api/lokasi?${qs({ q })}`, signal),
    /** [API] GET /api/layers/{layer_id} [FR-03] — FeatureCollection satu layer; Peta.tsx menyimpannya di cache memori. */
    layer: (k: LayerKey) => ambil<LayerResponse>(`/api/layers/${k}`),
    /**
     * [API] GET /api/search [FR-05][FR-06][FR-15] — Top 3 kawasan. `q` = teks bebas (search bar),
     * `kota[]` = filter checkbox kota, `persona[]` = persona aktif sesi, `sub[]` = subpreferensi [SUBPREF].
     */
    cari: (q: { q?: string; kota?: string[]; persona: Persona[] }, signal?: AbortSignal) => ambil<SearchResponse>(`/api/search?${qs({ ...q, sub: sub() })}`, signal),
    /**
     * Titik + jangkauan waktu tempuh (isochrone, T-056): `mode` pedestrian/bicycle/auto, `minutes` 1–60.
     * [API] GET /api/inspect?lat=&lng= [FR-08][FR-09] — skor bintang per persona untuk satu titik klik.
     * `iso` opsional: tanpa iso, server memakai moda bawaan dan 10 menit (InspectController). Dipakai juga
     * oleh Peta.tsx untuk memberi nama titik rute A/B.
     */
    titik: (lat: number, lng: number, persona: Persona[], signal?: AbortSignal, iso?: { mode: string; minutes: number }) =>
        ambil<InspectResponse & { isochrone?: FeatureCollection | null }>(`/api/inspect?${qs({ lat, lng, persona, sub: sub(), ...(iso ?? {}) })}`, signal),
    /** [API] GET /api/inspect?wilayah_id= [FR-08] — Detail Lokasi satu kelurahan (dipakai saat kartu Top 3 diklik). */
    wilayah: (id: number, persona: Persona[], signal?: AbortSignal) => ambil<InspectResponse>(`/api/inspect?${qs({ wilayah_id: id, persona, sub: sub() })}`, signal),
    /**
     * Area gambar pengguna: titik sudut sebagai "lng,lat;lng,lat;...".
     * [API] GET /api/inspect?area= — urutan lng,lat (sumbu X,Y seperti GeoJSON/WKT), dibulatkan 6 desimal (~0,1 m).
     */
    area: (sudut: { lat: number; lng: number }[], persona: Persona[], signal?: AbortSignal) =>
        ambil<InspectResponse>(`/api/inspect?${qs({ area: sudut.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';'), persona, sub: sub() })}`, signal),
    /**
     * [API] GET /api/commute [FR-10][FR-11] — estimasi jarak/waktu/biaya A->B. `dari`/`ke` berformat "lat,lng"
     * (kebalikan dari `area`). Parameter hanya dikirim bila bukan bawaan: `tol=0` bila hindari tol, `gg=1` bila
     * hindari ganjil-genap, `kendaraan=motor` untuk motor. Routing (Valhalla/OSRM) dilakukan di server.
     */
    rute: (a: { lat: number; lng: number }, b: { lat: number; lng: number }, signal?: AbortSignal, lewatTol = true, hargaBbm?: number, hindariGg = false, kendaraan: 'mobil' | 'motor' = 'mobil') =>
        ambil<CommuteResponse>(`/api/commute?${qs({ dari: `${a.lat},${a.lng}`, ke: `${b.lat},${b.lng}`, tol: lewatTol ? undefined : 0, gg: hindariGg ? 1 : undefined, bbm: hargaBbm, kendaraan: kendaraan === 'motor' ? 'motor' : undefined })}`, signal),
    /** Uji Lahan (FR-23). [API] POST /api/lahan — badan JSON berisi geometri lahan, tipe, asumsi, zona, akses. */
    lahan: (badan: LahanRequest, signal?: AbortSignal) => kirim<LahanResponse>('/api/lahan', badan, signal),
    /** FR-24 (listing properti, disetujui PM dan tim 26 Nov 2026) — kontrak di docs/SISTEM.md bagian 2, lihat docs/RENCANA.md TBD-12. */
    perumahan: {
        /** [API] GET /api/perumahan/cari?bbox=barat,selatan,timur,utara[&tipe=] — listing dalam kotak batas (WGS84). */
        cari: (bbox: [number, number, number, number], tipe?: TipePerumahanQs, signal?: AbortSignal) =>
            ambil<PerumahanFeatureCollection>(`/api/perumahan/cari?${qs({ bbox: bbox.join(','), tipe })}`, signal),
        /** [API] POST /api/perumahan — pasang listing (lokasi + kontak + harga indikatif, tanpa transaksi); respons memuat token_kelola. */
        unggah: (badan: PerumahanRequest, signal?: AbortSignal) => kirim<PerumahanUnggahResponse>('/api/perumahan', badan, signal),
        /** [API] DELETE /api/perumahan/{id} — hapus listing; butuh token_kelola yang diberikan saat unggah (pengganti akun). */
        hapus: (id: number, tokenKelola: string, signal?: AbortSignal) => hapusJson<null>(`/api/perumahan/${id}`, { token_kelola: tokenKelola }, signal),
    },
};

type TipePerumahanQs = PerumahanRequest['tipe'] | undefined;
