/**
 * Visual Explorer (UI01–UI05). Tata letak design-system.md bagian 5: search + satu panel di kolom kiri,
 * tombol merek kanan atas, LAYER/PERSONA + panel kanan di kanan bawah; tengah bawah: slider tahun di atas bilah alat
 * (Jelajah / Titik / Area, mode tampilan 2D / Miring / 3D, zoom).
 *
 * HALAMAN PETA UTAMA (/peta) — "otak" frontend NalarRuang. Dirender lewat Route::inertia('/peta', 'Peta')
 * di routes/web.php dan dimuat oleh resources/js/app.tsx. Komponen ini memegang SEMUA state halaman
 * (persona sesi, layer, pencarian, detail lokasi, rute, Uji Lahan, listing) lalu meneruskannya sebagai props
 * ke komponen tampilan (Components/) dan ke peta (Map/PetaPilihan). Komponen ini tidak menyentuh Leaflet/MapLibre langsung.
 *
 * [ALUR] klik/ketik pengguna -> handler di sini -> lib/api.ts -> controller Laravel -> service -> PostGIS
 *        -> JSON -> state di sini -> props ke panel kiri/kanan dan ke PetaPilihan.
 *
 * Kebutuhan yang dipenuhi di berkas ini (cari tag-nya dengan Ctrl+F):
 *   [FR-01] basemap via PetaPilihan        [FR-03][FR-04] layer + slider tahun Mesin Waktu
 *   [FR-05][FR-06][FR-07][FR-15] pencarian, Top 3, fly-to, mode cari
 *   [FR-08][FR-09] Detail Lokasi + isochrone     [FR-10][FR-11][FR-16] Commute Simulator
 *   [FR-13][FR-14][FR-19][BR-6] persona sesi     [FR-18] drawer menu     [FR-23] Uji Lahan
 *   [FR-24] listing rumah     [MODE-PEMULA] mode Newbie/Pro + tips + tur panduan
 *
 * Daftar bagian (cari "[BAGIAN]"): Konstanta & helper, State, Onboarding & tips, Persona sesi, Layer,
 * Pencarian, Detail Lokasi & isochrone, Area gambar & kamera, Commute Simulator, Uji Lahan, Klik peta & panel,
 * Render.
 */
import { Head, Link } from '@inertiajs/react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FeatureCollection, Geometry, Polygon } from 'geojson';
import type { CommuteResponse, JenisAkses, JenisZona, LahanRequest, HasilSearch, InspectResponse, LahanResponse, LayerKey, LayerResponse, Persona, SaranLokasi } from '@/types';
import { api } from '@/lib/api';
import { useProyekLahan } from '@/lib/proyekLahan';
import { buatUid, dariServer, keZonaApi, rapikan } from '@/lib/layerLahan';
import { luasM2 } from '@/lib/batasLahan';
import { kebutuhanLuas, tempatkanZona } from '@/lib/penempatan';
import { teksServer, useBahasa } from '@/lib/bahasa';
import { bacaPersonaSesi, PERSONA, simpanPersonaSesi, SUBFITUR, type IsochroneMode, type Simbol, bacaSubSesi, simpanSubSesi, type SubPilihan } from '@/lib/nalar';
import type { ModeKamera, TitikPeta } from '@/Map/PetaExplorer';
import PetaPilihan, { type MesinPeta } from '@/Map/PetaPilihan';
import { luasPoligonM2, teksLuas } from '@/Map/isiPeta';
import { mapLibreBolehDipakai } from '@/Map/maplibre';
import { bangunEkstrusi, type Gaya3D } from '@/lib/ekstrusi3d';
import { bacaBerkas, bangunGeoJSON, bungkusProyek, EKSTENSI, namaBerkas, type DesainImpor } from '@/lib/berkasLahan';
import { simpanBerkas } from '@/lib/simpanBerkas';
import { buatSkema, namaBerikut, type SkemaLahan } from '@/lib/skemaLahan';
import { bacaSesi, gantiTipe, KUNCI_SESI, tulisSesi, type SimpananTipe } from '@/lib/simpanTab';
import { putarDesain } from '@/lib/putar';
import { geserInti } from '@/lib/intiLahan';
import { bangunDxf } from '@/lib/dxfLahan';
import { bangunCsv, bangunHtml, judul as judulLaporan } from '@/lib/laporanLahan';
import { BilahAlat, type Alat } from '@/Components/BilahAlat';
import { Ikon, Memuat, Toast, type NadaToast } from '@/Components/Dasar';
import { PanelFilter, PanelLokasi, PanelTop3, SearchBar, type ModeCari } from '@/Components/Pencarian';
import { DetailLokasi } from '@/Components/DetailLokasi';
import { SimulatorRute, type Moda, type TitikRute } from '@/Components/SimulatorRute';
import { PanelLayer, PanelProfilPersona, SliderTahun, TombolLayerPersona, TombolMerek, type PanelKananKey, type StatusLayer } from '@/Components/PanelKananPeta';
import { DialogPersona, DrawerMenu, type TabMenu } from '@/Components/MenuPersona';
import { Panduan, sudahLihatPanduan, type PaketPanduan } from '@/Components/Panduan';
import { PanelListing, kunciToken } from '@/Components/PanelListing';
import { bacaModeSesi, KartuTips, simpanModeSesi, tandaiTips, tipsTerlihat, TIPS, type ModePengguna } from '@/Components/TipsPemula';
import type { PerumahanFeatureCollection } from '@/types/perumahan';

/** Seluruh cakupan peta (barat, selatan, timur, utara): listing FR-24 sedikit, jadi diambil sekaligus lalu disaring di klien. */
const BBOX_JABODETABEK: [number, number, number, number] = [106.15, -6.85, 107.35, -5.85];
import { PanelLahan, type JenisLaporan, type JenisUnduhan, type ModeGambar } from '@/Components/PanelLahan';

// ===== [BAGIAN] Konstanta & helper =====

// Pratinjau 3D Uji Lahan (three.js) dimuat malas: baru diunduh saat dibuka, halaman peta tetap ringan.
const Pratinjau3D = lazy(() => import('@/Components/Pratinjau3D'));

/** Panel kiri yang sedang terbuka; hanya satu sekaligus (null = tidak ada). */
type PanelKiri = 'top3' | 'lokasi' | 'filter' | 'detail' | 'rute' | 'lahan' | 'listing' | null;

/** [FR-08] Respons GET /api/inspect untuk titik, ditambah poligon isochrone dan metanya (moda, menit). */
type InspectDenganIsochrone = InspectResponse & {
    isochrone?: FeatureCollection | null;
    isochrone_meta?: {
        mode: IsochroneMode;
        minutes: number;
        aktif: boolean;
    } | null;
};

// [FR-03] Layer yang langsung menyala saat halaman dibuka.
const LAYER_AWAL: LayerKey[] = ['mobilitas'];

// [RUMUS] Batas alat Area: luas maksimal 25 km² (25.000.000 m², sama dengan validasi server) dan 60 titik sudut.
const LUAS_AREA_MAKS = 25_000_000;
const SUDUT_MAKS = 60;
// Kunci sessionStorage untuk preferensi tampilan (bukan persona).
const KUNCI_KAMERA = 'nr-mode-kamera';
const KUNCI_GAYA_3D = 'nr-gaya-3d';

/** Gaya 3D Uji Lahan yang dipilih (sampai tab browser ditutup); bawaan realistis. */
function gaya3DTersimpan(): Gaya3D {
    try {
        return sessionStorage.getItem(KUNCI_GAYA_3D) === 'warna' ? 'warna' : 'realistis';
    } catch {
        return 'realistis';
    }
}

/** Mode kamera terakhir di tab ini: 'atas' (2D), 'miring', atau '3d'. Bawaan 2D. */
function kameraTersimpan(): ModeKamera {
    try {
        const v = sessionStorage.getItem(KUNCI_KAMERA);
        return v === 'miring' || v === '3d' ? v : 'atas';
    } catch {
        return 'atas';
    }
}

/**
 * Moda jangkauan bawaan alat Titik: mobil untuk Driver saja, selain itu jalan kaki.
 * [FR-08] Bila Driver dan Commuter dipilih bersama, jalan kaki yang menang.
 */
function modeDefaultPersona(p: Persona[]): IsochroneMode {
    return p.includes('driver') && !p.includes('commuter') ? 'auto' : 'pedestrian';
}

/**
 * Komponen halaman /peta (Visual Explorer). Tanpa props: semua data diambil lewat lib/api.ts di dalam halaman.
 * Pola umum: setiap fitur punya state di sini + fungsi handler; komponen anak hanya menampilkan dan memanggil callback.
 */
export default function Peta() {
    // ===== [BAGIAN] State =====
    const { t, bahasa } = useBahasa();
    // [FR-14][BR-6] Persona aktif: diisi dari sessionStorage/URL di efek "Persona sesi", tidak pernah dari server.
    const [persona, setPersona] = useState<Persona[]>([]);
    // Subpreferensi persona (fase 6): hanya di sesi, dikirim api.ts sebagai sub[].
    const [sub, setSub] = useState<SubPilihan>(() => bacaSubSesi());
    // Mode Newbie/Pro (fase 7): hanya di sesi.
    // [MODE-PEMULA] null = belum memilih (dipilih di dialog persona).
    const [modePengguna, setModePengguna] = useState<ModePengguna | null>(() => bacaModeSesi());
    const [tips, setTips] = useState<string | null>(null);
    // [FR-13] true = dialog pilih persona tampil (sesi baru tanpa persona).
    const [dialogPersona, setDialogPersona] = useState(false);
    // true setelah persona sesi selesai dibaca; mencegah dialog/tur muncul sebelum waktunya.
    const [siap, setSiap] = useState(false);
    const [panduan, setPanduan] = useState<PaketPanduan | null>(null);
    const panduanDicek = useRef(false);

    // Panel yang terbuka: kiri (Top 3/detail/rute/lahan/listing...), kanan (Layer/Persona), drawer menu [FR-18].
    const [panelKiri, setPanelKiri] = useState<PanelKiri>(null);
    const [panelKanan, setPanelKanan] = useState<PanelKananKey>(null);
    const [drawer, setDrawer] = useState<TabMenu | null>(null);
    const [toast, setToast] = useState<{ teks: string; nada: NadaToast; kunci: number } | null>(null);

    // Layer
    // [FR-03] layerAktif = saklar per layer; layerStatus = 'loading'/'error'; layerData = GeoJSON yang sedang tampil.
    const [layerAktif, setLayerAktif] = useState<Partial<Record<LayerKey, boolean>>>({});
    const [layerStatus, setLayerStatus] = useState<Partial<Record<LayerKey, StatusLayer>>>({});
    const [layerData, setLayerData] = useState<Partial<Record<LayerKey, LayerResponse>>>({});
    // Cache memori: layer yang pernah diunduh tidak diminta ulang ke server saat dinyalakan lagi.
    const cacheLayer = useRef<Partial<Record<LayerKey, LayerResponse>>>({});
    // [FR-04] Tahun slider Mesin Waktu (proyek dengan tahun target <= tahun ini yang tampil).
    const [tahun, setTahun] = useState(2026);

    // Pencarian
    // [FR-05][FR-06] kueri = isi search bar; hasil = Top 3 dari /api/search; top3Aktif = kartu yang dipilih.
    // [FR-15] modeCari: 'rekomendasi' (Top 3), 'lokasi' (cari nama tempat), 'rumah' (listing FR-24).
    const [kueri, setKueri] = useState('');
    const [hasil, setHasil] = useState<HasilSearch[] | null>(null);
    const [pesanCari, setPesanCari] = useState<string | undefined>();
    const [mencari, setMencari] = useState(false);
    const [top3Aktif, setTop3Aktif] = useState<number | null>(null);
    const [modeCari, setModeCari] = useState<ModeCari>('rekomendasi');
    // Listing rumah (FR-24) di peta utama.
    const [listingFc, setListingFc] = useState<PerumahanFeatureCollection | null>(null);
    const [memuatListing, setMemuatListing] = useState(false);
    const [galatListing, setGalatListing] = useState<string | null>(null);
    const [kueriListing, setKueriListing] = useState('');
    const [listingAktif, setListingAktif] = useState<number | null>(null);
    const [listingTambah, setListingTambah] = useState(false);
    const [listingBaru, setListingBaru] = useState<TitikPeta | null>(null);
    /** [FR-24][API] GET /api/perumahan/cari — ambil semua listing se-Jabodetabek sekali; penyaringan teks di PanelListing. */
    const muatListing = () => {
        setMemuatListing(true);
        setGalatListing(null);
        api.perumahan
            .cari(BBOX_JABODETABEK)
            .then(setListingFc)
            .catch((e: Error) => setGalatListing(e.message))
            .finally(() => setMemuatListing(false));
    };
    /** [FR-24] Buka panel listing dengan kata kunci `q`; data diunduh hanya bila belum pernah. */
    const bukaListing = (q: string) => {
        setKueriListing(q);
        setListingTambah(false);
        setListingBaru(null);
        setPanelKiri('listing');
        if (!listingFc) muatListing();
    };
    const [hasilLokasi, setHasilLokasi] = useState<SaranLokasi[] | null>(null);

    // Detail & Isochrone
    // [FR-08] detail = respons /api/inspect (titik, wilayah, atau area); pin = penanda titik yang diklik.
    // [FR-07] terbangKe: perintah fly-to ke peta; `kunci` baru (Date.now()) memicu terbang walau tujuannya sama.
    // batalDetail: AbortController permintaan inspect terakhir (klik baru membatalkan yang lama).
    const [detail, setDetail] = useState<InspectDenganIsochrone | null>(null);
    const [memuatDetail, setMemuatDetail] = useState(false);
    const [galatDetail, setGalatDetail] = useState<string | null>(null);
    const [pin, setPin] = useState<TitikPeta | null>(null);
    const [isoMode, setIsoMode] = useState<IsochroneMode>('pedestrian');
    const [isoMinutes, setIsoMinutes] = useState<number>(10);
    const [wilayahTerpilih, setWilayahTerpilih] = useState<Geometry | null>(null);
    const [terbangKe, setTerbangKe] = useState<{ geometri?: Geometry; titik?: TitikPeta; kunci: number; paskan?: boolean } | null>(null);
    const batalDetail = useRef<AbortController | null>(null);

    // Rute
    // [FR-10][FR-11] ruteA/ruteB = pin asal/tujuan; menunggu = pin mana yang akan diisi klik peta berikutnya.
    // rute = hasil mobil (juga memuat rute transit `publik`), ruteMotor = hasil motor. Harga BBM Rp/liter, konsumsi km/liter.
    const [ruteA, setRuteA] = useState<TitikRute>(null);
    const [ruteB, setRuteB] = useState<TitikRute>(null);
    const [menunggu, setMenunggu] = useState<'a' | 'b' | null>(null);
    const [rute, setRute] = useState<CommuteResponse | null>(null);
    const [ruteMotor, setRuteMotor] = useState<CommuteResponse | null>(null);
    const [memuatRute, setMemuatRute] = useState(false);
    const [moda, setModa] = useState<Moda>('mobil');
    const [lewatTol, setLewatTol] = useState(true);
    const [hargaBbm, setHargaBbm] = useState(10000);
    const [hindariGg, setHindariGg] = useState(false);
    const [konsumsiBbm, setKonsumsiBbm] = useState(12);
    // Indeks rute alternatif terpilih per moda (0 = tercepat/terbaik; maks 3 per moda, ala Google Maps).
    const [altIndex, setAltIndex] = useState<Record<Moda, number>>({ mobil: 0, motor: 0, transit: 0 });

    // Mobil dan motor di-fetch paralel agar 3 kotak moda (Mobil/Motor/Transit) tampil sekaligus;
    // ganti konsumsi BBM bawaan saat beralih moda supaya estimasi liter langsung masuk akal.
    // [RUMUS] Konsumsi bawaan: motor 40 km/liter, mobil 12 km/liter (bisa diubah pengguna di panel).
    const ubahModa = (m: Moda) => {
        setModa(m);
        setKonsumsiBbm(m === 'motor' ? 40 : 12);
    };

    // Bilah alat: Jelajah / Titik / Area, mode kamera, zoom
    const [alat, setAlat] = useState<Alat>('titik');
    const [sudutArea, setSudutArea] = useState<TitikPeta[]>([]);
    const [memuatArea, setMemuatArea] = useState(false);
    const areaTerakhir = useRef<TitikPeta[] | null>(null);
    const [modeKamera, setModeKamera] = useState<ModeKamera>(kameraTersimpan);
    // [CADANGAN] Mesin peta yang benar-benar aktif (dilaporkan PetaPilihan lewat onMesin): 'maplibre' atau 'leaflet'.
    // Tombol 2D/Miring/3D hanya tersedia di MapLibre.
    const [mesin, setMesin] = useState<MesinPeta>('leaflet');
    const [perintahZoom, setPerintahZoom] = useState<{ arah: 1 | -1; kunci: number } | null>(null);

    // Uji Lahan (FR-23)
    // [FR-23] alatLahan = perintah ke peta untuk mulai menggambar (mode Kotak/Poligon); selesaiLahan = sinyal tutup poligon.
    const [alatLahan, setAlatLahan] = useState<{ mode: ModeGambar; kunci: number } | null>(null);
    const [selesaiLahan, setSelesaiLahan] = useState(0);
    // Desain lahan (lahan, tipe, asumsi, pola, zona, akses) hidup di satu proyek dengan riwayat undo/redo (lib/proyekLahan.ts).
    // Nama dan bentuk setternya sama dengan useState, jadi pemakai di bawah tidak berubah.
    const proyekLahan = useProyekLahan();
    const {
        geom: geomLahan,
        tipe: tipeLahan,
        asumsi: asumsiLahan,
        pola: polaLahan,
        zona: zonaLahan,
        akses: aksesLahan,
        isiSisa: isiSisaLahan,
        targetJumlah: targetLahan,
        kunciUkuran: kunciUkuranLahan,
        laranganBanjir: laranganBanjirLahan,
        inti: intiLahan,
        setGeom: setGeomLahan,
        setAsumsi: setAsumsiLahan,
        setZona: setZonaLahan,
        setAkses: setAksesLahan,
    } = proyekLahan;
    const [hasilLahan, setHasilLahan] = useState<LahanResponse | null>(null);
    const [tambahZona, setTambahZona] = useState<{ jenis: JenisZona; kunci: number; geometri?: Polygon | null } | null>(null);
    /** Kunci baru = peta diminta menggambar ulang bentuk lahan dari `geom` (setelah undo/redo). */
    const [pulihLahan, setPulihLahan] = useState<{ geom: Polygon; kunci: number } | null>(null);
    // Panel layer Uji Lahan: layer terpilih, lahan terkunci, dan jenis isi hasil yang disembunyikan (hanya tampilan, tanpa undo).
    const [zonaDipilih, setZonaDipilih] = useState<string | null>(null);
    const [lahanTerkunci, setLahanTerkunci] = useState(false);
    const [isiSembunyi, setIsiSembunyi] = useState<string[]>([]);
    /** Zona yang tampil di panel layer: zona pengguna, atau zona bawaan pola dari server bila belum ada. */
    const daftarZona = useMemo(() => zonaLahan ?? dariServer(hasilLahan?.zona), [zonaLahan, hasilLahan?.zona]);
    // Luas tiap zona (m²) dari hasil server, dipetakan ke uid zona di panel. Zona pengguna dicocokkan lewat indeks
    // urutan (properties.id = indeks); zona bawaan server memakai uid "srv-<id>".
    const luasZona = useMemo(() => {
        const m = new Map<string, number>();
        const fitur = hasilLahan?.zona?.features ?? [];
        if (zonaLahan) zonaLahan.forEach((z, i) => {
            const f = fitur.find((x) => x.properties.id === i);
            if (f) m.set(z.uid, f.properties.luas_m2);
        });
        else fitur.forEach((f) => m.set(`srv-${f.properties.id}`, f.properties.luas_m2));
        return m;
    }, [zonaLahan, hasilLahan?.zona]);
    /** Jenis isi hasil hitungan yang ada sekarang (unit, kavling, slot, ...) beserta jumlahnya. */
    const isiLahan = useMemo(() => {
        const hitung = new Map<string, number>();
        for (const f of hasilLahan?.geometri_kapasitas?.features ?? []) {
            const j = String((f.properties as { jenis?: unknown } | null)?.jenis ?? '');
            if (j) hitung.set(j, (hitung.get(j) ?? 0) + 1);
        }
        // Urutan tampil tetap; jenis yang tidak dikenal (indexOf -1 -> 99) diletakkan paling akhir.
        const urutan = ['unit', 'kavling', 'jalan', 'koridor', 'taman', 'parkir', 'slot', 'lobi', 'jalur', 'inti', 'void', 'tapak', 'akses'];
        return [...hitung.keys()].sort((a, b) => (urutan.indexOf(a) + 100) % 100 - (urutan.indexOf(b) + 100) % 100).map((jenis) => ({ jenis, jumlah: hitung.get(jenis) ?? 0 }));
    }, [hasilLahan?.geometri_kapasitas]);
    /** Luas taman dari sisa lahan (zona tambahan dari server, tidak ada di daftar layer), bila opsinya aktif. */
    const sisaTaman = useMemo(() => {
        if (!zonaLahan || !isiSisaLahan) return undefined;
        // Zona taman sisa ditambahkan server setelah zona pengguna, jadi id-nya = jumlah zona pengguna.
        return hasilLahan?.zona?.features.find((f) => f.properties.id === zonaLahan.length)?.properties.luas_m2;
    }, [zonaLahan, isiSisaLahan, hasilLahan?.zona]);
    const zonaSembunyi = useMemo(() => (zonaLahan ?? []).flatMap((z, i) => (z.sembunyi ? [i] : [])), [zonaLahan]);
    const [tambahAkses, setTambahAkses] = useState<{ jenis: JenisAkses; kunci: number } | null>(null);
    const [tampil3D, setTampil3D] = useState(false);
    const [gaya3D, setGaya3DState] = useState<Gaya3D>(gaya3DTersimpan);
    const setGaya3D = (g: Gaya3D) => {
        setGaya3DState(g);
        try {
            sessionStorage.setItem(KUNCI_GAYA_3D, g);
        } catch {
            /* tanpa sessionStorage: cukup di memori */
        }
    };
    // Pilihan gaya hanya berarti untuk kos/apartemen (rumah selalu berbentuk rumah).
    const bisaGaya3D = hasilLahan?.tipe === 'kos' || hasilLahan?.tipe === 'apartemen';
    // Hasil Uji Lahan 3D langsung di peta (MapLibre). Kamera sebelumnya diingat supaya kembali ke 2D memulihkannya.
    const [lahan3DPeta, setLahan3DPeta] = useState(false);
    // [CADANGAN] Dicek sekali: 3D di peta hanya bila MapLibre boleh dipakai (WebGL ada, tidak dipaksa Leaflet).
    const [bisa3DPeta] = useState(mapLibreBolehDipakai);
    const kameraSebelum3D = useRef<ModeKamera | null>(null);
    const [layarPenuh, setLayarPenuh] = useState(false);
    const [mengunduh, setMengunduh] = useState(false);
    /** Skema yang disimpan untuk dibandingkan; hanya di sesi ini (lib/skemaLahan.ts). */
    const [skema, setSkema] = useState<SkemaLahan[]>([]);
    /** Pengaturan tab tipe bangunan lain (lib/simpanTab.ts); tab aktif ada di proyekLahan. */
    const simpananTipe = useRef<SimpananTipe>({});
    /** Mode gambar terakhir (Kotak/Poligon), ikut disimpan di sesi. */
    const modeTerakhir = useRef<ModeGambar>('kotak');
    const [memuatLahan, setMemuatLahan] = useState(false);
    const [galatLahan, setGalatLahan] = useState<string | null>(null);
    /** True bila perubahan terakhir datang dari menggambar/menarik lahan (dikirim tanpa jeda). */
    const lahanDariPeta = useRef(false);
    // Satu permintaan /api/lahan berjalan sekaligus; permintaan baru selama itu hanya menyimpan yang terakhir di antrean.
    const lahanJalan = useRef<AbortController | null>(null);
    const lahanAntre = useRef<LahanRequest | null>(null);

    // Sub-fitur yang disembunyikan
    // [FR-02][FR-20] subMati = simbol legenda yang dimatikan pengguna di panel Layer.
    const [subMati, setSubMati] = useState<Simbol[]>([]);
    /**
     * [FR-02] Data layer yang benar-benar dikirim ke peta: fitur yang cocok dengan predikat SUBFITUR yang dimatikan dibuang.
     * Saat Commute Simulator moda Transit menampilkan rute umum, jaringan transit/tol/ganjil-genap disembunyikan
     * agar garis rute terbaca. Bila tidak ada yang disaring, objek asli dikembalikan (tanpa salinan).
     */
    const layerTampil = useMemo(() => {
        const saring = subMati.map((s) => SUBFITUR[s]).filter((f): f is NonNullable<typeof f> => !!f);
        if (panelKiri === 'rute' && moda === 'transit' && rute?.publik) {
            saring.push((p) => ['krl', 'mrt', 'lrt', 'brt', 'stasiun', 'halte', 'tol', 'ganjil_genap'].includes(String(p.jenis)));
        }
        if (!saring.length) return layerData;
        const hasil: typeof layerData = {};
        for (const [k, fc] of Object.entries(layerData) as [LayerKey, LayerResponse][]) {
            const sisa = fc.features.filter((f) => !saring.some((cek) => cek((f.properties ?? {}) as Record<string, unknown>)));
            hasil[k] = sisa.length === fc.features.length ? fc : { ...fc, features: sisa };
        }
        return hasil;
    }, [layerData, subMati, panelKiri, moda, rute]);

    // ===== [BAGIAN] Onboarding & tips [MODE-PEMULA] =====
    // Onboarding
    // Tur panduan dibuka sekali setelah persona siap dan dialog persona tertutup. `?panduan` di URL memaksa tur.
    useEffect(() => {
        if (!siap || dialogPersona || panduanDicek.current) return;
        panduanDicek.current = true;
        // Pro tidak diberi tur; Newbie mendapat tur lengkap sekali per sesi.
        if (new URLSearchParams(window.location.search).has('panduan')) setPanduan('lengkap');
        else if (modePengguna === 'newbie' && !tipsTerlihat().includes('tur')) {
            tandaiTips('tur');
            setPanduan('lengkap');
        }
        else if (modePengguna !== 'pro' && !sudahLihatPanduan()) setPanduan('lengkap');
    }, [siap, dialogPersona]);

    /** Tampilkan toast (notifikasi singkat). Hilang otomatis setelah 4 detik (efek di bawah). */
    const kabar = useCallback((teks: string, nada: NadaToast = 'info') => setToast({ teks, nada, kunci: Date.now() }), []);
    useEffect(() => {
        if (!toast) return;
        const t = setTimeout(() => setToast(null), 4000);
        return () => clearTimeout(t);
    }, [toast]);

    // Mode Newbie: tips sekali per fitur per sesi, saat panelnya pertama kali dibuka (tidak saat tur berjalan).
    useEffect(() => {
        if (modePengguna !== 'newbie' || panduan || dialogPersona) return;
        const kunci = panelKanan === 'layer' || panelKanan === 'persona' ? panelKanan : panelKiri;
        if (!kunci || !TIPS[kunci] || tipsTerlihat().includes(kunci)) return;
        tandaiTips(kunci);
        setTips(kunci);
    }, [panelKiri, panelKanan, modePengguna, panduan, dialogPersona]);
    // Kartu tips hilang sendiri setelah 12 detik.
    useEffect(() => {
        if (!tips) return;
        const w = setTimeout(() => setTips(null), 12000);
        return () => clearTimeout(w);
    }, [tips]);

    // ===== [BAGIAN] Persona sesi [FR-13][FR-14][FR-19][BR-6] =====
    // Persona sesi
    // Sekali saat halaman dibuka: persona diambil dari `?persona=commuter,zen` (pintasan demo) atau sessionStorage.
    // Belum ada -> dialog pilih persona [FR-13]. Layer awal juga dinyalakan di sini.
    useEffect(() => {
        const dariUrl = new URLSearchParams(window.location.search).get('persona')?.split(',').filter((x): x is Persona => x in PERSONA);
        if (dariUrl?.length) simpanPersonaSesi(dariUrl);
        const p = dariUrl?.length ? dariUrl : bacaPersonaSesi();
        if (p?.length) {
            setPersona(p);
            setIsoMode(modeDefaultPersona(p));
        } else {
            setDialogPersona(true);
        }
        setSiap(true);
        LAYER_AWAL.forEach((k) => nyalakanLayer(k));
    }, []);

    /** [FR-14][FR-19][BR-6] Ganti persona: state + sessionStorage (tidak dikirim ke server untuk disimpan). */
    const ubahPersonaSesi = (p: Persona[]) => {
        setPersona(p);
        setIsoMode(modeDefaultPersona(p));
        if (!simpanPersonaSesi(p)) kabar(t('Gagal menyimpan preferensi. Coba pilih lagi.', 'Could not save your preferences. Please choose again.'), 'danger');
    };

    /** [FR-19] Centang/lepas satu persona dari panel profil; minimal satu persona harus tetap aktif. */
    const balikPersona = (p: Persona) => {
        if (persona.includes(p) && persona.length === 1) {
            kabar(t('Pilih minimal satu persona dulu, ya.', 'Please choose at least one persona first.'), 'warning');
            return;
        }
        const baru = persona.includes(p) ? persona.filter((x) => x !== p) : [...persona, p];
        ubahPersonaSesi(baru);
        kabar(t('Preferensi persona tersimpan untuk sesi ini.', 'Persona preferences saved for this session.'), 'success');
    };

    /** [SUBPREF][BR-6] Ubah subpreferensi satu persona; disimpan di sessionStorage, dibaca api.ts saat memanggil API. */
    const ubahSub = (p: Persona, k: string[]) => {
        const baru = { ...sub, [p]: k };
        simpanSubSesi(baru);
        setSub(baru);
    };

    // [FR-09][FR-19] Persona/subpreferensi berubah saat Detail Lokasi terbuka -> skor bintang dihitung ulang
    // untuk objek yang sama (titik, area, atau wilayah) tanpa terbang ulang.
    useEffect(() => {
        if (!detail) return;
        if (detail.jenis_geometri === 'titik') muatTitik({ lat: detail.lat, lng: detail.lng }, false, isoMode, isoMinutes);
        else if (detail.jenis_geometri === 'area') areaTerakhir.current && muatArea(areaTerakhir.current);
        else muatWilayah(detail.wilayah_id, false);
    }, [persona, sub]);

    // ===== [BAGIAN] Layer [FR-03] =====
    // Layer
    /**
     * [FR-03][ALUR] Nyalakan satu layer: pakai cache bila ada, kalau tidak [API] GET /api/layers/{k}.
     * Gagal -> status 'error' (panel Layer menampilkan tombol Coba lagi).
     */
    async function nyalakanLayer(k: LayerKey) {
        setLayerAktif((a) => ({ ...a, [k]: true }));
        if (cacheLayer.current[k]) {
            setLayerData((d) => ({ ...d, [k]: cacheLayer.current[k] }));
            return;
        }
        setLayerStatus((s) => ({ ...s, [k]: 'loading' }));
        try {
            const fc = await api.layer(k);
            cacheLayer.current[k] = fc;
            setLayerData((d) => ({ ...d, [k]: fc }));
            setLayerStatus((s) => ({ ...s, [k]: undefined }));
        } catch {
            setLayerStatus((s) => ({ ...s, [k]: 'error' }));
        }
    }

    /** [FR-03] Saklar layer: mati -> datanya dikeluarkan dari peta (cache tetap disimpan); hidup -> nyalakanLayer. */
    const toggleLayer = (k: LayerKey) => {
        if (layerAktif[k]) {
            setLayerAktif((a) => ({ ...a, [k]: false }));
            setLayerData((d) => {
                const salin = { ...d };
                delete salin[k];
                return salin;
            });
        } else {
            nyalakanLayer(k);
        }
    };


    // ===== [BAGIAN] Pencarian [FR-05][FR-06][FR-07][FR-15] =====
    // Pencarian
    /**
     * [FR-05][FR-06][ALUR] Cari Top 3 kawasan: [API] GET /api/search dengan teks bebas `q` atau filter `kota[]`,
     * plus persona sesi. Hasil ditampilkan di PanelTop3 dan peta [FR-07] terbang membingkai ketiga kawasan.
     */
    const jalankanCari = async (q: { q?: string; kota?: string[]; persona: Persona[] }) => {
        setDetail(null);
        setPin(null);
        setWilayahTerpilih(null);

        setPanelKiri('top3');
        setMencari(true);
        setHasil(null);
        setTop3Aktif(null);
        try {
            const r = await api.cari(q);
            setHasil(r.hasil);
            setPesanCari(r.message);
            if (r.hasil.length) {
                // [FR-07] Satukan geometri Top 3 jadi GeometryCollection agar peta bisa fit-bounds ke semuanya.
                const semua = { type: 'GeometryCollection', geometries: r.hasil.map((h) => h.geometri) } as Geometry;
                setTerbangKe({ geometri: semua, kunci: Date.now() });
            }
        } catch (e) {
            setHasil([]);
            setPesanCari((e as Error).message);
        } finally {
            setMencari(false);
        }
    };

    // Pencarian lokasi saja (T-060): hanya mencari tempat/daerah yang diketik, tanpa penilaian persona.
    // [FR-15][API] GET /api/lokasi. Minimal 3 huruf; bila hanya satu hasil, langsung dibuka sebagai titik.
    const jalankanLokasi = async (q: string) => {
        setDetail(null);
        setPin(null);
        setWilayahTerpilih(null);
        setHasil(null);
        setTop3Aktif(null);
        setPanelKiri('lokasi');
        setMencari(true);
        setHasilLokasi(null);
        setPesanCari(undefined);
        try {
            if (q.length < 3) {
                setHasilLokasi([]);
                setPesanCari(t('Ketik minimal 3 huruf.', 'Type at least 3 letters.'));
                return;
            }
            const r = await api.lokasi(q);
            setHasilLokasi(r.hasil);
            setPesanCari(r.message);
            if (r.hasil.length === 1) pilihLokasi(r.hasil[0]);
        } catch (e) {
            setHasilLokasi([]);
            setPesanCari((e as Error).message);
        } finally {
            setMencari(false);
        }
    };

    /** Saran lokasi dipilih -> buka Detail Lokasi titik itu dan terbang ke sana [FR-07]. */
    const pilihLokasi = (s: SaranLokasi) => {
        setHasilLokasi(null);
        muatTitik({ lat: s.lat, lng: s.lng }, true);
    };

    /** [FR-15] Ganti mode search bar (rekomendasi/lokasi/rumah); panel hasil mode sebelumnya ditutup. */
    const ubahModeCari = (m: ModeCari) => {
        if (m === modeCari) return;
        setModeCari(m);
        if (m === 'rumah') {
            if (panelKiri === 'rute' || panelKiri === 'lahan') tutupPanelKiri();
            bukaListing(kueri);
            return;
        }
        if (panelKiri === 'listing') tutupPanelKiri();
        if (panelKiri === 'top3' || panelKiri === 'lokasi') {
            setPanelKiri(null);
            setHasil(null);
            setHasilLokasi(null);
            setTop3Aktif(null);
        }
    };

    /** [FR-06][FR-07] Kartu/poligon Top 3 ke-i dipilih: sorot, terbang ke kawasannya, buka detail wilayahnya. */
    const pilihTop3 = (i: number) => {
        const r = hasil?.[i];
        if (!r) return;
        setTop3Aktif(i);
        setTerbangKe({ geometri: r.geometri, kunci: Date.now() });
        muatWilayah(r.wilayah_id);
    };

    // ===== [BAGIAN] Detail Lokasi & isochrone [FR-08][FR-09] =====
    // Detail lokasi berbasis Travel-Time Isochrone (T-056)
    /**
     * [FR-08][FR-09][ALUR] Buka Detail Lokasi untuk satu titik: [API] GET /api/inspect?lat&lng&persona[]&mode&minutes.
     * Server menghitung skor bintang per persona + poligon isochrone (jangkauan `minutesParam` menit dengan moda `modeParam`).
     * `terbang` = peta ikut terbang ke titik [FR-07]. Permintaan sebelumnya dibatalkan (AbortController) agar tidak balapan.
     */
    async function muatTitik(
        lokasi: TitikPeta,
        terbang = false,
        modeParam: IsochroneMode = isoMode,
        minutesParam: number = isoMinutes,
    ) {
        batalDetail.current?.abort();
        const ctrl = new AbortController();
        batalDetail.current = ctrl;

        setHasil(null);
        setHasilLokasi(null);
        setKueri('');
        setPesanCari(undefined);
        setTop3Aktif(null);

        setPanelKiri('detail');
        setPin(lokasi);
        setWilayahTerpilih(null);
        setMemuatDetail(true);
        setGalatDetail(null);
        if (terbang) setTerbangKe({ titik: lokasi, kunci: Date.now() });

        try {
            setDetail(await api.titik(lokasi.lat, lokasi.lng, persona, ctrl.signal, { mode: modeParam, minutes: minutesParam }));
        } catch (e) {
            // AbortError = sengaja dibatalkan oleh klik yang lebih baru, jadi bukan galat untuk pengguna.
            if ((e as Error).name !== 'AbortError') {
                setGalatDetail(t('Layer ini belum punya data untuk lokasi yang kamu pilih.', 'This layer has no data for the location you picked yet.'));
            }
        } finally {
            setMemuatDetail(false);
        }
    }

    // Ganti moda/menit jangkauan: titik yang sedang dibuka dihitung ulang.
    const titikTerbuka = panelKiri === 'detail' && pin && detail?.jenis_geometri !== 'area' && !wilayahTerpilih ? pin : null;
    const ubahIsoMode = (modeBaru: IsochroneMode) => {
        setIsoMode(modeBaru);
        if (titikTerbuka) muatTitik(titikTerbuka, false, modeBaru, isoMinutes);
    };

    const ubahIsoMinutes = (menitBaru: number) => {
        setIsoMinutes(menitBaru);
        if (titikTerbuka) muatTitik(titikTerbuka, false, isoMode, menitBaru);
    };

    /**
     * [FR-08][FR-09] Detail Lokasi satu kelurahan: [API] GET /api/inspect?wilayah_id=. Poligon wilayahnya disorot di peta.
     * `tampilkanPanel=false` dipakai saat hanya menghitung ulang skor (persona berubah) tanpa mereset panel.
     */
    async function muatWilayah(id: number | null, tampilkanPanel = true) {
        if (!id) return;
        batalDetail.current?.abort();
        const ctrl = new AbortController();
        batalDetail.current = ctrl;

        if (tampilkanPanel) {
            setHasil(null);
            setKueri('');
            setPesanCari(undefined);
            setTop3Aktif(null);
            setPanelKiri('detail');
        }
        setPin(null);
        setMemuatDetail(true);
        setGalatDetail(null);
        try {
            const d = await api.wilayah(id, persona, ctrl.signal);
            setDetail(d);
            if (d.jenis_geometri === 'wilayah') setWilayahTerpilih(d.geometri);
        } catch (e) {
            if ((e as Error).name !== 'AbortError') setGalatDetail(t('Data wilayah belum tersedia.', 'Area data is not available yet.'));
        } finally {
            setMemuatDetail(false);
        }
    }

    // ===== [BAGIAN] Area gambar & kamera =====
    /**
     * Nilai area yang digambar lewat GET /api/inspect?area=...
     * [API][FR-08] Server memvalidasi luas/bentuk; pesan galatnya diterjemahkan lewat teksServer() lalu jadi toast.
     */
    async function muatArea(sudut: TitikPeta[]) {
        batalDetail.current?.abort();
        const ctrl = new AbortController();
        batalDetail.current = ctrl;
        setMemuatArea(true);
        try {
            const d = await api.area(sudut, persona, ctrl.signal);
            areaTerakhir.current = sudut;
            setHasil(null);
            setKueri('');
            setPesanCari(undefined);
            setTop3Aktif(null);
            setPin(null);
            setGalatDetail(null);
            setDetail(d);
            if (d.jenis_geometri !== 'titik') setWilayahTerpilih(d.geometri);
            setSudutArea([]);
            setPanelKiri('detail');
        } catch (e) {
            if ((e as Error).name !== 'AbortError') kabar(teksServer((e as Error).message), 'danger');
        } finally {
            setMemuatArea(false);
        }
    }

    // [RUMUS] Luas poligon yang sedang digambar (m², dihitung di klien oleh Map/isiPeta.luasPoligonM2), minimal 3 titik.
    const luasGambar = useMemo(() => (sudutArea.length >= 3 ? luasPoligonM2(sudutArea) : 0), [sudutArea]);

    /** Tombol Selesai alat Area: cek cepat di klien (>= 3 titik, <= 25 km²) sebelum dikirim ke server. */
    const selesaiArea = () => {
        if (sudutArea.length < 3) {
            kabar(t('Area butuh minimal 3 titik sudut.', 'An area needs at least 3 corner points.'), 'warning');
            return;
        }
        if (luasGambar > LUAS_AREA_MAKS) {
            kabar(t('Area terlalu luas (maksimal 25 km²). Urungkan beberapa titik.', 'The area is too large (at most 25 km²). Undo some points.'), 'warning');
            return;
        }
        muatArea(sudutArea);
    };

    const gantiAlat = (a: Alat) => {
        setAlat(a);
        if (a !== 'area') setSudutArea([]);
    };

    /** Tombol 2D / Miring / 3D (MapLibre); pilihan diingat di sessionStorage. */
    const gantiKamera = (m: ModeKamera) => {
        setModeKamera(m);
        try {
            sessionStorage.setItem(KUNCI_KAMERA, m);
        } catch {
            /* tanpa sessionStorage: mode tidak diingat */
        }
    };

    // ===== [BAGIAN] Commute Simulator [FR-10][FR-11][FR-16] =====
    // Rute
    // Label cadangan titik rute bila nama tempat tidak didapat: koordinat 4 desimal (~11 m).
    const labelTitik = (t: TitikPeta) => `${t.lat.toFixed(4)}, ${t.lng.toFixed(4)}`;

    /**
     * [FR-10] Taruh pin A/B. Nama tempatnya diambil lewat [API] GET /api/inspect (nama + kecamatan);
     * [CADANGAN] bila permintaan gagal, label memakai koordinat (labelTitik). Bila titik di luar Jabodetabek
     * (wilayah diawali "Di luar"), hanya nama titik yang dipakai tanpa kecamatan.
     */
    const setelTitikRute = async (t: TitikPeta, kunci: 'a' | 'b') => {
        const info = await api.titik(t.lat, t.lng, persona).catch(() => null);
        const label = info ? `${info.nama}${info.wilayah && !info.wilayah.startsWith('Di luar') ? ', ' + info.wilayah.replace(/^Kec\. /, '') : ''}` : labelTitik(t);
        const titik = { ...t, label };
        if (kunci === 'a') setRuteA(titik);
        else setRuteB(titik);
        return titik;
    };

    // [FR-11][ALUR] Begitu A dan B terisi (atau opsi tol/BBM/ganjil-genap berubah): [API] GET /api/commute dua kali paralel.
    // Server mengembalikan `pribadi` (alternatif rute kendaraan) dan `publik` (rute transit umum).
    useEffect(() => {
        if (!ruteA || !ruteB) return;
        const ctrl = new AbortController();
        setMemuatRute(true);
        setRute(null);
        setRuteMotor(null);

        // Mobil dan motor di-fetch paralel (motor selalu tanpa tol: dilarang di jalan tol Indonesia)
        // agar kotak Mobil/Motor/Transit tampil bersamaan tanpa menunggu pengguna beralih moda.
        Promise.all([
            api.rute(ruteA, ruteB, ctrl.signal, lewatTol, hargaBbm, hindariGg, 'mobil'),
            api.rute(ruteA, ruteB, ctrl.signal, false, hargaBbm, hindariGg, 'motor'),
        ])
            .then(([rMobil, rMotor]) => {
                setRute(rMobil);
                setRuteMotor(rMotor);
                setAltIndex({ mobil: 0, motor: 0, transit: 0 });
                const publikTersedia = rMobil.publik ?? rMotor.publik;
                // [CADANGAN] Pertahankan moda pilihan pengguna bila hasilnya ada; kalau tidak, pindah ke moda yang tersedia
                // (mobil -> motor -> transit).
                setModa((m) => {
                    if (m === 'transit' && publikTersedia) return 'transit';
                    if (m === 'motor' && rMotor.pribadi) return 'motor';
                    if (rMobil.pribadi) return 'mobil';
                    if (rMotor.pribadi) return 'motor';
                    return 'transit';
                });
                if (!rMobil.pribadi && !rMotor.pribadi && !publikTersedia) kabar(t('Estimasi tidak tersedia untuk titik ini. Coba titik yang lebih dekat ke jalan.', 'No estimate for this point. Try a point closer to a road.'), 'warning');
            })
            .catch((e) => e.name !== 'AbortError' && kabar(t('Estimasi tidak tersedia. Coba lagi sebentar.', 'Estimate unavailable. Please try again shortly.'), 'danger'))
            .finally(() => setMemuatRute(false));

        // Titik/opsi berubah sebelum respons datang: batalkan permintaan lama.
        return () => ctrl.abort();
    }, [ruteA?.lat, ruteA?.lng, ruteB?.lat, ruteB?.lng, lewatTol, hargaBbm, hindariGg]);

    const resetRute = () => {
        setRuteA(null);
        setRuteB(null);
        setRute(null);
        setRuteMotor(null);
        setMenunggu('a');
    };

    /**
     * [FR-16] Ikon mobil di search bar: buka/tutup Commute Simulator. Menutup = semua pin dan hasil rute dibuang;
     * membuka = panel Uji Lahan ditutup dan klik peta berikutnya menaruh pin A (lalu B).
     */
    const toggleCommute = () => {
        if (panelKiri === 'rute') {
            setPanelKiri(null);
            setMenunggu(null);
            setRute(null);
            setRuteMotor(null);
            setRuteA(null);
            setRuteB(null);
        } else {
            if (panelKiri === 'lahan') resetLahan();
            setPanelKiri('rute');
            setPin(null);
            setWilayahTerpilih(null);
            setMenunggu(ruteA ? (ruteB ? null : 'b') : 'a');
            kabar(t('Klik peta untuk menaruh titik A (asal), lalu titik B (tujuan).', 'Click the map to place point A (origin), then point B (destination).'));
        }
    };

    // ===== [BAGIAN] Uji Lahan [FR-23] =====
    // Uji Lahan: hitung ulang setiap lahan, tipe, asumsi, atau persona berubah.
    /**
     * [FR-23][API] POST /api/lahan dengan antrean satu-slot: hanya SATU permintaan berjalan; permintaan yang datang
     * selama itu menimpa slot antrean (yang lama dibuang), lalu dikirim begitu yang berjalan selesai.
     * Hasilnya: saat pengguna menarik sudut lahan, server tidak dibanjiri, tetapi hasil akhir selalu sesuai bentuk terakhir.
     * Disimpan di ref supaya setTimeout/efek selalu memanggil versi terbaru fungsi ini.
     */
    const kirimLahan = useRef<(badan: LahanRequest) => void>(() => {});
    kirimLahan.current = (badan: LahanRequest) => {
        // Sedang ada permintaan berjalan: simpan yang terbaru saja di antrean.
        if (lahanJalan.current) {
            lahanAntre.current = badan;
            return;
        }
        const ctrl = new AbortController();
        lahanJalan.current = ctrl;
        setMemuatLahan(true);
        api.lahan(badan, ctrl.signal)
            .then((r) => {
                setHasilLahan(r);
                setGalatLahan(null);
            })
            .catch((e) => {
                if ((e as Error).name === 'AbortError') return;
                setHasilLahan(null);
                setGalatLahan((e as Error).message || t('Lahan belum bisa dihitung. Coba lagi sebentar.', 'The site could not be calculated. Please try again shortly.'));
            })
            .finally(() => {
                // Lepas slot "berjalan", lalu kirim isi antrean (bila ada). Bila dibatalkan, batalLahan sudah mengosongkan semuanya.
                if (lahanJalan.current === ctrl) lahanJalan.current = null;
                if (ctrl.signal.aborted) return;
                const berikut = lahanAntre.current;
                lahanAntre.current = null;
                if (berikut) kirimLahan.current(berikut);
                else setMemuatLahan(false);
            });
    };

    /** Batalkan permintaan Uji Lahan yang berjalan dan kosongkan antrean. */
    const batalLahan = () => {
        lahanJalan.current?.abort();
        lahanJalan.current = null;
        lahanAntre.current = null;
    };

    useEffect(() => {
        if (panelKiri !== 'lahan' || !geomLahan) {
            batalLahan();
            setMemuatLahan(false);
            return;
        }
        // Lahan yang digambar/ditarik langsung dikirim (antrean membatasi lajunya); slider dan ketikan diberi jeda 350 ms.
        // Badan permintaan: hanya field opsional yang terisi yang ikut (spread kondisional), sesuai kontrak POST /api/lahan.
        // isi_sisa hanya untuk tipe selain rumah/pribadi; inti (lift/tangga) hanya untuk kos/apartemen.
        const badan: LahanRequest = {
            geometri: geomLahan,
            tipe: tipeLahan,
            asumsi: asumsiLahan,
            persona,
            ...(polaLahan ? { pola: polaLahan } : {}),
            ...(zonaLahan ? { zona: keZonaApi(zonaLahan) } : {}),
            ...(zonaLahan && isiSisaLahan && tipeLahan !== 'rumah' && tipeLahan !== 'pribadi' ? { isi_sisa: 'rekomendasi' as const } : {}),
            ...(targetLahan ? { target: { jumlah: targetLahan, kunci_ukuran: kunciUkuranLahan } } : {}),
            ...(laranganBanjirLahan ? { larangan_banjir: laranganBanjirLahan } : {}),
            ...(aksesLahan.length ? { akses: aksesLahan } : {}),
            ...(intiLahan && (tipeLahan === 'kos' || tipeLahan === 'apartemen') ? { inti: intiLahan } : {}),
        };
        const jeda = setTimeout(() => kirimLahan.current(badan), lahanDariPeta.current ? 0 : 350);
        lahanDariPeta.current = false;
        return () => clearTimeout(jeda);
    }, [panelKiri, geomLahan, tipeLahan, asumsiLahan, persona, polaLahan, zonaLahan, aksesLahan, isiSisaLahan, targetLahan, kunciUkuranLahan, laranganBanjirLahan, intiLahan]);

    // Halaman ditinggalkan: batalkan permintaan Uji Lahan yang tersisa.
    useEffect(() => batalLahan, []);

    /** Keluar dari tampilan 3D hasil Uji Lahan di peta dan pulihkan mode kamera sebelumnya. */
    const keluar3DPeta = () => {
        setLahan3DPeta(false);
        if (kameraSebelum3D.current) {
            setModeKamera(kameraSebelum3D.current);
            kameraSebelum3D.current = null;
        }
    };
    /** [FR-23] Lihat hasil Uji Lahan sebagai bangunan 3D (fill-extrusion MapLibre); kamera dimiringkan. */
    const masuk3DPeta = () => {
        if (!hasilLahan || !geomLahan) return;
        kameraSebelum3D.current = modeKamera;
        setModeKamera('miring');
        setLahan3DPeta(true);
    };

    /**
     * Panel Uji Lahan ditutup: alat gambar dan hasil dilepas, tetapi desain (lahan, semua tab, skema) tetap diingat di memori dan
     * sessionStorage sampai tab browser ditutup; membuka panel lagi memulihkannya. Menghapus desain hanya lewat tombol Ulang.
     */
    const resetLahan = () => {
        batalLahan();
        keluar3DPeta();
        setAlatLahan(null);
        setHasilLahan(null);
        setGalatLahan(null);
        setPulihLahan(null);
        setZonaDipilih(null);
        setLahanTerkunci(false);
        setIsiSembunyi([]);
        setTampil3D(false);
    };

    /** [FR-23] Mulai gambar lahan baru dengan mode Kotak atau Poligon. */
    const mulaiLahan = (mode: ModeGambar) => {
        batalLahan();
        keluar3DPeta();
        // Gambar dari awal: simpanan tab lain dan sesi ikut dilupakan (skema tetap).
        simpananTipe.current = {};
        try {
            sessionStorage.removeItem(KUNCI_SESI);
        } catch {
            /* tanpa sessionStorage: cukup di memori */
        }
        modeTerakhir.current = mode;
        // Gambar ulang: lahan, zona, dan akses dikosongkan; tipe, asumsi, dan pola dipertahankan.
        proyekLahan.mulaiBaru({ ...proyekLahan.snap, geom: null, zona: null, akses: [], inti: null });
        setPulihLahan(null);
        setZonaDipilih(null);
        setLahanTerkunci(false);
        setIsiSembunyi([]);
        setHasilLahan(null);
        setGalatLahan(null);
        setAlatLahan({ mode, kunci: Date.now() });
    };

    /**
     * Penempatan pintar: zona baru ditaruh di ruang kosong terbesar, seluas kebutuhan (kekurangan KDH untuk taman, kekurangan slot untuk
     * parkir), tidak menabrak layer terkunci. Bila ruang kosong habis, zona baru menimpa layer yang tidak terkunci.
     */
    const tambahkanZona = (jenis: JenisZona) => {
        if (!geomLahan) return;
        if (lahan3DPeta) {
            kabar(t('Kembali ke 2D dulu untuk menambah zona.', 'Go back to 2D first to add a zone.'), 'warning');
            return;
        }
        // [RUMUS] Luas lahan dari server bila ada; kalau belum, dihitung di klien dari cincin luar poligon (GeoJSON [lng, lat]).
        const luasLahan = hasilLahan?.luas_m2 ?? luasM2(geomLahan.coordinates[0].map(([lng, lat]) => ({ lat, lng })));
        const parkir = hasilLahan?.kapasitas?.parkir;
        // [RUMUS] Luas zona yang dibutuhkan (lib/penempatan.ts): kekurangan KDH untuk taman, slot parkir yang belum muat, dsb.
        const kebutuhan = kebutuhanLuas(jenis, {
            luasLahanM2: luasLahan,
            kdhTerpakai: hasilLahan?.ringkasan?.kdh_terpakai,
            kdhBatas: hasilLahan?.ringkasan?.kdh_batas,
            slotKurang: parkir ? Math.max(0, parkir.butuh - parkir.muat) : 0,
            jenisParkir: parkir?.jenis ?? null,
            kolamM2: asumsiLahan.kolam ?? hasilLahan?.kapasitas?.pribadi?.kolam_m2,
        });
        const hasil = tempatkanZona(geomLahan, daftarZona.map((z) => ({ geometri: z.geometri, kunci: z.kunci })), kebutuhan);
        if (!hasil) {
            kabar(t('Tidak ada ruang untuk zona baru: seluruh lahan tertutup layer terkunci.', 'No room for a new zone: the whole site is covered by locked layers.'), 'warning');
            return;
        }
        if (!hasil.bebas) kabar(t('Ruang kosong habis, jadi zona baru menimpa layer yang tidak terkunci.', 'No free space left, so the new zone overlaps unlocked layers.'));
        setTambahZona({ jenis, kunci: Date.now(), geometri: hasil.geometri });
    };

    /** Unduh desain: model 3D (.glb), data proyek (dibuka lagi lewat Impor), GeoJSON, atau gambar CAD (.dxf). Persona sesi tidak ikut tersimpan. */
    const unduhLahan = async (jenis: JenisUnduhan) => {
        if (!geomLahan || mengunduh) return;
        const waktu = new Date();
        const nama = namaBerkas(tipeLahan, waktu);
        setMengunduh(true);
        try {
            if (jenis === 'proyek') {
                const berkas = bungkusProyek(proyekLahan.snap, hasilLahan, waktu);
                if (!berkas) return;
                simpanBerkas(new Blob([JSON.stringify(berkas, null, 2)], { type: 'application/json' }), nama + EKSTENSI);
                kabar(t('Data proyek tersimpan. Buka lagi lewat Impor.', 'Project data saved. Reopen it with Import.'), 'success');
            } else if (jenis === 'geojson') {
                const fc = bangunGeoJSON(proyekLahan.snap, hasilLahan, waktu);
                if (!fc) return;
                simpanBerkas(new Blob([JSON.stringify(fc)], { type: 'application/geo+json' }), nama + '.geojson');
                kabar(t('GeoJSON tersimpan.', 'GeoJSON saved.'), 'success');
            } else if (jenis === 'dxf') {
                // Denah 2D per layer (UTM 48S, meter) untuk AutoCAD; .dwg dibuat dengan menyimpan ulang dari AutoCAD.
                const dxf = bangunDxf(geomLahan, hasilLahan, waktu);
                if (!dxf) return;
                simpanBerkas(new Blob([dxf], { type: 'application/dxf' }), nama + '.dxf');
                kabar(t('Gambar CAD tersimpan (.dxf).', 'CAD drawing saved (.dxf).'), 'success');
            } else {
                if (!hasilLahan) return;
                // three.js dan GLTFExporter baru diunduh saat dipakai.
                const { eksporGLB } = await import('@/Map/EksporLahan');
                simpanBerkas(new Blob([await eksporGLB(hasilLahan, geomLahan, gaya3D)], { type: 'model/gltf-binary' }), nama + '.glb');
                kabar(t('Model 3D tersimpan (.glb).', '3D model saved (.glb).'), 'success');
            }
        } catch (e) {
            console.warn('[NalarRuang] Gagal membuat berkas Uji Lahan:', e);
            kabar(t('Berkas tidak bisa dibuat. Coba lagi.', 'The file could not be created. Please try again.'), 'warning');
        } finally {
            setMengunduh(false);
        }
    };

    /**
     * Pulihkan satu desain utuh (dari berkas atau skema): lokasi dan bentuk lahan sama persis, hasil dihitung ulang server.
     * Dipakai oleh bukaSkema, imporLahan, dan toggleLahan (memulihkan desain terakhir).
     */
    const terapkanDesain = (desain: DesainImpor, mode: ModeGambar = 'poligon') => {
        batalLahan();
        keluar3DPeta();
        // Proyek baru (riwayat undo dimulai ulang). Alat gambar dimulai dengan bentuk ini (lahanAwal), bukan kotak baru.
        proyekLahan.mulaiBaru(desain);
        setPulihLahan(null);
        setZonaDipilih(null);
        setLahanTerkunci(false);
        setIsiSembunyi([]);
        setHasilLahan(null);
        setGalatLahan(null);
        lahanDariPeta.current = true;
        modeTerakhir.current = mode;
        setAlatLahan({ mode, kunci: Date.now() });
        setTerbangKe({ geometri: desain.geom, kunci: Date.now(), paskan: true });
    };

    /** [FR-23] Simpan desain saat ini sebagai "Skema N" (hanya di sesi) untuk dibandingkan. */
    const simpanSkema = () => {
        const baru = buatSkema(proyekLahan.snap, hasilLahan, namaBerikut(skema, t('Skema', 'Scheme')), buatUid(), Date.now());
        if (!baru) return;
        setSkema((s) => [...s, baru]);
        kabar(t(`${baru.nama} tersimpan. Ubah pengaturan lalu simpan lagi untuk membandingkan.`, `${baru.nama} saved. Change the settings and save again to compare.`), 'success');
    };
    const bukaSkema = (id: string) => {
        const s = skema.find((x) => x.id === id);
        if (!s?.snap.geom) return;
        terapkanDesain({ ...s.snap, geom: s.snap.geom });
        kabar(t(`${s.nama} dibuka.`, `${s.nama} opened.`), 'info');
    };

    /** Laporan hasil yang sedang tampil: CSV diunduh, PDF lewat dialog cetak (iframe tersembunyi tanpa skrip). */
    const buatLaporan = (jenis: JenisLaporan) => {
        if (!hasilLahan || !geomLahan) return;
        const bahan = { snap: proyekLahan.snap, hasil: hasilLahan, skema, waktu: new Date(), t, locale: bahasa === 'en' ? 'en-US' : 'id-ID' };
        if (jenis === 'csv') {
            simpanBerkas(new Blob([bangunCsv(bahan)], { type: 'text/csv;charset=utf-8' }), namaBerkas(tipeLahan, bahan.waktu) + '.csv');
            kabar(t('Laporan CSV tersimpan.', 'CSV report saved.'), 'success');
            return;
        }
        // PDF: HTML laporan dimuat ke iframe tak terlihat (ukuran A4), lalu dialog cetak peramban dibuka;
        // pengguna memilih "Simpan sebagai PDF". iframe dibuang setelah 60 detik.
        const bingkai = document.createElement('iframe');
        bingkai.setAttribute('aria-hidden', 'true');
        bingkai.title = judulLaporan(bahan);
        bingkai.style.cssText = 'position:fixed;left:-9999px;top:0;width:210mm;height:297mm;border:0;';
        bingkai.srcdoc = bangunHtml(bahan);
        bingkai.onload = () => {
            try {
                bingkai.contentWindow?.focus();
                bingkai.contentWindow?.print();
            } catch {
                kabar(t('Dialog cetak tidak bisa dibuka. Pakai Laporan CSV, atau cetak dari peramban lain.', 'The print dialog could not open. Use the CSV report, or print from another browser.'), 'warning');
            }
            window.setTimeout(() => bingkai.remove(), 60_000);
        };
        document.body.appendChild(bingkai);
    };

    /** Buka berkas desain: lokasi dan bentuk lahan dipulihkan sama persis, hasil dihitung ulang server. Menggantikan desain yang sedang dibuka. */
    const imporLahan = async (berkas: File) => {
        // Batas 2 MB: berkas desain normal jauh lebih kecil; lebih besar kemungkinan bukan berkas Uji Lahan.
        if (berkas.size > 2_000_000) {
            kabar(t('Berkas terlalu besar untuk berkas Uji Lahan.', 'That file is too large to be a Site Test file.'), 'warning');
            return;
        }
        let teks: string;
        try {
            teks = await berkas.text();
        } catch {
            kabar(t('Berkas tidak bisa dibaca.', 'The file could not be read.'), 'warning');
            return;
        }
        const r = bacaBerkas(teks);
        if (!r.ok) {
            kabar(teksServer(r.galat), 'warning');
            return;
        }
        terapkanDesain(r.desain);
        kabar(
            r.peringatan.length
                ? t(`Berkas dibuka dengan ${r.peringatan.length} penyesuaian: ${r.peringatan.slice(0, 2).join('; ')}.`, `File opened with ${r.peringatan.length} adjustment(s): ${r.peringatan.slice(0, 2).join('; ')}.`)
                : r.sumber === 'geojson'
                  ? t('Bentuk lahan dari GeoJSON dibuka. Asumsi memakai nilai bawaan.', 'Site shape opened from GeoJSON. Assumptions use defaults.')
                  : t('Desain lahan dibuka di lokasi yang sama.', 'Site design opened at the same location.'),
            r.peringatan.length ? 'warning' : 'success',
        );
    };

    // Undo/redo desain lahan. Zona dan akses digambar dari props, jadi cukup bentuk lahan yang diminta digambar ulang
    // (alat gambar menyimpan bentuknya sendiri); hasil server dihitung ulang tanpa jeda.
    const terapkanSnapLahan = (s: ReturnType<typeof proyekLahan.undo>) => {
        if (!s) return;
        lahanDariPeta.current = true;
        if (s.geom) setPulihLahan({ geom: s.geom, kunci: Date.now() });
    };
    const urungLahan = () => terapkanSnapLahan(proyekLahan.undo());
    const ulangLahan = () => terapkanSnapLahan(proyekLahan.redo());
    const urungLahanRef = useRef(urungLahan);
    const ulangLahanRef = useRef(ulangLahan);
    urungLahanRef.current = urungLahan;
    ulangLahanRef.current = ulangLahan;

    // Ctrl+Z / Ctrl+Y (atau Ctrl+Shift+Z) dan Esc selama panel Uji Lahan terbuka; tidak mengganggu pengetikan di kolom isian.
    useEffect(() => {
        if (panelKiri !== 'lahan') return;
        const tekan = (e: KeyboardEvent) => {
            // Esc melepas zona yang dipilih (titik sudutnya ikut hilang).
            if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                setZonaDipilih(null);
                return;
            }
            if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
            const el = e.target as HTMLElement | null;
            const mengetik =
                !!el && (el.tagName === 'TEXTAREA' || el.isContentEditable || (el.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes((el as HTMLInputElement).type)));
            if (mengetik) return;
            const k = e.key.toLowerCase();
            if (k === 'z' && !e.shiftKey) {
                e.preventDefault();
                urungLahanRef.current();
            } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
                e.preventDefault();
                ulangLahanRef.current();
            }
        };
        window.addEventListener('keydown', tekan);
        return () => window.removeEventListener('keydown', tekan);
    }, [panelKiri]);

    /**
     * [FR-23] Buka/tutup panel Uji Lahan. Saat dibuka, urutan pemulihan: desain di memori -> desain di sessionStorage
     * -> gambar kotak baru. Commute Simulator dan Detail Lokasi ditutup karena klik peta dipakai alat gambar.
     */
    const toggleLahan = () => {
        if (panelKiri === 'lahan') {
            setPanelKiri(null);
            resetLahan();
            return;
        }
        if (panelKiri === 'rute') {
            setRute(null);
            setRuteMotor(null);
            setRuteA(null);
            setRuteB(null);
            setMenunggu(null);
        }
        setPanelKiri('lahan');
        setPin(null);
        setDetail(null);
        setHasil(null);
        setTop3Aktif(null);
        setWilayahTerpilih(null);
        // Desain yang masih diingat (panel pernah ditutup, atau halaman di-refresh) dibuka lagi persis seperti ditinggal.
        const diMemori = proyekLahan.snap.geom;
        let sesi: ReturnType<typeof bacaSesi> = null;
        if (!diMemori) {
            try {
                sesi = bacaSesi(sessionStorage.getItem(KUNCI_SESI));
            } catch {
                sesi = null;
            }
        }
        if (diMemori) {
            terapkanDesain({ ...proyekLahan.snap, geom: diMemori }, modeTerakhir.current);
            kabar(t('Desain lahan terakhir dibuka lagi. Tekan Ulang untuk mulai dari awal.', 'Your last site design is back. Press Reset to start over.'));
        } else if (sesi) {
            simpananTipe.current = sesi.simpanan;
            setSkema(sesi.skema);
            terapkanDesain({ ...sesi.snap, geom: sesi.snap.geom! }, sesi.mode);
            kabar(t('Desain lahan terakhir dibuka lagi. Tekan Ulang untuk mulai dari awal.', 'Your last site design is back. Press Reset to start over.'));
        } else {
            mulaiLahan('kotak');
            kabar(t('Tarik sudut kotak untuk mengatur luas lahan, atau pilih Poligon untuk menggambar bentuk bebas.', 'Drag the box corners to set the site size, or choose Polygon to draw a free shape.'));
        }
    };

    // ===== [BAGIAN] Klik peta & panel =====
    // Klik peta
    /**
     * [ALUR] Satu pintu untuk semua klik peta (dipanggil PetaPilihan lewat onKlikPeta). Prioritas:
     * Uji Lahan (diabaikan) -> pasang listing [FR-24] -> pin rute A/B [FR-10] -> alat Jelajah (diabaikan)
     * -> alat Area (tambah titik sudut) -> alat Titik: buka Detail Lokasi + isochrone [FR-08].
     */
    const klikPeta = (titik: TitikPeta) => {
        // Saat Uji Lahan aktif, klik peta dipakai alat gambar (Map/GambarLahan.ts).
        if (panelKiri === 'lahan') return;
        // Pasang listing: klik peta memilih (atau memindah) lokasi rumah.
        if (panelKiri === 'listing' && listingTambah) {
            setListingBaru(titik);
            return;
        }
        if (panelKiri === 'rute') {
            if (menunggu === 'a' || (!ruteA && menunggu !== 'b')) {
                setelTitikRute(titik, 'a');
                setMenunggu('b');
            } else if (menunggu === 'b' || !ruteB) {
                setelTitikRute(titik, 'b');
                setMenunggu(null);
            }
            return;
        }
        if (alat === 'jelajah') return;
        if (alat === 'area') {
            if (memuatArea) return;
            if (sudutArea.length === 0 && detail?.jenis_geometri === 'area') setWilayahTerpilih(null);
            if (sudutArea.length >= SUDUT_MAKS) {
                kabar(t(`Maksimal ${SUDUT_MAKS} titik sudut. Tekan Selesai.`, `At most ${SUDUT_MAKS} corner points. Press Done.`), 'warning');
                return;
            }
            setSudutArea((s) => [...s, titik]);
            return;
        }
        setTop3Aktif(null);
        muatTitik(titik);
    };

    /** Tutup panel kiri apa pun dan bersihkan sisa tampilannya di peta (pin, sorotan wilayah, rute, listing). */
    const tutupPanelKiri = () => {
        areaTerakhir.current = null;
        setListingTambah(false);
        setListingBaru(null);
        setListingAktif(null);
        if (panelKiri === 'lahan') resetLahan();
        setPanelKiri(null);
        setPin(null);
        setWilayahTerpilih(null);
        setDetail(null);
        setTop3Aktif(null);
        if (panelKiri === 'rute') {
            setRute(null);
            setRuteMotor(null);
            setRuteA(null);
            setRuteB(null);
            setMenunggu(null);
        }
    };

    // Dipakai tur panduan: tutup panel/mode yang dibuka langkah sebelumnya agar target langkah berikutnya tidak tertutup.
    const bersihkanUntukPanduan = () => {
        if (panelKiri === 'lahan') resetLahan();
        areaTerakhir.current = null;
        setAlat('titik');
        setSudutArea([]);
        setDrawer(null);
        setPanelKanan(null);
        setPanelKiri(null);
        setPin(null);
        setWilayahTerpilih(null);
        setDetail(null);
        setHasil(null);
        setHasilLokasi(null);
        setTop3Aktif(null);
        setKueri('');
        setRute(null);
        setRuteMotor(null);
        setRuteA(null);
        setRuteB(null);
        setMenunggu(null);
    };

    // Simpanan sesi: desain (tanpa persona) ditulis ke sessionStorage, jadi bertahan saat panel ditutup dan halaman di-refresh,
    // lalu hilang saat tab browser ditutup.
    useEffect(() => {
        if (!proyekLahan.snap.geom) return;
        const jeda = setTimeout(() => {
            try {
                const teks = tulisSesi({ snap: proyekLahan.snap, simpanan: simpananTipe.current, mode: modeTerakhir.current, skema });
                if (teks) sessionStorage.setItem(KUNCI_SESI, teks);
            } catch {
                /* penyimpanan penuh atau tidak tersedia: desain tetap ada di memori */
            }
        }, 300);
        return () => clearTimeout(jeda);
    }, [proyekLahan.snap, skema]);

    // Tampilan 3D di peta hanya berlaku selama panel Uji Lahan terbuka.
    useEffect(() => {
        if (panelKiri !== 'lahan' && lahan3DPeta) keluar3DPeta();
    }, [panelKiri]);
    // [FR-23] GeoJSON bangunan 3D (tinggi per fitur) untuk fill-extrusion MapLibre; null bila 3D di peta tidak aktif.
    const ekstrusiLahan = useMemo(
        () => (panelKiri === 'lahan' && lahan3DPeta && hasilLahan && geomLahan ? bangunEkstrusi(hasilLahan, geomLahan, gaya3D) : null),
        [panelKiri, lahan3DPeta, hasilLahan, geomLahan, gaya3D],
    );

    // Layar penuh: seluruh halaman peta (panel dan bilah ikut), bukan hanya kanvas. Tidak ada di peramban tanpa Fullscreen API (mis. iPhone).
    useEffect(() => {
        const ubah = () => setLayarPenuh(!!document.fullscreenElement);
        document.addEventListener('fullscreenchange', ubah);
        return () => document.removeEventListener('fullscreenchange', ubah);
    }, []);
    const bisaLayarPenuh = typeof document !== 'undefined' && !!document.documentElement.requestFullscreen;
    const toggleLayarPenuh = () => {
        const aksi = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
        aksi.catch(() => kabar(t('Layar penuh tidak bisa dibuka di peramban ini.', 'Full screen is not available in this browser.'), 'warning'));
    };

    // ===== [BAGIAN] Render =====
    // Nilai turunan untuk render.
    const labelPersona = persona.map((p) => PERSONA[p].label).join(' & ') || 'Commuter';
    // [FR-04] Slider tahun hanya muncul saat layer Mesin Waktu menyala.
    const mesinWaktuAktif = !!layerAktif.mesin_waktu;
    // [FR-04] Jumlah proyek yang tampil di tahun terpilih (tanpa tahun = selalu tampil); 0 -> slider memberi tanda "kosong".
    const proyekDiTahun = (layerData.mesin_waktu?.features ?? []).filter((f) => !f.properties?.tahun || f.properties.tahun <= tahun).length;
    const modeRute = panelKiri === 'rute';
    const gambarArea = !modeRute && alat === 'area';
    const pinTampil = panelKiri === 'detail' ? pin : null;

    // Susunan layar: (1) pratinjau 3D Uji Lahan, (2) peta PetaPilihan [FR-01] yang memilih MapLibre atau
    // [CADANGAN] Leaflet, (3) kolom kiri: tombol Beranda + SearchBar + satu panel kiri, (4) tombol Layer/Persona + merek,
    // (5) panel kanan Layer [FR-03][FR-20] / Profil Persona [FR-19], (6) slider tahun [FR-04], (7) bilah alat,
    // (8) toast, (9) drawer menu [FR-18], (10) dialog persona [FR-13], (11) tips & tur panduan [MODE-PEMULA].
    return (
        <>
            <Head title={t('Peta', 'Map')} />
            <main className="nr-app" data-mode={modeRute ? 'rute' : undefined} data-alat={modeRute || panelKiri === 'lahan' ? undefined : alat}>
                {/* (1) [FR-23] Pratinjau 3D Uji Lahan (three.js, dimuat malas lewat lazy + Suspense). */}
                {panelKiri === 'lahan' && tampil3D && hasilLahan && (
                    // three.js baru diunduh saat pratinjau 3D dibuka, jadi halaman peta tidak bertambah berat.
                    <Suspense fallback={<div className="nr-3d nr-3d--muat">{t('Menyiapkan tampilan 3D…', 'Preparing 3D view…')}</div>}>
                        <Pratinjau3D data={hasilLahan} lahan={geomLahan} gaya={gaya3D} onGaya={bisaGaya3D ? setGaya3D : null} onTutup={() => setTampil3D(false)} />
                    </Suspense>
                )}
                {/* (2) [FR-01] Peta utama. PetaPilihan memilih MapLibre (WebGL) atau [CADANGAN] Leaflet; semua data peta lewat props di bawah. */}
                <PetaPilihan
                    // Menggambar dan mengedit Uji Lahan (FR-23) hanya ada di Leaflet: selama panelnya terbuka peta memakai Leaflet,
                    // kecuali saat hasilnya dilihat 3D di peta (MapLibre).
                    paksaLeaflet={panelKiri === 'lahan' && !(lahan3DPeta && bisa3DPeta)}
                    onMapLibreGagal={() => {
                        if (lahan3DPeta) {
                            keluar3DPeta();
                            kabar(t('Peta 3D tidak bisa dimuat. Kembali ke tampilan 2D.', 'The 3D map could not be loaded. Back to the 2D view.'), 'warning');
                        }
                    }}
                    lahanAwal={panelKiri === 'lahan' ? geomLahan : null}
                    ekstrusiLahan={ekstrusiLahan}
                    className="nr-app__peta"
                    layer={layerTampil}
                    aktif={layerAktif}
                    tahun={tahun}
                    top3={panelKiri === 'top3' && !gambarArea ? hasil : null}
                    top3Aktif={top3Aktif}
                    wilayahTerpilih={wilayahTerpilih}
                    pin={pinTampil}
                    isochrone={pinTampil && detail?.jenis_geometri === 'titik' ? (detail.isochrone ?? null) : null}
                    sudutArea={gambarArea ? sudutArea : undefined}
                    modeKamera={modeKamera}
                    perintahZoom={perintahZoom}
                    onMesin={setMesin}
                    rute={
                        panelKiri === 'rute'
                            ? {
                                  pribadi: (moda === 'motor' ? ruteMotor : rute)?.pribadi?.[altIndex[moda === 'motor' ? 'motor' : 'mobil']] ?? null,
                                  publik: (rute ?? ruteMotor)?.publik?.[altIndex.transit] ?? null,
                              }
                            : null
                    }
                    ruteA={panelKiri === 'rute' ? ruteA : null}
                    ruteB={panelKiri === 'rute' ? ruteB : null}
                    moda={moda}
                    // Popup fitur dan klik wilayah Top 3 hanya di alat Jelajah; alat Titik/Area dan mode rute memakai klik untuk menaruh titik.
                    modeRute={modeRute || alat !== 'jelajah' || panelKiri === 'lahan' || (panelKiri === 'listing' && listingTambah)}
                    listing={panelKiri === 'listing' && listingFc ? { fitur: listingFc, aktif: listingAktif, baru: listingTambah ? listingBaru : null } : null}
                    onPilihListing={(id) => {
                        if (listingTambah) return;
                        setListingAktif(id);
                    }}
                    bahasa={bahasa}
                    terbangKe={terbangKe}
                    onKlikPeta={klikPeta}
                    onLihatDetail={(t) => muatTitik(t, true)}
                    onPilihTop3={pilihTop3}
                    onBatasPeta={() => kabar(t('Anda sudah mencapai batas maksimum peta.', 'You have reached the edge of the map.'), 'warning')}
                    alatLahan={panelKiri === 'lahan' ? alatLahan : null}
                    selesaiLahan={selesaiLahan}
                    pulihLahan={pulihLahan}
                    onLahanBatas={() => kabar(t('Batas maksimum Uji Lahan 20 hektare tercapai. Lahan tidak bisa diperbesar lagi.', 'The 20-hectare Site Test limit is reached. The site cannot grow any further.'), 'warning')}
                    kapasitasLahan={panelKiri === 'lahan' && geomLahan ? (hasilLahan?.geometri_kapasitas ?? null) : null}
                    onLahanPutar={(g, derajat, pusat) => {
                        // Satu langkah undo: lahan, zona yang ditarik sendiri (beserta arah parkirnya), dan gerbang/pintu berputar bersama.
                        lahanDariPeta.current = true;
                        proyekLahan.ubah((lama) => ({ geom: g, ...putarDesain(lama.zona, lama.akses, pusat, derajat, lama.inti) }), 'putar');
                        kabar(t(`Lahan diputar ${Math.round(derajat)}°.`, `Site rotated ${Math.round(derajat)}°.`));
                    }}
                    onLahanMode={(mode) => {
                        modeTerakhir.current = mode;
                        setAlatLahan((a) => (a ? { ...a, mode } : a));
                    }}
                    onLahanBerubah={(g) => {
                        lahanDariPeta.current = true;
                        setGeomLahan(g);
                    }}
                    zonaLahan={panelKiri === 'lahan' && geomLahan ? (hasilLahan?.zona ?? null) : null}
                    zonaManual={zonaLahan}
                    zonaDipilih={zonaDipilih}
                    onPilihZona={setZonaDipilih}
                    kunciLahan={lahanTerkunci}
                    isiSembunyi={isiSembunyi}
                    zonaSembunyi={zonaSembunyi}
                    onZonaBerubah={(z) => {
                        lahanDariPeta.current = true;
                        setZonaLahan(rapikan(z));
                    }}
                    tambahZona={tambahZona}
                    akses={aksesLahan}
                    aksesServer={panelKiri === 'lahan' && geomLahan ? (hasilLahan?.akses ?? null) : null}
                    onAksesBerubah={(a) => {
                        lahanDariPeta.current = true;
                        setAksesLahan(a);
                    }}
                    tambahAkses={tambahAkses}
                    onIntiDigeser={(id, titik) => {
                        // Geseran pertama membekukan posisi semua lift/tangga; yang lain tetap di tempat. Satu langkah undo.
                        const baru = geserInti(intiLahan, hasilLahan?.geometri_kapasitas?.features ?? [], id, titik);
                        if (!baru) return;
                        lahanDariPeta.current = true;
                        proyekLahan.ubah({ inti: baru }, 'inti');
                    }}
                    lebarGerbang={tipeLahan === 'rumah' ? (asumsiLahan.lebar_jalan ?? 8) : tipeLahan === 'kos' || tipeLahan === 'pribadi' ? 3 : 6}
                />

                {/* (3) Kolom kiri: tombol Beranda + SearchBar [FR-05][FR-15][FR-16], lalu SATU panel kiri sesuai state panelKiri. */}
                <div className="nr-app__kiri">
                    <div className="nr-app__atas">
                        <Link
                            href="/"
                            style={{
                                width: '48px',
                                height: '48px',
                                display: 'grid',
                                placeItems: 'center',
                                background: 'var(--white)',
                                borderRadius: 'var(--radius-md)',
                                boxShadow: 'var(--shadow-lg)',
                                border: '1px solid var(--line)',
                                color: 'var(--navy-900)',
                                flexShrink: 0,
                            }}
                            title={t('Beranda', 'Home')}
                            aria-label={t('Ke Beranda', 'Go to Home')}
                        >
                            <Ikon name="house" size={20} strokeWidth={2.2} />
                        </Link>

                        <SearchBar
                            mode={modeCari}
                            onMode={ubahModeCari}
                            nilai={kueri}
                            onUbah={setKueri}
                            onCari={(q) => (modeCari === 'lokasi' ? jalankanLokasi(q) : modeCari === 'rumah' ? bukaListing(q) : jalankanCari({ q, persona }))}
                            memuat={mencari}
                            commute={panelKiri === 'rute'}
                            onToggleCommute={toggleCommute}
                            filterTerbuka={panelKiri === 'filter'}
                            onToggleFilter={() => {
                                // Filter kota & persona hanya untuk rekomendasi: dari mode lokasi, otomatis pindah ke rekomendasi.
                                setModeCari('rekomendasi');
                                setHasilLokasi(null);
                                setPanelKiri(panelKiri === 'filter' ? null : 'filter');
                            }}
                            lahan={panelKiri === 'lahan'}
                            onToggleLahan={toggleLahan}
                        />

                    </div>

                    {/* [FR-06][FR-07] Top 3 rekomendasi + persen kecocokan; klik kartu -> pilihTop3 (fly-to + Detail Lokasi). */}
                    {panelKiri === 'top3' && <PanelTop3 personaLabel={labelPersona} hasil={hasil} memuat={mencari} pesan={pesanCari} aktif={top3Aktif} onPilih={pilihTop3} />}
                    {panelKiri === 'lokasi' && <PanelLokasi hasil={hasilLokasi} memuat={mencari} pesan={pesanCari} onPilih={pilihLokasi} />}
                    {/* [FR-15] Filter checkbox kota & persona untuk pencarian rekomendasi. */}
                    {panelKiri === 'filter' && (
                        <PanelFilter
                            personaSesi={persona}
                            onCari={(kota, p) => {
                                setKueri('');
                                jalankanCari({ kota, persona: p });
                            }}
                        />
                    )}
                    {/* [FR-24] Listing rumah: daftar, pasang (POST /api/perumahan), hapus (DELETE pakai token_kelola).
                        token_kelola disimpan di localStorage perangkat penjual (pengganti akun), bukan data persona. */}
                    {panelKiri === 'listing' && (
                        <PanelListing
                            fc={listingFc}
                            memuat={memuatListing}
                            galat={galatListing}
                            kueri={kueriListing}
                            aktif={listingAktif}
                            onPilih={(p, titik) => {
                                setListingAktif(p.id);
                                setTerbangKe({ titik, kunci: Date.now() });
                            }}
                            tambah={listingTambah}
                            titikBaru={listingBaru}
                            onTambah={(on) => {
                                setListingTambah(on);
                                setListingBaru(null);
                                setListingAktif(null);
                                if (!on) muatListing();
                            }}
                            onUnggah={(badan) =>
                                api.perumahan.unggah(badan).then((r) => {
                                    try {
                                        localStorage.setItem(kunciToken(r.id), r.token_kelola);
                                    } catch {
                                        /* mode privat: token tetap ditampilkan untuk dicatat */
                                    }
                                    kabar(t('Listing berhasil dipasang.', 'Listing published.'), 'success');
                                    return r;
                                })
                            }
                            onHapus={(id, token) =>
                                api.perumahan
                                    .hapus(id, token)
                                    .then(() => {
                                        try {
                                            localStorage.removeItem(kunciToken(id));
                                        } catch {
                                            /* abaikan */
                                        }
                                        setListingAktif(null);
                                        kabar(t('Listing dihapus.', 'Listing removed.'), 'success');
                                        muatListing();
                                    })
                                    .catch((e: Error) => kabar(e.message, 'danger'))
                            }
                            onTutup={() => {
                                tutupPanelKiri();
                                setModeCari('rekomendasi');
                            }}
                        />
                    )}
                    {/* [FR-08][FR-09][FR-17] Detail Lokasi: skor bintang per persona + ringkasan, dari GET /api/inspect. */}
                    {panelKiri === 'detail' && <DetailLokasi data={memuatDetail ? null : detail} memuat={memuatDetail} galat={galatDetail} sesi={persona} onTutup={tutupPanelKiri} />}
                    {/* [FR-23] Panel Uji Lahan: tipe, pola, zona, akses, target, skema, unduh/impor, laporan. */}
                    {panelKiri === 'lahan' && alatLahan && (
                        <PanelLahan
                            mode={alatLahan.mode}
                            onMode={mulaiLahan}
                            adaLahan={!!geomLahan}
                            data={hasilLahan}
                            memuat={memuatLahan}
                            galat={galatLahan}
                            tipe={tipeLahan}
                            onTipe={(x) => {
                                // Tiap tab mengingat pengaturannya sendiri: tab lama disimpan, tab baru dipulihkan (atau bawaan). Satu langkah undo.
                                const r = gantiTipe(proyekLahan.snap, simpananTipe.current, x);
                                simpananTipe.current = r.simpanan;
                                setZonaDipilih(null);
                                proyekLahan.ubah(() => r.snap, 'tipe');
                            }}
                            pola={polaLahan}
                            onPola={(x) => proyekLahan.ubah({ pola: x, zona: null, inti: null }, 'pola')}
                            onIntiOtomatis={() => proyekLahan.ubah({ inti: null }, 'inti')}
                            bisaUndo={proyekLahan.bisaUndo}
                            bisaRedo={proyekLahan.bisaRedo}
                            onUndo={urungLahan}
                            onRedo={ulangLahan}
                            zonaManual={!!zonaLahan}
                            onAturUlangZona={() => {
                                setZonaLahan(null);
                                setZonaDipilih(null);
                            }}
                            onTambahZona={tambahkanZona}
                            layer={{
                                zona: daftarZona,
                                luas: luasZona,
                                manual: !!zonaLahan,
                                dipilih: zonaDipilih,
                                onPilih: setZonaDipilih,
                                onUbah: (z) => {
                                    lahanDariPeta.current = true;
                                    setZonaLahan(rapikan(z));
                                },
                                lahanTerkunci,
                                onKunciLahan: setLahanTerkunci,
                                isiSisa: isiSisaLahan,
                                // Rumah pribadi: sisa lahan selalu jadi halaman.
                                bolehIsiSisa: tipeLahan !== 'rumah' && tipeLahan !== 'pribadi',
                                luasSisaTaman: sisaTaman,
                                // Mengaktifkan menjadikan zona bawaan sebagai zona sendiri (opsi hanya berlaku untuk zona sendiri).
                                onIsiSisa: (v) => {
                                    lahanDariPeta.current = true;
                                    proyekLahan.ubah((lama) => ({ isiSisa: v, zona: lama.zona ?? dariServer(hasilLahan?.zona) }), 'isiSisa');
                                },
                                isi: isiLahan,
                                isiSembunyi,
                                onIsi: (jenis, tampil) => setIsiSembunyi((s) => (tampil ? s.filter((j) => j !== jenis) : [...s.filter((j) => j !== jenis), jenis])),
                            }}
                            akses={aksesLahan}
                            onAkses={setAksesLahan}
                            onTambahAkses={(jenis) =>
                                lahan3DPeta
                                    ? kabar(t('Kembali ke 2D dulu untuk menaruh gerbang atau pintu.', 'Go back to 2D first to place a gate or door.'), 'warning')
                                    : setTambahAkses({ jenis, kunci: Date.now() })
                            }
                            on3D={() => setTampil3D(true)}
                            skema={skema}
                            onSimpanSkema={simpanSkema}
                            onBukaSkema={bukaSkema}
                            onHapusSkema={(id) => setSkema((s) => s.filter((x) => x.id !== id))}
                            onLaporan={buatLaporan}
                            onUnduh={unduhLahan}
                            onImpor={imporLahan}
                            mengunduh={mengunduh}
                            asumsi={asumsiLahan}
                            onAsumsi={setAsumsiLahan}
                            targetJumlah={targetLahan}
                            kunciUkuran={kunciUkuranLahan}
                            laranganBanjir={laranganBanjirLahan}
                            onLaranganBanjir={(n) => {
                                lahanDariPeta.current = true;
                                proyekLahan.ubah({ laranganBanjir: n }, 'laranganBanjir');
                            }}
                            // Satu langkah undo: target, kunci ukuran, dan (saat target dilepas) asumsi hasil pencarian ikut berubah bersama.
                            onTarget={(p) => {
                                lahanDariPeta.current = true;
                                proyekLahan.ubah(
                                    (lama) => ({
                                        targetJumlah: p.jumlah === undefined ? lama.targetJumlah : p.jumlah,
                                        kunciUkuran: p.kunciUkuran ?? lama.kunciUkuran,
                                        ...(p.asumsi ? { asumsi: p.asumsi } : {}),
                                    }),
                                    'target',
                                );
                            }}
                            sesi={persona}
                            onGambarUlang={() => mulaiLahan(alatLahan.mode)}
                            onSelesaiPoligon={() => setSelesaiLahan(Date.now())}
                            onTutup={tutupPanelKiri}
                        />
                    )}
                    {/* [FR-10][FR-11][FR-16] Commute Simulator: pin A/B, estimasi jarak/waktu/biaya dari GET /api/commute. */}
                    {panelKiri === 'rute' && (
                        <SimulatorRute
                            sederhana={modePengguna === 'newbie'}
                            a={ruteA}
                            b={ruteB}
                            menunggu={menunggu}
                            hasilMobil={rute}
                            hasilMotor={ruteMotor}
                            memuat={memuatRute}
                            moda={moda}
                            onModa={ubahModa}
                            altIndex={altIndex}
                            onAltIndex={(m, i) => setAltIndex((x) => ({ ...x, [m]: i }))}
                            konsumsiBbm={konsumsiBbm}
                            onUbahKonsumsiBbm={setKonsumsiBbm}
                            lewatTol={lewatTol}
                            onLewatTol={() => setLewatTol((x) => !x)}
                            hindariGg={hindariGg}
                            onHindariGg={() => setHindariGg((x) => !x)}
                            hargaBbm={hargaBbm}
                            onHargaBbm={setHargaBbm}
                            onPilihDiPeta={(k) => setMenunggu(k)}
                            onIsiTitik={(k, titik) => {
                                if (k === 'a') setRuteA(titik);
                                else setRuteB(titik);
                            }}
                            onReset={resetRute}
                            onTutup={tutupPanelKiri}
                        />
                    )}
                </div>

                {/* (4) Tombol Layer/Persona sejajar di kiri tombol NalarRuang (evaluasi 29 Nov 2026). Tombol merek membuka drawer menu [FR-18]. */}
                <div className="nr-app__merek">
                    <TombolLayerPersona terbuka={panelKanan} onKlik={(k) => setPanelKanan(panelKanan === k ? null : k)} />
                    <TombolMerek terbuka={!!drawer} onKlik={() => setDrawer('panduan')} />
                </div>

                {/* (5) Panel kanan: Layer [FR-03][FR-20] (toggle layer + sub-fitur legenda) atau Profil Persona [FR-19][SUBPREF]. */}
                {panelKanan && (
                    <div className="nr-app__kanan">
                        {panelKanan === 'layer' ? (
                            <PanelLayer
                                aktif={layerAktif}
                                status={layerStatus}
                                onToggle={toggleLayer}
                                onCobaLagi={(k) => nyalakanLayer(k)}
                                subMati={subMati}
                                onSubToggle={(s) => setSubMati((m) => (m.includes(s) ? m.filter((x) => x !== s) : [...m, s]))}
                                onTutup={() => setPanelKanan(null)}
                            />
                        ) : (
                            <PanelProfilPersona terpilih={persona} onUbah={balikPersona} onTutup={() => setPanelKanan(null)} sub={sub} onUbahSub={ubahSub} />
                        )}
                    </div>
                )}

                {/* (6) [FR-04] Slider tahun Mesin Waktu, hanya saat layer mesin_waktu menyala. */}
                {mesinWaktuAktif && (
                    <div className="nr-app__slider">
                        <SliderTahun tahun={tahun} onUbah={setTahun} kosong={!!layerData.mesin_waktu && proyekDiTahun === 0} />
                    </div>
                )}

                {/* (7) Bilah alat: Jelajah/Titik/Area, mode kamera 2D/Miring/3D (hanya MapLibre), zoom, layar penuh, jangkauan isochrone [FR-08]. */}
                <div className="nr-app__bilah">
                    <BilahAlat
                        alat={alat}
                        onAlat={gantiAlat}
                        alatTersedia={!modeRute && panelKiri !== 'lahan'}
                        modeKamera={modeKamera}
                        onModeKamera={gantiKamera}
                        kameraTersedia={mesin === 'maplibre'}
                        onZoom={(arah) => setPerintahZoom({ arah, kunci: Date.now() })}
                        layarPenuh={bisaLayarPenuh ? { aktif: layarPenuh, onToggle: toggleLayarPenuh } : null}
                        lahan3D={panelKiri === 'lahan' && bisa3DPeta && hasilLahan && geomLahan ? { aktif: lahan3DPeta, onToggle: lahan3DPeta ? keluar3DPeta : masuk3DPeta, gaya: gaya3D, onGaya: bisaGaya3D ? setGaya3D : null } : null}
                        jumlahSudut={sudutArea.length}
                        teksLuas={luasGambar ? teksLuas(luasGambar) : null}
                        memuatArea={memuatArea}
                        onUrungkan={() => setSudutArea((s) => s.slice(0, -1))}
                        onHapus={() => setSudutArea([])}
                        onSelesai={selesaiArea}
                        jangkauan={{ mode: isoMode, menit: isoMinutes, memuat: memuatDetail && detail?.jenis_geometri !== 'area', onMode: ubahIsoMode, onMenit: ubahIsoMinutes }}
                    />
                </div>

                {/* Proses tanpa panel sendiri (layer, area gambar) tetap terlihat lewat pil pemuat di atas peta. */}
                {(memuatArea || Object.values(layerStatus).includes('loading')) && (
                    <div className="nr-memuat-pil">
                        <Memuat konteks={memuatArea ? 'area' : 'layer'} kecil />
                    </div>
                )}

                {/* (8) Toast notifikasi singkat dari kabar(); hilang sendiri setelah 4 detik. */}
                {toast && (
                    <div className="nr-app__toast" key={toast.kunci}>
                        <Toast tone={toast.nada}>{toast.teks}</Toast>
                    </div>
                )}

                {/* (9) [FR-18][FR-20][FR-21] Drawer menu utama: tab Panduan, Legenda, Tentang, dan pilihan mode Newbie/Pro [MODE-PEMULA]. */}
                {drawer && (
                    <div className="nr-app__lapisan">
                        <div className="nr-scrim" onClick={() => setDrawer(null)} />
                        <DrawerMenu
                            mode={modePengguna}
                            onMode={(m) => {
                                simpanModeSesi(m);
                                setModePengguna(m);
                                setTips(null);
                            }}
                            tab={drawer}
                            onTab={setDrawer}
                            onTutup={() => setDrawer(null)}
                            onPanduan={(paket) => {
                                setDrawer(null);
                                setPanelKiri(null);
                                setPanelKanan(null);
                                setPanduan(paket);
                            }}
                        />
                    </div>
                )}

                {/* (10) [FR-13][FR-14][BR-6] Dialog persona awal sesi: persona, subpreferensi, dan mode disimpan ke sessionStorage saja. */}
                {siap && dialogPersona && (
                    <div className="nr-app__lapisan nr-app__lapisan--tengah">
                        <div className="nr-scrim nr-scrim--dialog" />
                        <DialogPersona
                            awal={persona}
                            subAwal={sub}
                            modeAwal={modePengguna}
                            onMulai={(p, s, m) => {
                                simpanModeSesi(m);
                                setModePengguna(m);
                                simpanSubSesi(s);
                                setSub(s);
                                ubahPersonaSesi(p);
                                setDialogPersona(false);
                                kabar(t('Preferensi persona tersimpan untuk sesi ini.', 'Persona preferences saved for this session.'), 'success');
                            }}
                        />
                    </div>
                )}

                {/* (11) [MODE-PEMULA] Kartu tips dan tur panduan langkah demi langkah. */}
                {tips && !panduan && !dialogPersona && <KartuTips kunci={tips} onTutup={() => setTips(null)} />}

                {panduan && (
                    <Panduan
                        paket={panduan}
                        pemula={modePengguna === 'newbie'}
                        onBersihkan={bersihkanUntukPanduan}
                        onSelesai={(dilewati) => {
                            setPanduan(null);
                            if (dilewati) kabar(t('Panduan dilewati. Buka lagi kapan saja lewat Menu > Panduan.', 'Guide skipped. Reopen it anytime from Menu > Guide.'), 'warning');
                        }}
                    />
                )}
            </main>
        </>
    );
}