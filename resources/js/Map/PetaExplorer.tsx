/**
 * Peta Visual Explorer (UI01). Satu-satunya tempat yang menyentuh `L` (CLAUDE.md).
 * Basemap OSM standar; layer dari /api/layers; seleksi, Top 3, isochrone, dan rute mengikuti kartografi design-system.md bagian 9.
 *
 * Peran: mesin peta LEAFLET (2D, tanpa WebGL). [CADANGAN] Dipakai bila MapLibre tidak bisa jalan (tanpa WebGL, CDN gagal,
 * `?mesin=leaflet`) dan selalu dipakai saat alat gambar Uji Lahan aktif (PetaPilihan.tsx `paksaLeaflet`).
 * Dipakai oleh: PetaPilihan.tsx (satu-satunya yang merender <PetaExplorer>). Tipe `PropsPeta`, `TitikPeta`, `ModeKamera`
 * juga diimpor PetaMapLibre.tsx, PetaPilihan.tsx, Pages/Peta.tsx, dan Components/BilahAlat.tsx.
 *
 * Kebutuhan yang dipenuhi:
 *   [FR-01] basemap pan/zoom (Positron lewat plugin MapLibre-Leaflet, cadangan ubin OSM) + batas geser Jabodetabek.
 *   [FR-02] topeng redup di luar Top 3 / wilayah terpilih.   [FR-03] gambar enam layer + RDTR (gambarLayer).
 *   [FR-04] layer Mesin Waktu digambar ulang tiap `tahun` berubah.   [FR-06][FR-07] poligon + nomor Top 3, terbang ke geometri.
 *   [FR-08] pin Point Inspector + poligon isochrone.   [FR-10][FR-11] penanda A/B dan garis rute + panah arah.
 *   [FR-23] Uji Lahan (alat gambar lahan, zona, akses, lapisan kapasitas).   [FR-24] penanda listing rumah.
 *
 * [ALUR] Pages/Peta.tsx mengambil data API (lib/api.ts) -> props -> PetaPilihan -> PetaExplorer menggambar dengan Leaflet.
 *        Klik pengguna kembali ke Peta.tsx lewat callback props (onKlikPeta, onLihatDetail, onPilihTop3, onPilihListing, onLahan...).
 * Peta ini TIDAK memanggil API sendiri; semua data datang dari props.
 *
 * Isi berkas:
 *   ===== [BAGIAN] Tipe props bersama (PropsPeta) =====
 *   ===== [BAGIAN] Konstanta & helper geometri (topeng, panah, titik A/B) =====
 *   ===== [BAGIAN] Komponen PetaExplorer (efek per props) =====
 *   ===== [BAGIAN] Helper layer: grupDiLayar, grupZoom, popupInti, pasangPopup =====
 *   ===== [BAGIAN] gambarLayer: gaya tiap layer =====
 */
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { Feature, FeatureCollection, Geometry, MultiPolygon, Point, Polygon } from 'geojson';
import type { AksesLahanMasuk, AksesLahanProps, HasilSearch, JenisAkses, JenisZona, LayerKey, RuteTampil, ZonaLahan, ZonaLahanProps } from '@/types';
import type { Bahasa } from '@/lib/bahasa';
import * as gaya from './gaya';
import { simpanTampilan, tampilanTerakhir } from './tampilan';
import { ATRIBUSI_DATA, htmlPinListing, isiPopupRdtr, isiPopupUmum, popupHtml, ponsel, tr, warnaEkosistem, type IsiPopup } from './isiPeta';
import { AlatLahan, LapisanKapasitas, type ModeLahan } from './GambarLahan';
import { AlatZona, type TeksZona } from './ZonaLahan';
import { AlatAkses, type TeksAkses } from './AksesLahan';
import { GAYA_PETA, mapLibreBolehDipakai, muatPluginLeaflet } from './maplibre';
import type { PerumahanFeatureCollection } from '@/types/perumahan';

// ===== [BAGIAN] Tipe props bersama (PropsPeta) =====

/** Satu titik WGS84 (derajat). Dipakai untuk klik peta, pin Inspector, titik A/B rute, dan pusat terbang. */
export type TitikPeta = { lat: number; lng: number };

/** Mode kamera bilah alat: tampak atas, miring, atau 3D (hanya MapLibre; Leaflet selalu tampak atas). */
export type ModeKamera = 'atas' | 'miring' | '3d';

/**
 * Props bersama untuk semua mesin peta (Leaflet dan MapLibre).
 * Kontrak antara Pages/Peta.tsx dan kedua mesin: Peta.tsx tidak perlu tahu mesin mana yang aktif.
 * Pola `kunci: number`: perintah sekali jalan (zoom, terbang, tambah zona) dikirim dengan angka baru tiap kali,
 * sehingga useEffect hanya bereaksi pada `kunci` dan perintah yang sama bisa diulang.
 */
export type PropsPeta = {
    /** [FR-03] GeoJSON tiap layer dari GET /api/layers/{key}; layer yang dimatikan dikirim kosong/undefined. */
    layer: Partial<Record<LayerKey, FeatureCollection>>;
    aktif?: Partial<Record<LayerKey, boolean>>;
    /** [FR-04] Tahun slider Mesin Waktu; fitur dengan `tahun` > nilai ini disembunyikan. */
    tahun: number;
    /** [FR-06] Top 3 hasil GET /api/search (geometri + pusat); null = tidak ada pencarian. */
    top3: HasilSearch[] | null;
    top3Aktif: number | null;
    wilayahTerpilih: Geometry | null;
    /** [FR-08] Titik yang sedang diperiksa (Point Inspector). */
    pin: TitikPeta | null;
    /** [FR-08] Poligon jangkauan waktu tempuh dari titik `pin`. */
    isochrone?: FeatureCollection | null;
    /** [FR-11] Rute hasil simulator (pribadi = mobil/motor, publik = transit). */
    rute: RuteTampil | null;
    /** [FR-10] Pin A (asal) dan B (tujuan) Commute Simulator. */
    ruteA: TitikPeta | null;
    ruteB: TitikPeta | null;
    moda: 'mobil' | 'motor' | 'transit';
    /** True saat klik peta dipakai untuk menaruh titik (alat Titik/Area atau rute A/B): popup fitur dan klik Top 3 tidak dibuka, klik diteruskan ke peta. */
    modeRute: boolean;
    bahasa: Bahasa;
    /** Alat Area: titik sudut yang sedang digambar (belum selesai). */
    sudutArea?: TitikPeta[];
    modeKamera?: ModeKamera;
    /** Perintah zoom dari bilah alat; `kunci` berubah tiap klik. */
    perintahZoom?: { arah: 1 | -1; kunci: number } | null;
    /** `paskan`: zoom disesuaikan supaya geometri pas di layar (mis. lahan yang baru diimpor); tanpa itu hanya pusat peta yang dipindah. */
    terbangKe: { geometri?: Geometry; titik?: TitikPeta; kunci: number; paskan?: boolean } | null;
    onKlikPeta: (t: TitikPeta) => void;
    onLihatDetail: (t: TitikPeta) => void;
    onPilihTop3: (i: number) => void;
    onBatasPeta?: () => void;
    /** Listing rumah (FR-24): penanda tiap listing; `baru` = lokasi listing yang sedang dipasang. */
    listing?: { fitur: PerumahanFeatureCollection; aktif: number | null; baru: TitikPeta | null } | null;
    onPilihListing?: (id: number) => void;
    /** Uji Lahan (FR-23): mode alat gambar; kunci baru = mulai ulang gambar. null = alat mati. */
    alatLahan?: { mode: ModeLahan; kunci: number } | null;
    /** Ubah angka ini untuk menutup poligon yang sedang digambar (tombol Selesai). */
    selesaiLahan?: number;
    /** Kavling/jalan/tapak dari POST /api/lahan. */
    kapasitasLahan?: FeatureCollection | null;
    /** Bentuk lahan yang sudah ada saat alat gambar dimulai (kembali dari 3D di peta): dipulihkan, bukan kotak baru. Hanya Leaflet. */
    lahanAwal?: Polygon | null;
    /** Hasil Uji Lahan sebagai fitur ekstrusi 3D (lib/ekstrusi3d.ts); non-null = tampil 3D di peta. Hanya MapLibre. */
    ekstrusiLahan?: FeatureCollection | null;
    onLahanBerubah?: (g: Polygon | null, tarik?: boolean) => void;
    /** Kotak menjadi poligon karena titiknya ditambah/dihapus di peta. */
    onLahanMode?: (mode: ModeLahan) => void;
    /** Seluruh lahan diputar `derajat` (searah jarum jam) terhadap `pusat`; zona dan akses diputar pemanggil. */
    onLahanPutar?: (g: Polygon, derajat: number, pusat: { lat: number; lng: number }) => void;
    /** Bentuk lahan tertahan di batas ukuran maksimum (20 ha); dipakai untuk menampilkan notifikasi. */
    onLahanBatas?: () => void;
    /** Kunci baru = pulihkan bentuk lahan ke `geom` (undo/redo); tidak memicu onLahanBerubah. */
    pulihLahan?: { geom: Polygon; kunci: number } | null;
    /** Zona dari respons /api/lahan (bawaan pola atau hasil potong zona pengguna). */
    zonaLahan?: FeatureCollection<Polygon | MultiPolygon, ZonaLahanProps> | null;
    /** Zona pengguna (belum dipotong); null = zona bawaan pola. */
    zonaManual?: ZonaLahan[] | null;
    onZonaBerubah?: (zona: ZonaLahan[], tarik: boolean) => void;
    /** uid zona yang dipilih di panel layer (disorot di peta; hanya zona ini yang menampilkan titik sudut). */
    zonaDipilih?: string | null;
    /** Zona dipilih/dilepas dari peta (klik pegangannya, klik peta kosong). */
    onPilihZona?: (uid: string | null) => void;
    /** Lahan terkunci: digambar tanpa pegangan dan tidak bisa diubah dari peta. */
    kunciLahan?: boolean;
    /** Jenis isi hasil (mis. 'slot') dan nomor zona (id server) yang disembunyikan dari peta; hanya tampilan. */
    isiSembunyi?: string[];
    zonaSembunyi?: number[];
    /** Kunci baru = tambahkan satu zona berjenis ini di tengah lahan. */
    tambahZona?: { jenis: JenisZona; kunci: number; geometri?: Polygon | null } | null;
    /** Gerbang kendaraan dan pintu gedung yang ditaruh pengguna. */
    akses?: AksesLahanMasuk[];
    aksesServer?: FeatureCollection<Point, AksesLahanProps> | null;
    /** Lebar gerbang baru sebelum ada jawaban server (m). */
    lebarGerbang?: number;
    onAksesBerubah?: (akses: AksesLahanMasuk[], tarik: boolean) => void;
    /** Lift/tangga `id` (properti fitur inti) ditahan lalu digeser; `titik` = pusat baru [lng, lat]. */
    onIntiDigeser?: (id: number, titik: [number, number]) => void;
    tambahAkses?: { jenis: JenisAkses; kunci: number } | null;
    className?: string;
};

type Props = PropsPeta;

// ===== [BAGIAN] Konstanta & helper geometri (topeng, panah, titik A/B) =====

// Salinan global `props.modeRute` supaya handler klik di luar komponen (pasangPopup, klik Top 3) bisa membacanya
// tanpa dipasang ulang tiap render. Diperbarui di badan komponen setiap render.
let modeRuteAktif = false;

// Leaflet memakai urutan [lat, lng] (kebalikan GeoJSON [lng, lat]).
const PUSAT: L.LatLngExpression = [-6.43, 106.81];
// Kotak data awal (sekitar Depok-Bogor); diekspor di akhir berkas, saat ini tidak diimpor berkas lain.
const BATAS_DATA = L.latLngBounds([-6.56, 106.7], [-6.28, 106.92]);
// [FR-01] Batas geser peta: seluruh Jabodetabek + sedikit tepi. Di luar ini peta "mentok" (maxBounds).
const BATAS_PETA = L.latLngBounds([-6.85, 106.15], [-5.85, 107.35]);
// Ruang (px) yang disisihkan untuk panel kiri (lebar 392 px) dan bilah alat saat fitBounds di desktop.
const PADDING_KIRI = L.point(392, 80);
const PADDING_KANAN = L.point(80, 90);

/** Padding fitBounds: desktop menyisakan ruang panel kiri; ponsel menyisakan ruang panel bawah (55% tinggi layar). */
function padding(): { paddingTopLeft: L.Point; paddingBottomRight: L.Point } {
    return ponsel()
        ? { paddingTopLeft: L.point(16, 120), paddingBottomRight: L.point(16, Math.round(window.innerHeight * 0.55) + 16) }
        : { paddingTopLeft: PADDING_KIRI, paddingBottomRight: PADDING_KANAN };
}


/**
 * [FR-02] Topeng redup: satu poligon besar (kotak sekitar Jabodetabek) dengan LUBANG berbentuk wilayah Top 3,
 * sehingga area di luar hasil pencarian tampak gelap dan area hasil tetap terang.
 * @param geometri geometri wilayah yang ingin "dilubangi" (Polygon/MultiPolygon; tipe lain diabaikan).
 * Hanya cincin luar tiap poligon (`[0]`) yang dipakai; lubang di dalam wilayah diabaikan.
 */
function topengRedup(geometri: Geometry[]): L.Polygon {
    // Cincin luar topeng: kotak lebih besar dari BATAS_PETA supaya tepinya tidak pernah terlihat.
    const luar: L.LatLngExpression[] = [[-7.6, 105.4], [-7.6, 108.2], [-5.4, 108.2], [-5.4, 105.4]];
    // GeoJSON [lng, lat] -> Leaflet [lat, lng].
    const cincin = (c: number[][]) => c.map(([lng, lat]) => [lat, lng] as L.LatLngTuple);
    const lubang: L.LatLngTuple[][] = [];
    for (const g of geometri) {
        if (g.type === 'Polygon') lubang.push(cincin(g.coordinates[0]));
        else if (g.type === 'MultiPolygon') g.coordinates.forEach((p) => lubang.push(cincin(p[0])));
    }
    // Leaflet: cincin pertama = batas luar, cincin berikutnya = lubang. Gelap 18%, tidak bisa diklik.
    return L.polygon([luar, ...lubang], { pane: 'nrSeleksi', interactive: false, stroke: false, fillColor: '#0f1b3d', fillOpacity: 0.18 });
}

/**
 * [FR-11] Penanda panah arah di sepanjang garis rute, satu tiap `tiapMeter` meter (panah pertama di setengah jarak).
 * @param coords titik garis dalam urutan GeoJSON [lng, lat].
 * @returns marker SVG panah (tidak bisa diklik) yang diputar searah ruas.
 */
function panahArah(coords: [number, number][], tiapMeter = 600): L.Marker[] {
    const hasil: L.Marker[] = [];
    // [RUMUS] `sisa` = jarak (m) yang masih harus ditempuh sampai panah berikutnya; dibawa lintas ruas.
    let sisa = tiapMeter / 2;
    for (let i = 0; i < coords.length - 1; i++) {
        const a = L.latLng(coords[i][1], coords[i][0]);
        const b = L.latLng(coords[i + 1][1], coords[i + 1][0]);
        // Panjang ruas a->b dalam meter (Leaflet distanceTo = jarak lingkaran besar / haversine).
        const d = a.distanceTo(b);
        let jalan = 0;
        while (sisa <= d - jalan) {
            jalan += sisa;
            // Interpolasi linear posisi panah pada fraksi f sepanjang ruas.
            const f = jalan / d;
            const p = L.latLng(a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f);
            // [RUMUS] Sudut ruas dalam derajat layar: selisih bujur dikali cos(lintang) supaya skala x-y setara;
            // lintang dinegasikan karena sumbu y layar mengarah ke bawah.
            const sudut = (Math.atan2(-(b.lat - a.lat), (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180)) * 180) / Math.PI;
            hasil.push(
                L.marker(p, {
                    interactive: false,
                    icon: L.divIcon({
                        className: 'nr-panah',
                        html: `<svg width="12" height="12" viewBox="-6 -6 12 12" style="transform:rotate(${sudut}deg)"><path d="M-3.5 -3.5 L1.5 0 L-3.5 3.5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
                        iconSize: [12, 12],
                    }),
                }),
            );
            sisa = tiapMeter;
        }
        // Sisa ruas yang belum mencapai panah berikutnya dikurangkan, lalu lanjut ke ruas sesudahnya.
        sisa -= d - jalan;
    }
    return hasil;
}

/** [FR-10] Penanda bulat berhuruf A (asal) atau B (tujuan) Commute Simulator; zIndexOffset tinggi agar di atas marker lain. */
function titikAB(t: TitikPeta, huruf: 'A' | 'B'): L.Marker {
    return L.marker([t.lat, t.lng], {
        interactive: false,
        zIndexOffset: 1000,
        icon: L.divIcon({ className: '', html: `<span class="nr-route__dot ${huruf === 'A' ? 'nr-route__dot--a' : ''} nr-ab">${huruf}</span>`, iconSize: [24, 24], iconAnchor: [12, 12] }),
    });
}

// ===== [BAGIAN] Komponen PetaExplorer (efek per props) =====

/**
 * Komponen peta Leaflet. Peta dibuat SEKALI (useEffect tanpa dependensi); setiap kelompok props punya useEffect
 * sendiri yang hanya menggambar ulang grup layer terkait (layer data, seleksi/Top 3, listing, rute, Uji Lahan).
 * Objek Leaflet disimpan di useRef (bukan state) karena bukan bagian render React.
 * @returns <div> wadah peta; seluruh isi digambar Leaflet secara imperatif.
 */
export default function PetaExplorer(props: Props) {
    const wadah = useRef<HTMLDivElement>(null);
    const peta = useRef<L.Map | null>(null);
    const grupLayer = useRef<Partial<Record<LayerKey, L.LayerGroup>>>({});
    const grupSeleksi = useRef<L.LayerGroup | null>(null);
    const grupRute = useRef<L.LayerGroup | null>(null);
    const grupKapasitas = useRef<L.LayerGroup | null>(null);
    const alat = useRef<AlatLahan | null>(null);
    /** Kunci alat gambar yang sudah dimulai (untuk membedakan "mulai ulang" dari "mode berganti dari peta"). */
    const kunciAlat = useRef<number | null>(null);
    // FeatureCollection yang terakhir digambar per layer; dibandingkan per referensi untuk tahu apakah perlu gambar ulang.
    const tergambar = useRef<Partial<Record<LayerKey, FeatureCollection>>>({});
    // Props terbaru untuk handler Leaflet yang dipasang sekali (hindari closure basi).
    const panggil = useRef(props);
    panggil.current = props;
    modeRuteAktif = props.modeRute;

    // Pindah ke alat Titik/Area (atau mode rute): tutup popup fitur yang masih terbuka.
    useEffect(() => {
        if (props.modeRute) peta.current?.closePopup();
    }, [props.modeRute]);

    // [FR-01] Membuat peta sekali saat komponen dipasang: basemap, pane berlapis, dan handler klik/popup/zoom.
    useEffect(() => {
        if (!wadah.current) return;
        // [FR-01] maxBounds + viscosity 1 = peta tidak bisa digeser keluar Jabodetabek.
        // Posisi awal: tampilan terakhir (tampilan.ts, dipertahankan saat berganti mesin) atau PUSAT zoom 13.
        const m = L.map(wadah.current, {
            zoomControl: false,
            minZoom: ponsel() ? 9 : 10,
            maxZoom: 19,
            maxBounds: BATAS_PETA,
            maxBoundsViscosity: 1,
            preferCanvas: false,
        }).setView(tampilanTerakhir() ? [tampilanTerakhir()!.lat, tampilanTerakhir()!.lng] : PUSAT, tampilanTerakhir() ? Math.round(tampilanTerakhir()!.zoomLeaflet) : 13);
        // Simpan pusat & zoom tiap selesai bergerak, supaya MapLibre/Leaflet berikutnya mulai di tempat yang sama.
        m.on('moveend', () => {
            const c = m.getCenter();
            simpanTampilan({ lat: c.lat, lng: c.lng, zoomLeaflet: m.getZoom() });
        });
        // Saat digeser sampai tepi BATAS_PETA (toleransi 0,002 derajat), beri tahu Peta.tsx (notifikasi "batas maksimum peta"),
        // paling sering sekali per 5 detik.
        let terakhirBatas = 0;
        m.on('drag', () => {
            const v = m.getBounds();
            const e = 0.002;
            const mentok = v.getWest() <= BATAS_PETA.getWest() + e || v.getEast() >= BATAS_PETA.getEast() - e
                || v.getSouth() <= BATAS_PETA.getSouth() + e || v.getNorth() >= BATAS_PETA.getNorth() - e;
            if (mentok && Date.now() - terakhirBatas > 5000) {
                terakhirBatas = Date.now();
                panggil.current.onBatasPeta?.();
            }
        });
        // Tombol zoom ada di bilah alat tengah bawah (perintahZoom), bukan kontrol Leaflet.
        m.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
        // Peta dasar sama dengan peta MapLibre (OpenFreeMap Positron, vektor) lewat plugin MapLibre untuk Leaflet, supaya mode
        // Uji Lahan tidak berganti warna peta. Tanpa WebGL, atau bila plugin/gaya gagal dimuat, kembali ke ubin OSM standar.
        // [CADANGAN] Ubin raster OSM standar; dilewati bila peta ini sudah diganti peta lain.
        const pasangOsm = () => {
            if (peta.current !== m && peta.current !== null) return;
            L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
                maxZoom: 19,
                attribution: `&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · ${ATRIBUSI_DATA}`,
            }).addTo(m);
        };
        if (mapLibreBolehDipakai()) {
            muatPluginLeaflet(L)
                .then(() => {
                    // Peta sudah dilepas (komponen ditutup) selama memuat: tidak ada yang perlu dipasang.
                    if (!m.getContainer().isConnected) return;
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    const dasar = (L as any).maplibreGL({ style: GAYA_PETA, interactive: false });
                    dasar.addTo(m);
                    // Plugin menampilkan atribusi OpenFreeMap dari gayanya sendiri; sumber data layer NalarRuang ditambahkan terpisah.
                    const atribusiData = ATRIBUSI_DATA;
                    m.attributionControl.addAttribution(atribusiData);
                    const gl = dasar.getMaplibreMap?.();
                    gl?.on?.('load', () => gaya.biruinAir(gl));
                    gl?.on?.('error', (e: { error?: { status?: number } }) => {
                        // Gaya peta tidak bisa diambil: ganti ke ubin OSM sekali saja.
                        if (Number(e?.error?.status) >= 400 && m.hasLayer(dasar)) {
                            m.removeLayer(dasar);
                            m.attributionControl.removeAttribution(atribusiData);
                            pasangOsm();
                        }
                    });
                })
                // [CADANGAN] Plugin/CDN gagal atau waktu habis (maplibre.ts): pakai ubin OSM.
                .catch((e: Error) => {
                    console.warn('[NalarRuang] Peta dasar Positron di Leaflet tidak tersedia, memakai OSM:', e.message);
                    if (m.getContainer().isConnected) pasangOsm();
                });
        } else {
            // [CADANGAN] Tanpa WebGL atau ?mesin=leaflet: langsung ubin OSM.
            pasangOsm();
        }
        // Pane = lapisan DOM berurutan z-index: poligon < garis < titik < stasiun < isi lahan < zona < seleksi < rute.
        // Dengan begitu rute selalu di atas seleksi, seleksi di atas layer data, dst., apa pun urutan pembuatannya.
        m.createPane('nrPoligon').style.zIndex = '410';
        m.createPane('nrGaris').style.zIndex = '420';
        m.createPane('nrTitik').style.zIndex = '430';
        m.createPane('nrStasiun').style.zIndex = '440';
        m.createPane('nrLahanIsi').style.zIndex = '445';
        m.createPane('nrZona').style.zIndex = '448';
        m.createPane('nrSeleksi').style.zIndex = '450';
        m.createPane('nrRute').style.zIndex = '460';
        grupSeleksi.current = L.layerGroup().addTo(m);
        grupRute.current = L.layerGroup().addTo(m);
        grupKapasitas.current = L.layerGroup().addTo(m);

        // [ALUR] Klik peta -> Peta.tsx (onKlikPeta): menaruh pin Inspector / titik A-B / sudut area sesuai alat aktif.
        m.on('click', (e: L.LeafletMouseEvent) => panggil.current.onKlikPeta({ lat: e.latlng.lat, lng: e.latlng.lng }));
        // [FR-08] Tombol "Lihat detail" ([data-detail]) di popup fitur membuka Detail Lokasi di titik popup.
        m.on('popupopen', (e: L.PopupEvent) => {
            const el = e.popup.getElement()?.querySelector('[data-detail]');
            const ll = e.popup.getLatLng();
            el?.addEventListener('click', () => {
                m.closePopup();
                if (ll) panggil.current.onLihatDetail({ lat: ll.lat, lng: ll.lng });
            });
        });
        // Kelas CSS per tingkat zoom (dipakai CSS untuk menyembunyikan label/ikon saat peta jauh).
        m.on('zoomend', () => {
            const z = m.getZoom();
            wadah.current?.classList.toggle('nr-zoom-jauh', z < 13);
            wadah.current?.classList.toggle('nr-zoom-sedang', z < 15);
        });
        m.fire('zoomend');
        peta.current = m;
        // Bersih-bersih saat komponen dilepas (mis. beralih ke MapLibre): alat Uji Lahan dilepas, peta dihancurkan.
        return () => {
            alat.current = null;
            alatZona.current = null;
            alatAkses.current = null;
            lapisan.current = null;
            m.remove();
            peta.current = null;
        };
    }, []);

    // Bahasa berganti (ID/EN): perbarui label aksesibilitas tombol zoom dan tutup popup (isinya berbahasa lama).
    useEffect(() => {
        const set = (sel: string, teks: string) => {
            const el = wadah.current?.querySelector(sel);
            el?.setAttribute('title', teks);
            el?.setAttribute('aria-label', teks);
        };
        set('.leaflet-control-zoom-in', tr('Perbesar peta', 'Zoom in'));
        set('.leaflet-control-zoom-out', tr('Perkecil peta', 'Zoom out'));
        peta.current?.closePopup();
    }, [props.bahasa]);

    // [FR-03] Sinkronkan layer data dengan props.layer:
    //   1) layer yang kini kosong/hilang dilepas dari peta;
    //   2) layer yang datanya berganti (referensi beda) digambar ulang; layer yang sama dibiarkan (hemat).
    useEffect(() => {
        const m = peta.current;
        if (!m) return;

        for (const k of Object.keys(grupLayer.current) as LayerKey[]) {
            const fc = props.layer[k];
            if (!fc || !fc.features || fc.features.length === 0) {
                grupLayer.current[k]?.remove();
                delete grupLayer.current[k];
                delete tergambar.current[k];
            }
        }

        for (const [k, fc] of Object.entries(props.layer) as [LayerKey, FeatureCollection][]) {
            if (!fc || !fc.features || fc.features.length === 0) continue;

            if (grupLayer.current[k] && tergambar.current[k] !== fc) {
                grupLayer.current[k]?.remove();
                delete grupLayer.current[k];
            }

            if (!grupLayer.current[k]) {
                grupLayer.current[k] = gambarLayer(k, fc, props.tahun).addTo(m);
                tergambar.current[k] = fc;
            }
        }
    }, [props.layer, props.aktif]);

    // [FR-04] Slider tahun Mesin Waktu digeser: hanya layer mesin_waktu yang digambar ulang dengan filter tahun baru.
    useEffect(() => {
        const m = peta.current;
        const fc = props.layer.mesin_waktu;
        if (!m || !fc) return;
        grupLayer.current.mesin_waktu?.remove();
        grupLayer.current.mesin_waktu = gambarLayer('mesin_waktu', fc, props.tahun).addTo(m);
    }, [props.tahun]);

    // Grup seleksi digambar ulang utuh tiap salah satu sumbernya berubah:
    // [FR-02] topeng redup, [FR-06] poligon + nomor peringkat Top 3, wilayah terpilih, [FR-08] isochrone + pin,
    // dan sudut alat Area yang sedang digambar.
    useEffect(() => {
        const g = grupSeleksi.current;
        if (!g) return;
        g.clearLayers();
        if (props.top3?.length) topengRedup(props.top3.map((r) => r.geometri as Geometry)).addTo(g);
        props.top3?.forEach((r, i) => {
            // Hasil yang sedang dipilih di panel: garis lebih tebal dan isi lebih pekat.
            const aktif = props.top3Aktif === i;
            L.geoJSON(r.geometri as Geometry, { pane: 'nrSeleksi', style: { ...gaya.top3, weight: aktif ? 3.5 : 2.5, fillOpacity: aktif ? 0.14 : 0.08 } })
                .on('click', (e) => {
                    if (modeRuteAktif) return;
                    L.DomEvent.stopPropagation(e);
                    panggil.current.onPilihTop3(i);
                })
                .addTo(g);
            L.marker([r.pusat.lat, r.pusat.lng], {
                pane: 'nrSeleksi',
                icon: L.divIcon({ className: '', html: `<span class="nr-peringkat">${i + 1}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] }),
            })
                // Marker tidak meneruskan klik ke peta; saat mode rute, klik diteruskan manual agar titik tetap bisa ditaruh.
                .on('click', (e) => {
                    if (modeRuteAktif) peta.current?.fire('click', e);
                    else panggil.current.onPilihTop3(i);
                })
                .addTo(g);
        });
        if (props.wilayahTerpilih) {
            L.geoJSON(props.wilayahTerpilih, { pane: 'nrSeleksi', style: gaya.terpilih, interactive: false }).addTo(g);
        }
        // Alat Titik: poligon jangkauan waktu tempuh (isochrone, T-056) menggantikan lingkaran radius tetap.
        if (props.pin && props.isochrone?.features?.length) {
            L.geoJSON(props.isochrone, { pane: 'nrSeleksi', interactive: false, style: gaya.isochrone }).addTo(g);
        }
        // Alat Area: < 3 sudut digambar sebagai garis putus-putus, >= 3 sudut sebagai poligon; sudut pertama lebih besar.
        const sudut = props.sudutArea ?? [];
        if (sudut.length) {
            const ll = sudut.map((p) => L.latLng(p.lat, p.lng));
            if (ll.length >= 3) L.polygon(ll, { pane: 'nrSeleksi', interactive: false, color: '#0f1b3d', weight: 2, dashArray: '6 4', fillColor: '#0f1b3d', fillOpacity: 0.12 }).addTo(g);
            else L.polyline(ll, { pane: 'nrSeleksi', interactive: false, color: '#0f1b3d', weight: 2, dashArray: '6 4' }).addTo(g);
            ll.forEach((p, i) => L.circleMarker(p, { pane: 'nrSeleksi', interactive: false, radius: i === 0 ? 6 : 4.5, color: '#0f1b3d', weight: 2, fillColor: '#ffffff', fillOpacity: 1 }).addTo(g));
        }
        // [FR-08] Pin Point Inspector (SVG tetes); iconAnchor [15, 36] = ujung bawah pin tepat di titik.
        if (props.pin) {
            L.marker([props.pin.lat, props.pin.lng], {
                pane: 'nrSeleksi',
                interactive: false,
                icon: L.divIcon({
                    className: '',
                    html: '<svg width="30" height="38" viewBox="-15 -36 30 38"><path d="M0 0 C-3.5 -8 -13 -14 -13 -23 A13 13 0 1 1 13 -23 C13 -14 3.5 -8 0 0Z" fill="#0f1b3d" stroke="#fff" stroke-width="2"/><circle cy="-23" r="4.5" fill="#fff"/></svg>',
                    iconSize: [30, 38],
                    iconAnchor: [15, 36],
                }),
            }).addTo(g);
        }
    }, [props.top3, props.top3Aktif, props.wilayahTerpilih, props.pin, props.isochrone, props.sudutArea]);

    // Zoom dari bilah alat.
    useEffect(() => {
        const m = peta.current;
        const z = props.perintahZoom;
        if (!m || !z) return;
        if (z.arah > 0) m.zoomIn();
        else m.zoomOut();
    }, [props.perintahZoom?.kunci]);

    // Isochrone baru: peta menyesuaikan agar seluruh jangkauan terlihat.
    useEffect(() => {
        const m = peta.current;
        if (!m || !props.isochrone?.features?.length) return;
        const b = L.geoJSON(props.isochrone).getBounds();
        if (b.isValid()) m.fitBounds(b, { ...padding(), maxZoom: 16, animate: true });
    }, [props.isochrone]);

    // [FR-24] Penanda listing rumah (data GET /api/perumahan lewat props.listing). Listing aktif di atas (zIndexOffset 500);
    // `baru` = penanda lokasi listing yang sedang diisi penjual (tidak bisa diklik).
    const grupListing = useRef<L.LayerGroup | null>(null);
    useEffect(() => {
        const m = peta.current;
        if (!m) return;
        grupListing.current ??= L.layerGroup().addTo(m);
        const g = grupListing.current;
        g.clearLayers();
        const l = props.listing;
        if (!l) return;
        l.fitur.features.forEach((f) => {
            const [lng, lat] = f.geometry.coordinates;
            L.marker([lat, lng], { icon: L.divIcon({ className: '', html: htmlPinListing(f.properties.tipe, l.aktif === f.properties.id), iconSize: [30, 30], iconAnchor: [15, 30] }), zIndexOffset: l.aktif === f.properties.id ? 500 : 0 })
                .on('click', () => panggil.current.onPilihListing?.(f.properties.id))
                .addTo(g);
        });
        if (l.baru) L.marker([l.baru.lat, l.baru.lng], { icon: L.divIcon({ className: '', html: htmlPinListing('rumah', true, true), iconSize: [30, 30], iconAnchor: [15, 30] }), interactive: false }).addTo(g);
    }, [props.listing]);

    // [FR-10][FR-11] Gambar rute Commute Simulator. Rute pribadi (mobil/motor) dan publik (transit) bisa ada bersamaan;
    // moda terpilih digambar "kuat" (tebal, pekat, ada panah), moda lain pudar (opacity 0,4) sebagai pembanding.
    // ruteTerpaskan: peta hanya di-fitBounds sekali per objek rute baru, tidak tiap ganti moda.
    const ruteTerpaskan = useRef<unknown>(null);
    useEffect(() => {
        const g = grupRute.current;
        if (!g) return;
        g.clearLayers();
        const r = props.rute;
        // --- Rute transit: ruas rel diwarnai per lin, ojol + jalan kaki sebagai penghubung, lingkaran stasiun ---
        if (r?.publik) {
            const kuat = props.moda === 'transit';
            // Layer transit menyala: rute dipertebal dan bertepi warna lin yang lebih gelap (sama dengan MapLibre).
            const menyala = kuat && !!props.aktif?.mobilitas;
            const tebal = kuat ? (menyala ? 7 : 5) : 3.5;
            const grup = L.layerGroup().addTo(g);
            const rel = r.publik.geometri.rel;
            const bagianRel = rel.type === 'MultiLineString' ? rel.coordinates : [rel.coordinates];
            // Nomor ruas rel (indeks garis) -> nama lin, diambil dari langkah 'naik'; ruas tanpa lin dianggap lin Bogor.
            const linRuas = new Map<number, string>();
            r.publik.langkah?.forEach((l) => l.tipe === 'naik' && l.garis != null && linRuas.set(l.garis, l.lin));
            const warnaRuas = bagianRel.map((_, i) => gaya.warna.lin(linRuas.get(i) ?? 'bogor'));
            const ruas = (c: number[][], gaya2: L.PolylineOptions) => L.polyline(c.map(([x, y]) => [y, x] as L.LatLngTuple), { pane: 'nrRute', interactive: false, ...gaya2 }).addTo(grup);
            // Dua lapis per ruas: tepi (casing) lebih lebar dan gelap di bawah, garis warna lin di atas.
            bagianRel.forEach((c, i) => ruas(c, { color: kuat ? gaya.gelapkan(warnaRuas[i]) : '#fff', weight: tebal + (menyala ? 5 : 3), opacity: kuat ? 1 : 0.4 }));
            bagianRel.forEach((c, i) => ruas(c, { color: warnaRuas[i], weight: tebal, opacity: kuat ? 1 : 0.4 }));
            r.publik.geometri.ojol?.forEach((w) => L.geoJSON(w, { pane: 'nrRute', interactive: false, style: { ...gaya.ruteOjol, opacity: kuat ? 1 : 0.4 } }).addTo(grup));
            r.publik.geometri.jalan_kaki.forEach((w) => L.geoJSON(w, { pane: 'nrRute', interactive: false, style: { ...gaya.ruteJalanKaki, opacity: kuat ? 1 : 0.4 } }).addTo(grup));
            r.publik.stasiun.forEach((s) =>
                L.circleMarker([s.lat, s.lng], { pane: 'nrRute', radius: 6, color: '#0f1b3d', weight: 2.5, fillColor: '#fbf9f6', fillOpacity: 1, opacity: kuat ? 1 : 0.5 })
                    .bindTooltip(s.nama, { permanent: kuat, direction: 'top', offset: [0, -8], className: 'nr-maplabel' })
                    .addTo(grup),
            );
            if (kuat) {
                const rel = r.publik.geometri.rel;
                const bagian = rel.type === 'MultiLineString' ? rel.coordinates : [rel.coordinates];
                bagian.forEach((c) => panahArah(c as [number, number][]).forEach((p) => p.addTo(grup)));
            }
        }
        // --- Rute mobil/motor: casing (gelap bila moda ini terpilih, putih bila pudar) + garis biru; panah hanya saat terpilih ---
        if (r?.pribadi) {
            const kuat = props.moda === 'mobil' || props.moda === 'motor';
            const tebal = kuat ? 6 : 3.5;
            L.geoJSON(r.pribadi.geometri, { pane: 'nrRute', interactive: false, style: { ...gaya.ruteMobil.casing, color: kuat ? gaya.gelapkan(gaya.ruteMobil.garis.color ?? '#2563eb') : '#ffffff', weight: tebal + 3, opacity: kuat ? 1 : 0.4 } }).addTo(g);
            L.geoJSON(r.pribadi.geometri, { pane: 'nrRute', interactive: false, style: { ...gaya.ruteMobil.garis, weight: tebal, opacity: kuat ? 1 : 0.4 } }).addTo(g);
            if (kuat) panahArah(r.pribadi.geometri.coordinates as [number, number][]).forEach((p) => p.addTo(g));
        }
        if (props.ruteA) titikAB(props.ruteA, 'A').addTo(g);
        if (props.ruteB) titikAB(props.ruteB, 'B').addTo(g);

        // Rute baru: paskan peta ke gabungan kotak batas rute + titik A/B (tanpa animasi).
        const m = peta.current;
        if (m && r && (r.pribadi || r.publik) && ruteTerpaskan.current !== r) {
            ruteTerpaskan.current = r;
            const b = L.latLngBounds([]);
            if (r.pribadi) b.extend(L.geoJSON(r.pribadi.geometri).getBounds());
            if (r.publik) b.extend(L.geoJSON(r.publik.geometri.rel).getBounds());
            if (props.ruteA) b.extend([props.ruteA.lat, props.ruteA.lng]);
            if (props.ruteB) b.extend([props.ruteB.lat, props.ruteB.lng]);
            if (b.isValid()) m.fitBounds(b, { ...padding(), animate: false });
        }
    }, [props.rute, props.moda, props.ruteA, props.ruteB, props.aktif?.mobilitas]);

    // [FR-07] Terbang ke lokasi (hasil pencarian, Top 3, lahan diimpor). Bereaksi hanya pada `kunci` baru.
    // `paskan` = zoom disesuaikan agar geometri muat; tanpa itu hanya pusat peta yang dipindah (zoom tetap).
    useEffect(() => {
        const m = peta.current;
        const t = props.terbangKe;
        if (!m || !t) return;
        if (t.geometri) {
            const b = L.geoJSON(t.geometri).getBounds();
            if (b.isValid()) {
                // Ruang kiri untuk panel di desktop (392 px), bawah untuk panel di ponsel dan bilah alat.
                if (t.paskan) m.fitBounds(b, ponsel() ? { paddingTopLeft: [16, 110], paddingBottomRight: [16, Math.round(window.innerHeight * 0.55) + 16], maxZoom: 19, animate: false } : { paddingTopLeft: [392, 80], paddingBottomRight: [80, 90], maxZoom: 19, animate: false });
                else m.setView(b.getCenter(), m.getZoom(), { animate: false });
            }
        } else if (t.titik) {
            m.setView([t.titik.lat, t.titik.lng], m.getZoom(), { animate: false });
        }
    }, [props.terbangKe?.kunci]);

    // Uji Lahan (FR-23): lapisan isi yang berganti halus; dibuat sekali bersama peta.
    const lapisan = useRef<LapisanKapasitas | null>(null);
    /** Label di atas tapak/taman hasil Uji Lahan, mis. "4 lantai · 32 unit"; null = tanpa label. */
    const labelIsi = (p: Record<string, unknown>): string | null => {
        if (p.jenis !== 'tapak' && p.jenis !== 'taman') return null;
        // Taman rumah tapak (dan taman kedua dst.) tidak membawa angka gedung: tanpa label.
        if (p.lantai == null || p.jumlah == null) return null;
        const satuan = String(p.satuan) === 'kamar' ? tr('kamar', 'rooms') : String(p.satuan) === 'rumah' ? (Number(p.jumlah) === 1 ? tr('rumah', 'house') : tr('rumah', 'houses')) : tr('unit', 'units');
        return `${p.lantai} ${tr('lantai', 'floors')} · ${p.jumlah} ${satuan}`;
    };

    // ----- [FR-23] Uji Lahan: alat gambar (GambarLahan.ts), zona (ZonaLahan.ts), akses (AksesLahan.ts) -----
    const alatZona = useRef<AlatZona | null>(null);
    const alatAkses = useRef<AlatAkses | null>(null);
    /** Teks dwibahasa untuk penanda gerbang/pintu (dibuat ulang tiap bahasa berganti). */
    const teksAkses = (): TeksAkses => ({
        label: { gerbang: tr('Gerbang', 'Gate'), pintu: tr('Pintu', 'Door') },
        hapus: tr('Hapus', 'Remove'),
    });
    /** Cincin zona bangunan dari hasil terakhir (tempat pintu menempel). */
    const cincinGedung = (): L.LatLng[][] =>
        (panggil.current.zonaLahan?.features ?? [])
            .filter((f) => f.properties.jenis === 'bangunan')
            .flatMap((f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates))
            .flatMap((poli) => poli.map((r) => r.slice(0, -1).map(([lng, lat]) => L.latLng(lat, lng))));
    // Catatan: `slice(0, -1)` membuang titik penutup cincin GeoJSON (sama dengan titik pertama).
    /** Teks dwibahasa untuk label zona (dibuat ulang tiap bahasa berganti). */
    const teksZona = (): TeksZona => ({
        label: { bangunan: tr('Gedung', 'Building'), parkir: tr('Parkir', 'Parking'), taman: tr('Taman', 'Park'), larangan: tr('Larangan bangun', 'No-build'), kolam: tr('Kolam', 'Pool') },
        otomatis: tr('Larangan (banjir)', 'No-build (flood)'),
        hapus: tr('Hapus zona', 'Remove zone'),
    });

    // Uji Lahan (FR-23)
    // [FR-23] Membuat alat-alat Uji Lahan sekali (lazy) lalu memulai/menghentikan alat gambar saat mode atau kunci berganti.
    // Perubahan bentuk lahan dikirim ke Peta.tsx (onLahanBerubah -> setGeomLahan) yang lalu memicu [API] POST /api/lahan; hasilnya
    // kembali sebagai props.kapasitasLahan/zonaLahan/aksesServer.
    useEffect(() => {
        const m = peta.current;
        if (!m) return;
        if (!alatAkses.current) {
            alatAkses.current = new AlatAkses(m, (a, tarik) => panggil.current.onAksesBerubah?.(a, tarik), teksAkses());
        }
        if (!alatZona.current) {
            alatZona.current = new AlatZona(
                m,
                (zona, tarik) => panggil.current.onZonaBerubah?.(zona, tarik),
                (id, cincin) => lapisan.current?.saringZona(id, cincin),
                teksZona(),
                (uid) => panggil.current.onPilihZona?.(uid),
            );
        }
        if (!lapisan.current && grupKapasitas.current) lapisan.current = new LapisanKapasitas(m, grupKapasitas.current, labelIsi);
        if (!alat.current) {
            // Argumen AlatLahan: peta, saat bentuk berubah, saat titik sedang ditarik, saat mentok batas 20 ha,
            // saat mode kotak->poligon, saat lahan diputar.
            alat.current = new AlatLahan(
                m,
                (g, tarik) => {
                    // Batas lahan terbaru: isi dipotong ke batas ini dan unit/kavling di luar batas langsung memudar.
                    lapisan.current?.saring(g ? g.coordinates[0].slice(0, -1).map(([lng, lat]) => L.latLng(lat, lng)) : null);
                    panggil.current.onLahanBerubah?.(g, tarik);
                },
                (titik) => lapisan.current?.saring(titik),
                () => panggil.current.onLahanBatas?.(),
                (mode) => {
                    kunciAlat.current = panggil.current.alatLahan?.kunci ?? null;
                    panggil.current.onLahanMode?.(mode);
                },
                (g, derajat, pusat) => {
                    lapisan.current?.saring(g.coordinates[0].slice(0, -1).map(([lng, lat]) => L.latLng(lat, lng)));
                    panggil.current.onLahanPutar?.(g, derajat, pusat);
                },
            );
            // Klik ruang tangga/lift di dalam lahan: keterangan singkat apa ruang itu.
            alat.current.setPeriksaIsi({
                cari: (ll) => lapisan.current?.cariIsi(ll) ?? null,
                buka: (ll) => {
                    const p = lapisan.current?.cariIsi(ll)?.prop;
                    if (p) L.popup({ className: 'nr-popup-leaflet', autoPan: false, minWidth: 220, maxWidth: 300 }).setLatLng(ll).setContent(popupInti(p, lapisan.current?.adaLift() ?? false)).openOn(m);
                },
                geser: (id, titik) => panggil.current.onIntiDigeser?.(id, titik),
            });
        }
        // Kotak yang berubah menjadi poligon dari peta: panel ikut berganti mode, alat tidak perlu dimulai ulang.
        if (props.alatLahan && props.alatLahan.kunci === kunciAlat.current && alat.current.modeSekarang === props.alatLahan.mode) return;
        // Mulai ulang alat gambar (atau matikan bila alatLahan null); lahanAwal memulihkan bentuk lama, bukan kotak baru.
        kunciAlat.current = props.alatLahan?.kunci ?? null;
        alat.current.mulai(props.alatLahan?.mode ?? null, props.alatLahan ? props.lahanAwal : null);
        if (!props.alatLahan) {
            alatZona.current?.kosongkan();
            alatAkses.current?.kosongkan();
        }
    }, [props.alatLahan?.mode, props.alatLahan?.kunci]);

    // Zona: tampil hanya bila lahan sudah punya hasil; pegangan zona pengguna tetap di tempat yang ditarik.
    useEffect(() => {
        const z = alatZona.current;
        if (!z) return;
        z.setTeks(teksZona());
        if (!props.alatLahan || !props.zonaLahan) z.kosongkan();
        else z.tampilkan(props.zonaLahan, props.zonaManual ?? null);
    }, [props.zonaLahan, props.zonaManual, props.alatLahan, props.bahasa]);

    // Tombol "tambah zona" di panel: satu zona baru di tengah lahan (bereaksi pada kunci baru).
    useEffect(() => {
        if (props.tambahZona && alat.current) alatZona.current?.tambah(props.tambahZona.jenis, alat.current.titikSekarang(), props.tambahZona.geometri);
    }, [props.tambahZona?.kunci]);

    // Gerbang & pintu: tampil bila lahan sudah punya hasil; posisi dari server (sudah menempel tepi) bila ada.
    useEffect(() => {
        const a = alatAkses.current;
        if (!a) return;
        a.setTeks(teksAkses());
        a.setLebarBawaan(props.lebarGerbang ?? 6);
        if (!props.alatLahan || !props.zonaLahan) a.kosongkan();
        else a.tampilkan(props.akses ?? [], props.aksesServer, alat.current?.titikSekarang() ?? [], cincinGedung());
    }, [props.akses, props.aksesServer, props.zonaLahan, props.alatLahan, props.bahasa, props.lebarGerbang]);

    // Tombol "tambah gerbang/pintu": pintu ditempelkan ke tepi gedung (cincinGedung), gerbang ke batas lahan.
    useEffect(() => {
        if (props.tambahAkses && alat.current) alatAkses.current?.tambah(props.tambahAkses.jenis, alat.current.titikSekarang(), cincinGedung());
    }, [props.tambahAkses?.kunci]);

    // Tombol Selesai: tutup poligon yang sedang digambar.
    useEffect(() => {
        if (props.selesaiLahan) alat.current?.selesai();
    }, [props.selesaiLahan]);

    // Undo/redo: pulihkan bentuk lahan tanpa memicu onLahanBerubah.
    useEffect(() => {
        if (props.pulihLahan) alat.current?.pulihkan(props.pulihLahan.geom);
    }, [props.pulihLahan?.kunci]);

    // Panel layer: kunci lahan, sorot zona terpilih, sembunyikan isi hasil.
    useEffect(() => {
        alat.current?.kunci(!!props.kunciLahan);
    }, [props.kunciLahan, props.alatLahan?.kunci]);

    useEffect(() => {
        alatZona.current?.sorot(props.zonaDipilih ?? null);
    }, [props.zonaDipilih]);

    // Array digabung jadi string supaya useEffect hanya jalan bila ISI daftar sembunyi berubah (bukan tiap array baru).
    const kunciSembunyi = `${(props.isiSembunyi ?? []).join(',')}|${(props.zonaSembunyi ?? []).join(',')}`;
    useEffect(() => {
        lapisan.current?.setSembunyi(props.isiSembunyi ?? [], props.zonaSembunyi ?? []);
    }, [kunciSembunyi, props.kapasitasLahan]);

    // [FR-23] Hasil kapasitas baru dari POST /api/lahan (kavling, jalan, tapak): lapisan isi diperbarui dengan transisi halus.
    useEffect(() => {
        const l = lapisan.current;
        if (!l) return;
        l.setLabel(labelIsi);
        l.perbarui(props.kapasitasLahan);
        // Hasil baru sudah memuat zona terbaru: lepas penyamaran per zona, kecuali zona masih ditarik.
        if (!alatZona.current?.ditarik) l.saringZona(null);
    }, [props.kapasitasLahan, props.bahasa]);

    // data-tur="peta" = jangkar langkah tur Panduan.tsx (target 'peta').
    return <div ref={wadah} data-tur="peta" className={props.className} role="region" aria-label="Peta Jabodetabek, klik untuk melihat detail lokasi" />;
}

// ===== [BAGIAN] Helper layer: grupDiLayar, grupZoom, popupInti, pasangPopup =====

// Ikon rambu PNG (public/images/peta/) untuk gerbang tol, halte bus, dan halte BRT TransJakarta.
const IKON_TOL = L.icon({ iconUrl: '/images/peta/tol.png', iconSize: [15, 19], className: 'nr-rambu' });
const IKON_HALTE = L.icon({ iconUrl: '/images/peta/halte.png', iconSize: [14, 18], className: 'nr-rambu' });
const IKON_BRT = L.icon({ iconUrl: '/images/peta/halte-brt.png', iconSize: [16, 20], className: 'nr-rambu' });

/**
 * Grup marker yang hanya membuat marker untuk titik DI DALAM layar (+30% tepi) dan hanya bila zoom >= minZoom.
 * Dipakai untuk ribuan halte: marker DOM sebanyak itu sekaligus akan membuat Leaflet lambat.
 * Dihitung ulang tiap `moveend`; listener dilepas saat grup dikeluarkan dari peta.
 */
function grupDiLayar(fitur: Feature[], minZoom: number, buat: (f: Feature, ll: L.LatLng) => L.Marker, popup: (f: Feature, l: L.Layer) => void): L.LayerGroup {
    const g = L.layerGroup();
    const titik = fitur
        .filter((f) => f.geometry?.type === 'Point')
        .map((f) => ({ f, ll: L.latLng((f.geometry as Point).coordinates[1], (f.geometry as Point).coordinates[0]) }));
    let peta: L.Map | null = null;
    const atur = () => {
        if (!peta) return;
        g.clearLayers();
        if (peta.getZoom() < minZoom) return;
        const b = peta.getBounds().pad(0.3);
        for (const { f, ll } of titik) {
            if (!b.contains(ll)) continue;
            const m = buat(f, ll);
            popup(f, m);
            g.addLayer(m);
        }
    };
    g.on('add', (e) => {
        peta = (e.target as unknown as { _map: L.Map })._map;
        peta.on('moveend', atur);
        atur();
    });
    g.on('remove', () => {
        peta?.off('moveend', atur);
        peta = null;
    });
    return g;
}

/**
 * Grup yang menampilkan `isi` hanya bila zoom >= minZoom (mis. POI dan titik akses baru muncul saat zoom dekat).
 * Dicek ulang tiap `zoomend`.
 */
function grupZoom(isi: L.Layer, minZoom: number): L.LayerGroup {
    const g = L.layerGroup();
    let peta: L.Map | null = null;
    const atur = () => {
        if (!peta) return;
        if (peta.getZoom() >= minZoom) {
            if (!g.hasLayer(isi)) g.addLayer(isi);
        } else g.removeLayer(isi);
    };
    g.on('add', (e) => {
        peta = (e.target as unknown as { _map: L.Map })._map;
        peta.on('zoomend', atur);
        atur();
    });
    g.on('remove', () => {
        // KEMUNGKINAN BUG (tidak diperbaiki, hanya dicatat): yang dilepas listener 'remove', padahal yang dipasang
        // 'zoomend'. Listener zoomend lama tertinggal di peta tiap layer digambar ulang (kebocoran kecil); dampaknya
        // tidak terlihat karena `peta` diset null sehingga `atur` langsung keluar. Seharusnya off('zoomend', atur).
        peta?.off('remove', atur);
        peta = null;
    });
    return g;
}

/**
 * Keterangan ruang inti Uji Lahan yang diklik (lift + tangga, tangga, ruang servis). `apartemen` = hasil punya inti lift, jadi
 * tangga tambahannya tangga darurat dan satuannya unit; selain itu kos (tangga, kamar). Dibangun lewat textContent (tanpa HTML).
 */
function popupInti(p: Record<string, unknown>, apartemen: boolean): HTMLElement {
    // [FR-23] Isi popup ditentukan p.fungsi: 'lift' | 'tangga' | 'servis' | lainnya. `slot` = jumlah slot unit/kamar
    // per lantai yang dipakai inti ini (tidak dihitung sebagai unit/kamar).
    const slot = Number(p.slot ?? 0);
    const satuan = apartemen ? tr('unit', 'unit') : tr('kamar', 'room');
    const pakai = slot > 0 ? tr(` Memakai ${slot} slot ${satuan} per lantai; slot ini tidak dihitung sebagai ${satuan}.`, ` Uses ${slot} ${satuan} slot${slot > 1 ? 's' : ''} per floor, not counted as ${satuan}s.`) : '';
    const [judul, isi] =
        p.fungsi === 'lift'
            ? [tr('Lift + tangga', 'Lift + stairs'), tr('Ruang lift dan tangga dari lantai dasar sampai atap, di dekat lobi atau pintu masuk.', 'Lift and stair core from the ground floor to the roof, near the lobby or entrance.') + pakai]
            : p.fungsi === 'tangga'
              ? [apartemen ? tr('Tangga darurat', 'Emergency stairs') : tr('Tangga', 'Stairs'), tr('Tangga dari lantai dasar sampai atap. Tangga ditambah sampai tiap unit paling jauh 20 m dari tangga terdekat.', 'Stairs from the ground floor to the roof, added until every unit is within 20 m of one.') + pakai]
              : p.fungsi === 'servis'
                ? [tr('Ruang servis', 'Service space'), tr('Sisa ruang di tengah gedung untuk shaft dan utilitas; tetap bagian gedung.', 'Leftover space in the middle of the building for shafts and utilities; still part of the building.')]
                : [tr('Inti gedung', 'Building core'), tr('Ruang tangga/lift gedung.', 'Building stair/lift core.')];
    // Dibangun dengan textContent (bukan innerHTML) sehingga aman dari injeksi HTML.
    const akar = document.createElement('div');
    akar.className = 'nr-popup';
    akar.setAttribute('role', 'dialog');
    akar.setAttribute('aria-label', judul);
    const atas = document.createElement('div');
    atas.className = 'nr-eyebrow';
    atas.textContent = tr('Ruang inti gedung', 'Building core');
    const h = document.createElement('h3');
    h.className = 'nr-popup__title';
    h.textContent = judul;
    const teks = document.createElement('p');
    teks.className = 'nr-popup__body';
    teks.style.cssText = 'line-height: 1.6; margin: 6px 0 0;';
    teks.textContent = isi;
    akar.append(atas, h, teks);
    if (p.fungsi === 'lift' || p.fungsi === 'tangga') {
        const petunjuk = document.createElement('p');
        petunjuk.className = 'nr-popup__src';
        petunjuk.style.cssText = 'margin: 6px 0 0;';
        petunjuk.textContent = tr('Tahan lalu geser untuk memindahkan.', 'Press and drag to move it.');
        akar.append(petunjuk);
    }
    return akar;
}

/**
 * Popup kartu PopupPeta (8.16); klik saat mode rute diteruskan ke peta.
 * @param isi [jenis, judul, isi, sumber] dari isiPeta.ts (isiPopupUmum / isiPopupRdtr), dirender lewat popupHtml.
 * Handler klik bawaan Leaflet (_openPopup) diganti handler sendiri supaya saat modeRuteAktif popup tidak dibuka.
 */
function pasangPopup(l: L.Layer, isi: IsiPopup, lebarMaks: number): void {
    (l as L.Path).bindPopup(() => popupHtml(...isi), {
        autoPan: false,
        closeButton: true,
        autoPanPaddingTopLeft: ponsel() ? L.point(16, 120) : PADDING_KIRI,
        autoPanPaddingBottomRight: ponsel() ? L.point(16, 90) : L.point(414, 90),
        minWidth: 240,
        maxWidth: lebarMaks,
        className: 'nr-popup-leaflet',
    });
    const path = l as L.Path & { _openPopup: L.LeafletEventHandlerFn };
    path.off('click', path._openPopup, path);
    path.on('click', (e: L.LeafletMouseEvent) => {
        if (modeRuteAktif) {
            // Path meneruskan klik ke peta sendiri; marker tidak, jadi diteruskan manual.
            if (l instanceof L.Marker) (l as L.Marker & { _map?: L.Map })._map?.fire('click', e);
            return;
        }
        L.DomEvent.stop(e);
        path.openPopup(e.latlng);
    });
}

// ===== [BAGIAN] gambarLayer: gaya tiap layer =====

/**
 * [FR-03] Mengubah GeoJSON satu layer (dari GET /api/layers/{key}) menjadi grup Leaflet bergaya (warna dari gaya.ts).
 * @param k     kunci layer: historis_risiko, kualitas_udara, ekosistem, inklusivitas, mobilitas, mesin_waktu, rdtr.
 * @param tahun [FR-04] tahun Mesin Waktu (hanya dipakai layer mesin_waktu).
 * @returns LayerGroup yang belum ditambahkan ke peta (pemanggil memanggil .addTo(m)).
 * Setiap fitur mendapat popup (pasangPopup); pembedaan sub-jenis memakai properti `jenis` dari server.
 */
function gambarLayer(k: LayerKey, fc: FeatureCollection, tahun: number): L.LayerGroup {
    const g = L.layerGroup();
    // Renderer kanvas (bukan SVG) untuk poligon dan titik bervolume besar: jauh lebih ringan; padding 0,3 = gambar 30% di luar layar.
    const kanvas = L.canvas({ pane: 'nrTitik', padding: 0.3 });
    const diKanvas = { renderer: L.canvas({ pane: 'nrPoligon', padding: 0.3 }) } as L.GeoJSONOptions;
    
    const popup = (f: Feature, l: L.Layer) => pasangPopup(l, isiPopupUmum((f.properties ?? {}) as Record<string, any>), 300);

    // [FR-03] Historis & Risiko: zona bahaya banjir InaRISK berwarna per `tingkat`, plus poligon genangan BNPB.
    if (k === 'historis_risiko') {
        L.geoJSON(fc, {
            pane: 'nrPoligon',
            ...diKanvas,
            style: (f) => (f?.properties?.jenis === 'genangan' ? gaya.genangan : gaya.banjirTingkat(Number(f?.properties?.tingkat))),
            onEachFeature: popup,
        }).addTo(g);
    } else if (k === 'kualitas_udara') {
        // [FR-03] Kualitas Udara (T-057): poligon kelurahan berwarna menurut kelas PM2.5 relatif.
        L.geoJSON(fc, {
            pane: 'nrPoligon',
            ...diKanvas,
            style: (f) => gaya.udaraKelas(f?.properties?.kategori),
            onEachFeature: popup,
        }).addTo(g);
    } else if (k === 'ekosistem') {
        // [FR-03] Ekosistem Mikro & Gaya Hidup: poligon RTH selalu tampil; titik POI hanya pada zoom >= 14.
        L.geoJSON(fc, {
            pane: 'nrPoligon',
            ...diKanvas,
            filter: (f) => f.properties?.jenis === 'rth',
            style: gaya.rth,
            onEachFeature: popup,
        }).addTo(g);
        grupZoom(
            L.geoJSON(fc, {
                pane: 'nrTitik',
                filter: (f) => f.properties?.jenis === 'poi',
                pointToLayer: (f, ll) => L.circleMarker(ll, {
                    pane: 'nrTitik',
                    renderer: kanvas,
                    radius: 5,
                    color: '#fff',
                    weight: 2,
                    fillColor: warnaEkosistem(f),
                    fillOpacity: 0.9,
                }),
                onEachFeature: popup,
            }),
            14,
        ).addTo(g);
    } else if (k === 'inklusivitas') {
        // [FR-03] Inklusivitas: garis trotoar; titik fasilitas akses (biru langit) pada zoom >= 13.
        L.geoJSON(fc, {
            pane: 'nrGaris',
            filter: (f) => f.properties?.jenis === 'trotoar',
            style: gaya.trotoar,
            onEachFeature: popup,
        }).addTo(g);
        grupZoom(
            L.geoJSON(fc, {
                pane: 'nrTitik',
                filter: (f) => f.properties?.jenis === 'akses',
                pointToLayer: (_f, ll) => L.circleMarker(ll, { pane: 'nrTitik', renderer: kanvas, radius: 5, color: '#fff', weight: 2, fillColor: '#0ea5e9', fillOpacity: 1 }),
                onEachFeature: popup,
            }),
            13,
        ).addTo(g);
    } else if (k === 'mobilitas') {
        // [FR-03] Mobilitas & Transit, digambar berlapis menurut `jenis`:
        //   ganjil_genap (poligon merah, zoom >= 13), brt & bus (garis warna koridor/operator), krl/mrt/lrt (casing + warna lin),
        //   halte (ikon, hanya yang di layar, zoom >= 15), tol (ikon, zoom >= 13), stasiun (lingkaran + label nama permanen).
        grupZoom(
            L.geoJSON({ type: 'FeatureCollection', features: fc.features.filter((f) => f.properties?.jenis === 'ganjil_genap') } as FeatureCollection, {
                pane: 'nrPoligon',
                ...diKanvas,
                style: { color: '#9f1239', weight: 1, opacity: 0.7, fillColor: '#9f1239', fillOpacity: 0.45 },
                onEachFeature: popup,
            }),
            13,
        ).addTo(g);
        L.geoJSON({ type: 'FeatureCollection', features: fc.features.filter((f) => f.properties?.jenis === 'brt') } as FeatureCollection, {
            pane: 'nrGaris',
            ...diKanvas,
            style: (f) => ({ color: f?.properties?.warna ?? '#0f1b3d', weight: 3, opacity: 0.85 }),
            onEachFeature: popup,
        } as L.GeoJSONOptions).addTo(g);
        // Bus kota Bodetabek (T-046): rute eksisting tak putus, warna per operator.
        L.geoJSON({ type: 'FeatureCollection', features: fc.features.filter((f) => f.properties?.jenis === 'bus') } as FeatureCollection, {
            pane: 'nrGaris',
            ...diKanvas,
            style: (f) => ({ color: f?.properties?.warna ?? '#0d9488', weight: 3, opacity: 0.85 }),
            onEachFeature: popup,
        } as L.GeoJSONOptions).addTo(g);
        // Semua rute eksisting (KRL, MRT, LRT) digambar tak putus; garis putus-putus hanya untuk proyek masa depan (T-059).
        const garis = fc.features.filter((f) => ['krl', 'mrt', 'lrt'].includes(f.properties?.jenis));
        L.geoJSON({ type: 'FeatureCollection', features: garis } as FeatureCollection, { pane: 'nrGaris', style: gaya.casing, interactive: false }).addTo(g);
        L.geoJSON({ type: 'FeatureCollection', features: garis } as FeatureCollection, {
            pane: 'nrGaris',
            style: (f) => {
                const j = f?.properties?.jenis;
                if (j === 'mrt') return { color: gaya.warna.mrt(), weight: 5, opacity: 1 };
                if (j === 'lrt') return { color: gaya.warna.lrtLin(f?.properties?.lin ?? ''), weight: 5, opacity: 1 };
                return { color: gaya.warna.krl(f?.properties?.lin ?? 'lain'), weight: 4, opacity: 1 };
            },
            onEachFeature: popup,
        }).addTo(g);
        grupDiLayar(
            fc.features.filter((f) => f.properties?.jenis === 'halte'),
            15,
            (f, ll) => L.marker(ll, { pane: 'nrTitik', icon: f.properties?.brt ? IKON_BRT : IKON_HALTE }),
            popup,
        ).addTo(g);
        grupZoom(
            L.geoJSON({ type: 'FeatureCollection', features: fc.features.filter((f) => f.properties?.jenis === 'tol') } as FeatureCollection, {
                pane: 'nrTitik',
                pointToLayer: (_f, ll) => L.marker(ll, { pane: 'nrTitik', icon: IKON_TOL }),
                onEachFeature: popup,
            }),
            13,
        ).addTo(g);
        L.geoJSON({ type: 'FeatureCollection', features: fc.features.filter((f) => f.properties?.jenis === 'stasiun') } as FeatureCollection, {
            pane: 'nrStasiun',
            pointToLayer: (f, ll) =>
                L.circleMarker(ll, { pane: 'nrStasiun', radius: 6, color: '#0f1b3d', weight: 2.5, fillColor: '#fbf9f6', fillOpacity: 1 }).bindTooltip(String(f.properties?.nama ?? ''), {
                    permanent: true,
                    direction: 'top',
                    offset: [0, -8],
                    className: 'nr-maplabel nr-label-stasiun',
                }),
            onEachFeature: popup,
        }).addTo(g);
    } else if (k === 'mesin_waktu') {
        // [FR-03][FR-04] Mesin Waktu: proyek infrastruktur rencana. Fitur tampil bila belum punya tahun
        // atau tahun selesainya <= tahun slider.
        L.geoJSON(fc, {
            pane: 'nrGaris',
            filter: (f) => !f.properties?.tahun || f.properties.tahun <= tahun,
            style: (f) => gaya.mesinWaktu(f?.properties),
            // Stasiun rencana JUTPI3: lingkaran putih bertepi warna proyek, nama saat disorot.
            pointToLayer: (f, ll) =>
                L.circleMarker(ll, { pane: 'nrStasiun', radius: 5, color: gaya.mesinWaktu(f.properties).color, weight: 2.5, fillColor: '#fbf9f6', fillOpacity: 1 }).bindTooltip(
                    String(f.properties?.nama ?? ''),
                    { direction: 'top', offset: [0, -6], className: 'nr-maplabel nr-label-stasiun' },
                ),
            onEachFeature: popup,
        }).addTo(g);
    } else if (k === 'rdtr') {
        // [DATA] Zona RDTR (DKI 2022): nama zona diambil dari kolom yang tersedia, karena sumber berbeda memakai
        // nama kolom berbeda (NAMOBJ, NAMZON_1, ZONA, peruntukan).
        L.geoJSON(fc, {
            pane: 'nrPoligon',
            ...diKanvas,
            style: (f) => gaya.gayaRdtr(f?.properties?.NAMOBJ ?? f?.properties?.NAMZON_1 ?? f?.properties?.ZONA ?? f?.properties?.peruntukan),
            onEachFeature: (f, l) => pasangPopup(l, isiPopupRdtr((f.properties ?? {}) as Record<string, any>), 300),
        }).addTo(g);
    }
    return g;
}

export { BATAS_DATA };