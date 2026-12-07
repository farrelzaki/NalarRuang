/**
 * Alat gambar lahan untuk Uji Lahan (FR-23). Hanya Leaflet, tanpa plugin (CLAUDE.md: jangan menambah dependensi).
 *
 * - Kotak: kotak awal muncul di tengah layar; tarik pegangan sudut untuk mengubah ukuran (seperti TestFit),
 *   tarik pegangan tengah untuk memindahkan.
 * - Poligon: klik sudut-sudut lahan, klik titik pertama (atau tombol Selesai) untuk menutup. Setelah tertutup,
 *   titik sudut bisa digeser dan titik tengah sisi bisa ditarik untuk menambah sudut baru.
 *
 * Hasil dikirim sebagai GeoJSON Polygon [lng, lat] (konversi koordinat hanya di folder Map/).
 *
 * [FR-23] Uji Lahan: menggambar batas lahan dan menampilkan isi hasil hitung kapasitas di peta.
 * Pemakai: Map/PetaExplorer.tsx (satu-satunya yang membuat AlatLahan dan LapisanKapasitas; Uji Lahan hanya di mesin Leaflet).
 * [ALUR] Pengguna menggambar/menarik lahan -> AlatLahan.kirim() -> onUbah (PetaExplorer -> props.onLahanBerubah di Pages/Peta.tsx)
 *        -> state geomLahan -> POST /api/lahan (api.lahan di lib/api.ts) -> LahanController -> KapasitasLahan (server)
 *        -> respons `geometri_kapasitas` -> props.kapasitasLahan -> LapisanKapasitas.perbarui() menggambar unit/jalan/taman.
 *
 * Isi berkas:
 * - ikonPegangan()            : ikon divIcon untuk pegangan sudut, tengah sisi, geser, putar, titik awal.
 * - class AlatLahan           : penyunting batas lahan (mode kotak/poligon, tarik sudut, sisip/hapus titik, geser, putar,
 *                               tahan-geser lift/tangga). Batas ukuran maksimum dicek lewat lib/batasLahan.ts.
 * - gayaIsi(), WARNA_UNIT     : warna tiap jenis isi hasil (unit, jalan, taman, parkir, inti, kolam, ...).
 * - titikDalam/ukur/didalam   : geometri bantu (titik dalam poligon, pusat & luas kira-kira dalam meter).
 * - class LapisanKapasitas    : lapisan isi hasil server yang berganti halus (animasi muncul/hilang, potong ke batas lahan).
 */
import L from 'leaflet';
import type { FeatureCollection, Geometry, Polygon, Position } from 'geojson';
import { batasiKotak, batasiTitik, bolehTambahTitik, hapusTitik, skalaKotakAwal, titikTerdekatRuas } from '@/lib/batasLahan';
import { arahKe, pusatTitik, putarTitik, sudutPutar, type TitikLL } from '@/lib/putar';
import { WARNA_INTI } from '@/lib/ekstrusi3d';

/** Cara menggambar lahan: 'kotak' (persegi panjang tegak utara, ditarik dari sudut) atau 'poligon' (klik sudut satu per satu). */
export type ModeLahan = 'kotak' | 'poligon';

/** Warna oranye garis dan isi tipis batas lahan. */
const WARNA = '#e4572e';

const gayaLahan: L.PathOptions = { color: WARNA, weight: 2.5, fillColor: WARNA, fillOpacity: 0.08, dashArray: undefined };
const gayaDraf: L.PolylineOptions = { color: WARNA, weight: 2, dashArray: '6 6', interactive: false };

const IKON_PUTAR =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>';

/**
 * Ikon pegangan lahan. Ukuran: geser/putar 28 px, titik tengah sisi 12 px, sudut/awal 16 px.
 * 'awal' = titik pertama poligon yang belum tertutup (diklik untuk menutup). Tampilan diatur CSS lewat kelas nr-lahan-pegangan--*.
 */
function ikonPegangan(jenis: 'sudut' | 'tengah' | 'geser' | 'putar' | 'awal'): L.DivIcon {
    const ukuran = jenis === 'geser' || jenis === 'putar' ? 28 : jenis === 'tengah' ? 12 : 16;
    if (jenis === 'putar') {
        // Di kanan pegangan geser, sama-sama di luar tepi atas lahan.
        return L.divIcon({ className: 'nr-lahan-pegangan nr-lahan-pegangan--putar', iconSize: [ukuran, ukuran], iconAnchor: [ukuran / 2 - 36, ukuran / 2 + 26], html: IKON_PUTAR });
    }
    return L.divIcon({
        className: `nr-lahan-pegangan nr-lahan-pegangan--${jenis}`,
        iconSize: [ukuran, ukuran],
        // Pegangan geser duduk di luar lahan, kira-kira 26 px di atas tepi atasnya (titiknya = tengah tepi atas), jadi tidak menutupi isi.
        iconAnchor: jenis === 'geser' ? [ukuran / 2, ukuran / 2 + 26] : [ukuran / 2, ukuran / 2],
        html: jenis === 'geser'
            ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3"/></svg>'
            : '',
    });
}

// ===== [BAGIAN] AlatLahan: penyunting batas lahan =====

/**
 * [FR-23] Penyunting batas lahan Uji Lahan di peta Leaflet. Dibuat sekali oleh PetaExplorer, lalu dikendalikan lewat
 * mulai() / pulihkan() / kunci() / selesai() sesuai props dari Pages/Peta.tsx.
 * Semua perubahan bentuk keluar lewat onUbah sebagai GeoJSON Polygon [lng, lat] (7 desimal, cincin tertutup).
 */
export class AlatLahan {
    private peta: L.Map;
    private grup: L.LayerGroup;
    private onUbah: (g: Polygon | null, tarik?: boolean) => void;
    private onTarik?: (titik: L.LatLng[], kotak: boolean) => void;
    private onBatas?: () => void;
    /** Kotak berubah menjadi poligon (titik ditambah/dihapus); panel ikut menampilkan mode Poligon. */
    private onMode?: (mode: ModeLahan) => void;
    /** Seluruh lahan selesai diputar (zona dan akses diputar oleh pemanggil, satu langkah undo). */
    private onPutar?: (g: Polygon, derajat: number, pusat: TitikLL) => void;
    /** Waktu (performance.now) kiriman terakhir selama ditarik; dipakai untuk throttle 100 ms. */
    private terakhirKirim = 0;
    /** Waktu notifikasi batas ukuran terakhir; dipakai agar notifikasi paling sering tiap 2,5 detik. */
    private terakhirBatas = 0;
    /** Lahan terkunci: bentuknya digambar tanpa pegangan dan tidak bisa diubah dari peta. */
    private terkunci = false;
    /** True selama sudut, titik tengah, atau pegangan geser sedang ditarik. */
    ditarik = false;
    /** Mode aktif; null = alat mati. */
    private mode: ModeLahan | null = null;
    /** Titik sudut lahan (tanpa titik penutup); urutan = urutan cincin. */
    private titik: L.LatLng[] = [];
    /** True bila poligon sudah tertutup (kotak selalu tertutup); baru dikirim ke server setelah tertutup. */
    private tertutup = false;
    private poligon: L.Polygon | null = null;
    /** Pemeriksa isi di bawah kursor: lahan menutupi isi, jadi klik/tahan pada lahan diteruskan ke sini (keterangan dan geser tangga/lift). */
    private periksaIsi: PeriksaIsi | null = null;
    /** Klik yang menyusul akhir geseran inti diabaikan (bukan klik untuk popup). */
    private abaikanKlik = false;
    /** Garis putus-putus pratinjau poligon yang sedang digambar (mengikuti kursor). */
    private draf: L.Polyline | null = null;
    /** Semua marker pegangan. Indeks 0..n-1 = sudut (dipakai perbaruiPosisi), sisanya tengah sisi, geser, putar. */
    private pegangan: L.Marker[] = [];
    /** Status zoom klik-ganda peta sebelum alat aktif; dimatikan selama menggambar (klik ganda dipakai hapus titik) lalu dipulihkan. */
    private zoomGandaAwal = true;

    /**
     * onUbah: lahan berubah (tarik = true selama masih ditarik, dikirim paling sering tiap 100 ms).
     * onTarik: dipanggil tiap gerakan tarik, untuk memotong dan memudarkan isi kapasitas tanpa menunggu server.
     * onBatas: bentuk lahan tertahan di batas ukuran maksimum (paling sering sekali tiap 2,5 detik), untuk notifikasi.
     * onMode: kotak berubah menjadi poligon dari peta. onPutar: lahan selesai diputar (derajat + poros), diproses Peta.tsx.
     * Konstruktor menambah grup layer ke peta; klik/gerak di-bind supaya bisa dilepas lagi dengan peta.off().
     */
    constructor(
        peta: L.Map,
        onUbah: (g: Polygon | null, tarik?: boolean) => void,
        onTarik?: (titik: L.LatLng[], kotak: boolean) => void,
        onBatas?: () => void,
        onMode?: (mode: ModeLahan) => void,
        onPutar?: (g: Polygon, derajat: number, pusat: TitikLL) => void,
    ) {
        this.onPutar = onPutar;
        this.peta = peta;
        this.onUbah = onUbah;
        this.onTarik = onTarik;
        this.onBatas = onBatas;
        this.onMode = onMode;
        this.grup = L.layerGroup().addTo(peta);
        this.klik = this.klik.bind(this);
        this.gerak = this.gerak.bind(this);
    }

    /** Pasang pemeriksa isi untuk klik di dalam lahan (keterangan tangga/lift). null = lepas. */
    setPeriksaIsi(p: PeriksaIsi | null): void {
        this.periksaIsi = p;
    }

    /**
     * Tahan lalu geser lift/tangga: bayangan kotak (bentuk sama) mengikuti kursor; saat dilepas `geser(id, pusat baru)` dipanggil
     * dan server menaruh inti di slot unit terdekat. Geser peta dimatikan selama menahan. Gerak < 4 px dianggap klik (popup).
     */
    private tekanIsi = (ev: PointerEvent): void => {
        if (ev.button !== 0 || ev.shiftKey || !this.periksaIsi) return;
        const awal = this.peta.mouseEventToLatLng(ev);
        const kena = this.periksaIsi.cari(awal);
        const id = Number(kena?.prop.id);
        if (!kena || (kena.prop.fungsi !== 'lift' && kena.prop.fungsi !== 'tangga') || !Number.isFinite(id)) return;
        // Cegah seleksi teks halaman dan geser peta selama menahan inti (klik tetap dikirim browser).
        ev.stopPropagation();
        ev.preventDefault();
        const petaBisaGeser = this.peta.dragging.enabled();
        if (petaBisaGeser) this.peta.dragging.disable();
        const titikAwal = this.peta.mouseEventToContainerPoint(ev);
        const cincin = kena.latlngs;
        let bayangan: L.Polygon | null = null;
        let geser: [number, number] = [0, 0];
        const wadah = this.peta.getContainer();

        // Geseran dihitung dalam derajat (selisih lat/lng dari titik tekan); bayangan baru dibuat setelah kursor bergerak >= 4 px.
        const gerak = (e: PointerEvent) => {
            const ll = this.peta.mouseEventToLatLng(e);
            geser = [ll.lat - awal.lat, ll.lng - awal.lng];
            if (!bayangan) {
                if (this.peta.mouseEventToContainerPoint(e).distanceTo(titikAwal) < 4) return;
                this.peta.closePopup();
                wadah.classList.add('nr-geser-inti');
                bayangan = L.polygon(cincin, {
                    pane: 'nrSeleksi',
                    interactive: false,
                    color: '#1d2433',
                    weight: 1.5,
                    dashArray: '4 3',
                    fillColor: kena.prop.fungsi === 'lift' ? WARNA_INTI.lift : WARNA_INTI.tangga,
                    fillOpacity: 0.75,
                }).addTo(this.grup);
            }
            bayangan.setLatLngs(cincin.map((r) => r.map((p) => L.latLng(p.lat + geser[0], p.lng + geser[1]))));
        };
        // Dilepas: hitung pusat baru (rata-rata titik cincin luar + geseran) lalu laporkan ke pemanggil.
        // PetaExplorer meneruskannya ke onIntiDigeser di Peta.tsx -> dikirim ulang ke POST /api/lahan.
        const lepas = () => {
            document.removeEventListener('pointermove', gerak);
            document.removeEventListener('pointerup', lepas);
            document.removeEventListener('pointercancel', lepas);
            wadah.classList.remove('nr-geser-inti');
            if (petaBisaGeser) this.peta.dragging.enable();
            if (!bayangan) return;
            bayangan.remove();
            // Klik yang menyusul pointerup diabaikan, lalu bendera dilepas supaya klik berikutnya normal.
            this.abaikanKlik = true;
            setTimeout(() => (this.abaikanKlik = false), 60);
            const luar = cincin[0] ?? [];
            const n = Math.max(1, luar.length);
            const lat = luar.reduce((s, p) => s + p.lat, 0) / n + geser[0];
            const lng = luar.reduce((s, p) => s + p.lng, 0) / n + geser[1];
            this.periksaIsi?.geser(id, [lng, lat]);
        };
        document.addEventListener('pointermove', gerak);
        document.addEventListener('pointerup', lepas);
        document.addEventListener('pointercancel', lepas);
    };

    /**
     * Mulai mode baru dari awal. null = matikan alat dan hapus gambar.
     * `awal`: bentuk lahan yang sudah ada (peta dibuat ulang setelah tampilan 3D); dipulihkan tanpa memanggil `onUbah`,
     * jadi lahan di proyek tidak tertimpa kotak baru.
     */
    mulai(mode: ModeLahan | null, awal?: Polygon | null): void {
        this.bersihkan();
        this.mode = mode;
        const wadah = this.peta.getContainer();
        wadah.classList.toggle('nr-gambar-lahan', mode !== null);
        if (!mode) {
            this.onUbah(null);
            return;
        }
        this.zoomGandaAwal = this.peta.doubleClickZoom.enabled();
        this.peta.doubleClickZoom.disable();
        // Tiga jalan: pulihkan lahan yang ada (cincin >= 4 posisi = 3 titik + penutup), buat kotak awal, atau tunggu klik sudut poligon.
        if (awal && (awal.coordinates[0]?.length ?? 0) >= 4) {
            this.pulihkan(awal);
        } else if (mode === 'kotak') {
            this.kotakAwal();
        } else {
            this.peta.on('click', this.klik);
            this.peta.on('mousemove', this.gerak);
            wadah.classList.add('nr-gambar-lahan--titik');
        }
    }

    /** Kunci/buka lahan (layer "Lahan" di panel layer). Mengunci menghapus semua pegangan dari peta. */
    kunci(nilai: boolean): void {
        if (this.terkunci === nilai) return;
        this.terkunci = nilai;
        if (this.tertutup) this.gambar();
    }

    /** Tutup poligon yang sedang digambar (tombol Selesai di panel). */
    selesai(): void {
        if (this.mode === 'poligon' && !this.tertutup && this.titik.length >= 3) this.tutupPoligon();
    }

    /**
     * Pulihkan bentuk lahan dari luar (undo/redo). Tidak memanggil `onUbah`: pemanggil sudah memegang bentuk ini.
     * Isi di luar batas langsung dipotong lewat `onTarik`. Diabaikan bila alat sedang mati.
     */
    pulihkan(g: Polygon): void {
        if (!this.mode) return;
        const cincin = g.coordinates[0] ?? [];
        const titik = cincin.slice(0, -1).map(([lng, lat]) => L.latLng(lat, lng));
        if (titik.length < 3) return;
        // Bila poligon belum ditutup, hentikan penangkapan klik: bentuk yang dipulihkan sudah lengkap.
        this.peta.off('click', this.klik);
        this.peta.off('mousemove', this.gerak);
        this.peta.getContainer().classList.remove('nr-gambar-lahan--titik');
        this.titik = titik;
        this.tertutup = true;
        this.ditarik = false;
        this.gambar();
        this.onTarik?.(this.titik, this.mode === 'kotak');
    }

    /** Matikan alat dan lepas grup layernya dari peta. */
    hapus(): void {
        this.mulai(null);
        this.grup.remove();
    }

    // ---- Kotak ----

    /** Buat kotak awal di tengah layar lalu langsung kirim (server menghitung kapasitas tanpa menunggu pengguna menarik). */
    private kotakAwal(): void {
        const b = this.peta.getBounds();
        const pusat = b.getCenter();
        // Sekitar seperlima lebar layar, dengan rasio 4:3.
        // [RUMUS] dLng/dLat = setengah lebar/tinggi kotak dalam derajat. Setengah lebar = 1/10 layar (lebar penuh 1/5).
        // dLat dikali cos(lintang) supaya rasio 4:3 berlaku dalam meter, bukan dalam derajat.
        let dLng = (b.getEast() - b.getWest()) / 10;
        let dLat = dLng * 0.75 * Math.cos((pusat.lat * Math.PI) / 180);
        // Zoom jauh membuat seperlima layar jauh di atas batas ukuran: kecilkan supaya kotak awal selalu sah.
        const skala = skalaKotakAwal(dLng, dLat, pusat.lat);
        dLng *= skala;
        dLat *= skala;
        this.titik = [
            L.latLng(pusat.lat + dLat, pusat.lng - dLng),
            L.latLng(pusat.lat + dLat, pusat.lng + dLng),
            L.latLng(pusat.lat - dLat, pusat.lng + dLng),
            L.latLng(pusat.lat - dLat, pusat.lng - dLng),
        ];
        this.tertutup = true;
        this.gambar();
        this.kirim();
    }

    /** Sudut i ditarik: sudut seberangnya tetap, dua sudut lain mengikuti supaya tetap kotak. */
    private tarikSudutKotak(i: number, ll: L.LatLng): boolean {
        const seberang = this.titik[(i + 2) % 4];
        // Kotak yang melewati batas ukuran berhenti di batas (rasio tarikan tetap).
        const h = batasiKotak(seberang, ll);
        // Susun ulang 4 sudut searah jarum jam dari barat laut: [BL, TL, TG, BD]. Urutan tetap sama berapa pun arah tarikan.
        const utara = Math.max(h.titik.lat, seberang.lat);
        const selatan = Math.min(h.titik.lat, seberang.lat);
        const barat = Math.min(h.titik.lng, seberang.lng);
        const timur = Math.max(h.titik.lng, seberang.lng);
        this.titik = [L.latLng(utara, barat), L.latLng(utara, timur), L.latLng(selatan, timur), L.latLng(selatan, barat)];
        return h.terbatas;
    }

    /** Beri tahu bahwa bentuk tertahan di batas ukuran (dibatasi supaya notifikasi tidak menumpuk). */
    private kabarBatas(): void {
        const kini = performance.now();
        if (kini - this.terakhirBatas < 2500) return;
        this.terakhirBatas = kini;
        this.onBatas?.();
    }

    // ---- Poligon ----

    /** Klik peta saat menggambar poligon: tambah sudut, atau tutup bila klik dalam 14 px dari titik pertama. */
    private klik(e: L.LeafletMouseEvent): void {
        if (this.mode !== 'poligon' || this.tertutup) return;
        this.peta.closePopup();
        // Klik dekat titik pertama menutup poligon.
        if (this.titik.length >= 3) {
            const p0 = this.peta.latLngToContainerPoint(this.titik[0]);
            if (p0.distanceTo(e.containerPoint) < 14) {
                this.tutupPoligon();
                return;
            }
        }
        // Titik yang membuat poligon melewati batas ukuran ditolak.
        if (this.titik.length >= 2 && !bolehTambahTitik(this.titik, e.latlng)) {
            this.kabarBatas();
            return;
        }
        this.titik.push(e.latlng);
        this.gambar();
    }

    /** Gerak kursor saat menggambar poligon: garis draf dari titik-titik + kursor, kembali ke titik pertama bila sudah >= 2 titik. */
    private gerak(e: L.LeafletMouseEvent): void {
        if (this.mode !== 'poligon' || this.tertutup || !this.titik.length) return;
        const garis = [...this.titik, e.latlng];
        if (this.titik.length >= 2) garis.push(this.titik[0]);
        if (!this.draf) this.draf = L.polyline(garis, { ...gayaDraf, pane: 'nrSeleksi' }).addTo(this.grup);
        else this.draf.setLatLngs(garis);
    }

    /** Tutup poligon: berhenti menangkap klik peta, gambar pegangan, dan kirim lahan pertama kali. */
    private tutupPoligon(): void {
        this.tertutup = true;
        this.peta.off('click', this.klik);
        this.peta.off('mousemove', this.gerak);
        this.peta.getContainer().classList.remove('nr-gambar-lahan--titik');
        this.gambar();
        this.kirim();
    }

    // ---- Gambar & pegangan ----

    /**
     * Gambar ulang semuanya dari `this.titik`: poligon lahan (atau draf), pegangan sudut, titik tengah sisi,
     * pegangan geser, dan pegangan putar. Semua event tarik dipasang di sini. Urutan pegangan penting:
     * sudut lebih dulu supaya indeks pegangan[i] = titik[i] (dipakai perbaruiPosisi).
     */
    private gambar(): void {
        this.draf?.remove();
        this.draf = null;
        this.poligon?.remove();
        this.poligon = null;
        this.pegangan.forEach((m) => m.remove());
        this.pegangan = [];

        if (!this.titik.length) return;

        if (this.tertutup) {
            this.poligon = L.polygon(this.titik, { ...gayaLahan, pane: 'nrSeleksi', className: 'nr-lahan', bubblingMouseEvents: false }).addTo(this.grup);
            // Shift + klik di dekat sisi menyisipkan titik sudut baru di sisi itu (kotak ikut menjadi poligon).
            // Klik biasa di atas ruang tangga/lift membuka keterangannya; kursor jadi telunjuk di atasnya.
            this.poligon.on('click', (e) => {
                if (this.abaikanKlik) return;
                if ((e.originalEvent as MouseEvent).shiftKey) this.sisipTitik(e.latlng);
                else if (this.periksaIsi?.cari(e.latlng)) this.periksaIsi.buka(e.latlng);
                // Klik lahan tidak diteruskan ke peta, jadi popup yang terbuka ditutup di sini.
                else this.peta.closePopup();
            });
            // Tahan lalu geser lift/tangga (lihat tekanIsi); kursor tangan di atasnya.
            (this.poligon.getElement() as HTMLElement | undefined)?.addEventListener('pointerdown', this.tekanIsi);
            this.poligon.on('mousemove', (e) => {
                const fungsi = this.periksaIsi?.cari(e.latlng)?.prop.fungsi;
                const el = this.poligon?.getElement();
                el?.classList.toggle('nr-lahan--tunjuk', fungsi === 'servis');
                el?.classList.toggle('nr-lahan--pegang', fungsi === 'lift' || fungsi === 'tangga');
            });
            this.poligon.on('mouseout', () => this.poligon?.getElement()?.classList.remove('nr-lahan--tunjuk', 'nr-lahan--pegang'));
        } else if (this.titik.length >= 2) {
            this.draf = L.polyline(this.titik, { ...gayaDraf, pane: 'nrSeleksi' }).addTo(this.grup);
        }

        // Lahan terkunci: hanya garis batas, tanpa pegangan sudut, titik tengah, maupun pegangan geser.
        if (this.tertutup && this.terkunci) return;

        this.titik.forEach((ll, i) => {
            const awal = !this.tertutup && i === 0 && this.titik.length >= 3;
            const m = L.marker(ll, { icon: ikonPegangan(awal ? 'awal' : 'sudut'), draggable: this.tertutup, keyboard: false, zIndexOffset: 1000 }).addTo(this.grup);
            if (awal) m.on('click', () => this.tutupPoligon());
            if (this.tertutup) {
                // Klik ganda titik sudut menghapusnya (minimal 3 titik); kotak menjadi poligon.
                m.on('dblclick', (e) => {
                    L.DomEvent.stop(e);
                    const sisa = hapusTitik(this.titik, i);
                    if (!sisa) return;
                    this.jadiPoligon();
                    this.titik = sisa;
                    this.gambar();
                    this.kirim();
                });
                // Tarik sudut: kotak tetap persegi panjang (sudut seberang diam), poligon hanya menggeser satu titik.
                // Bila melewati batas ukuran, marker dikembalikan ke posisi terbatas dan notifikasi dikirim.
                m.on('drag', (e) => {
                    const penanda = e.target as L.Marker;
                    const baru = penanda.getLatLng();
                    if (this.mode === 'kotak') {
                        if (this.tarikSudutKotak(i, baru)) {
                            penanda.setLatLng(this.titik[i]);
                            this.kabarBatas();
                        }
                        this.perbaruiPosisi(i);
                    } else {
                        // Titik berhenti di batas ukuran maksimum alih-alih mengikuti kursor.
                        const h = batasiTitik(this.titik, i, baru);
                        this.titik[i] = L.latLng(h.titik.lat, h.titik.lng);
                        if (h.terbatas) {
                            penanda.setLatLng(this.titik[i]);
                            this.kabarBatas();
                        }
                        this.poligon?.setLatLngs(this.titik);
                        this.perbaruiPosisi(i);
                    }
                    this.saatTarik();
                });
                m.on('dragend', () => this.akhirTarik());
            }
            this.pegangan.push(m);
        });

        if (!this.tertutup) return;

        // Titik tengah tiap sisi: tarik untuk menambah titik sudut baru (kotak ikut menjadi poligon).
        {
            this.titik.forEach((a, i) => {
                const b = this.titik[(i + 1) % this.titik.length];
                const tengah = L.latLng((a.lat + b.lat) / 2, (a.lng + b.lng) / 2);
                const m = L.marker(tengah, { icon: ikonPegangan('tengah'), draggable: true, keyboard: false, zIndexOffset: 900 }).addTo(this.grup);
                // Mulai tarik: sisipkan titik baru di antara sudut i dan i+1, lalu titik itu yang mengikuti kursor.
                m.on('dragstart', () => {
                    this.jadiPoligon();
                    this.titik.splice(i + 1, 0, tengah);
                });
                m.on('drag', (e) => {
                    const penanda = e.target as L.Marker;
                    const h = batasiTitik(this.titik, i + 1, penanda.getLatLng());
                    this.titik[i + 1] = L.latLng(h.titik.lat, h.titik.lng);
                    if (h.terbatas) {
                        penanda.setLatLng(this.titik[i + 1]);
                        this.kabarBatas();
                    }
                    this.poligon?.setLatLngs(this.titik);
                    this.saatTarik();
                });
                m.on('dragend', () => this.akhirTarik());
                this.pegangan.push(m);
            });
        }

        // Pegangan untuk memindahkan seluruh lahan, di atas tepi atas lahan (bukan di tengah, supaya denah tidak tertutup).
        const pusat = this.titikGeser();
        let awalGeser = pusat;
        let titikAwal: L.LatLng[] = [];
        const geser = L.marker(pusat, { icon: ikonPegangan('geser'), draggable: true, keyboard: false, zIndexOffset: 1100, title: 'Geser lahan' }).addTo(this.grup);
        geser.on('dragstart', () => {
            awalGeser = geser.getLatLng();
            titikAwal = this.titik.map((t) => L.latLng(t.lat, t.lng));
        });
        // Geser: semua titik ditambah selisih lat/lng yang sama terhadap posisi saat mulai (bentuk tidak berubah).
        geser.on('drag', () => {
            const kini = geser.getLatLng();
            const dLat = kini.lat - awalGeser.lat;
            const dLng = kini.lng - awalGeser.lng;
            this.titik = titikAwal.map((t) => L.latLng(t.lat + dLat, t.lng + dLng));
            this.poligon?.setLatLngs(this.titik);
            this.saatTarik();
        });
        geser.on('dragend', () => this.akhirTarik());
        this.pegangan.push(geser);

        // Pegangan putar: tarik melingkar memutar seluruh lahan terhadap pusatnya (Shift = kelipatan 15°).
        const putar = L.marker(pusat, { icon: ikonPegangan('putar'), draggable: true, keyboard: false, zIndexOffset: 1100, title: 'Putar lahan (Shift: kelipatan 15°)' }).addTo(this.grup);
        let poros: TitikLL = pusat;
        let arahAwal = 0;
        let derajat = 0;
        let asal: L.LatLng[] = [];
        // [RUMUS] Putar: sudut = selisih arah (poros -> kursor) sekarang dan saat mulai (lib/putar.ts: arahKe, sudutPutar),
        // lalu tiap titik asal diputar terhadap poros = pusat titik lahan (putarTitik). Shift membulatkan ke kelipatan 15°.
        putar.on('dragstart', () => {
            asal = this.titik.map((t) => L.latLng(t.lat, t.lng));
            poros = pusatTitik(asal);
            arahAwal = arahKe(poros, putar.getLatLng());
            derajat = 0;
            putar.bindTooltip('0°', { permanent: true, direction: 'top', offset: [36, -48], className: 'nr-lahan-label' }).openTooltip();
        });
        putar.on('drag', (e) => {
            const shift = !!((e as L.LeafletEvent & { originalEvent?: MouseEvent }).originalEvent?.shiftKey);
            derajat = sudutPutar(arahAwal, arahKe(poros, putar.getLatLng()), shift ? 15 : undefined);
            this.titik = asal.map((t) => {
                const r = putarTitik(t, poros, derajat);
                return L.latLng(r.lat, r.lng);
            });
            this.poligon?.setLatLngs(this.titik);
            putar.setTooltipContent(`${Math.round(derajat)}°`);
            // Selama diputar hanya pratinjau (isi di luar batas dipudarkan); hitung ulang server setelah dilepas.
            this.ditarik = true;
            this.onTarik?.(this.titik, false);
        });
        putar.on('dragend', () => {
            putar.unbindTooltip();
            this.ditarik = false;
            // Putaran < 0,5° dianggap tidak sengaja: kembalikan bentuk asal, tidak ada yang dikirim.
            if (Math.abs(derajat) < 0.5) {
                this.titik = asal;
                this.gambar();
                return;
            }
            // Kotak yang sudah miring tidak lagi persegi terhadap utara: lanjut sebagai poligon.
            this.jadiPoligon();
            this.gambar();
            const cincin = this.titik.map((t) => [Number(t.lng.toFixed(7)), Number(t.lat.toFixed(7))]);
            const g: Polygon = { type: 'Polygon', coordinates: [[...cincin, cincin[0]]] };
            // onPutar (PetaExplorer -> onLahanPutar di Peta.tsx) ikut memutar zona, akses, dan lift/tangga (putarDesain di lib/putar.ts)
            // dalam satu langkah undo; tanpa onPutar, kirim biasa.
            if (this.onPutar) this.onPutar(g, derajat, poros);
            else this.kirim();
        });
        this.pegangan.push(putar);
    }

    /** Sisipkan titik sudut di sisi poligon terdekat dari `ll` (hanya bila klik dalam 18 px dari sebuah sisi). Luas tidak berubah. */
    private sisipTitik(ll: L.LatLng): void {
        if (this.terkunci) return;
        // Dihitung dalam piksel layar (layer point), jadi ambang 18 px terasa sama di semua tingkat zoom.
        const p = this.peta.latLngToLayerPoint(ll);
        let terbaik = { i: -1, x: 0, y: 0, jarak: Infinity };
        this.titik.forEach((a, i) => {
            const b = this.titik[(i + 1) % this.titik.length];
            const r = titikTerdekatRuas(p, this.peta.latLngToLayerPoint(a), this.peta.latLngToLayerPoint(b));
            if (r.jarak < terbaik.jarak) terbaik = { i, x: r.x, y: r.y, jarak: r.jarak };
        });
        if (terbaik.i < 0 || terbaik.jarak > 18) return;
        this.jadiPoligon();
        this.titik.splice(terbaik.i + 1, 0, this.peta.layerPointToLatLng(L.point(terbaik.x, terbaik.y)));
        this.gambar();
        this.kirim();
    }

    /** Kotak yang ditambah/dikurangi titiknya tidak lagi persegi panjang: lanjut sebagai poligon. */
    private jadiPoligon(): void {
        if (this.mode !== 'kotak') return;
        this.mode = 'poligon';
        this.onMode?.('poligon');
    }

    /** Mode gambar saat ini (kotak bisa berubah menjadi poligon dari peta). */
    get modeSekarang(): ModeLahan | null {
        return this.mode;
    }

    /** Titik lahan saat ini (salinan). */
    titikSekarang(): L.LatLng[] {
        return this.titik.map((t) => L.latLng(t.lat, t.lng));
    }

    /** True bila mode saat ini kotak. */
    get modeKotak(): boolean {
        return this.mode === 'kotak';
    }

    /** Tiap gerakan tarik: isi di luar batas langsung dipudarkan, lahan dikirim untuk dihitung ulang (dibatasi 100 ms). */
    private saatTarik(): void {
        this.ditarik = true;
        this.onTarik?.(this.titik, this.mode === 'kotak');
        const kini = performance.now();
        if (kini - this.terakhirKirim >= 100) {
            this.terakhirKirim = kini;
            this.kirim(true);
        }
    }

    /** Tarikan selesai: gambar ulang pegangan di posisi baru dan kirim bentuk final (tarik = false -> hitung penuh). */
    private akhirTarik(): void {
        this.ditarik = false;
        this.gambar();
        this.kirim();
    }

    /** Saat menarik, pindahkan pegangan sudut lain (kotak) tanpa menggambar ulang semuanya. */
    private perbaruiPosisi(kecuali?: number): void {
        this.poligon?.setLatLngs(this.titik);
        this.titik.forEach((ll, i) => {
            if (i !== kecuali && this.pegangan[i]) this.pegangan[i].setLatLng(ll);
        });
    }

    /** Tengah tepi atas kotak batas lahan; ikon pegangan geser digeser ke atas dari titik ini. */
    private titikGeser(): L.LatLng {
        const b = L.latLngBounds(this.titik);
        return L.latLng(b.getNorth(), b.getCenter().lng);
    }

    /**
     * [ALUR] Kirim lahan ke pemanggil sebagai GeoJSON Polygon: [lng, lat] dibulatkan 7 desimal (≈ 1 cm), cincin ditutup
     * (titik akhir = titik awal). Lahan belum tertutup atau < 3 titik dikirim sebagai null (tidak ada lahan).
     */
    private kirim(tarik = false): void {
        if (!this.tertutup || this.titik.length < 3) {
            this.onUbah(null);
            return;
        }
        const cincin = this.titik.map((t) => [Number(t.lng.toFixed(7)), Number(t.lat.toFixed(7))]);
        cincin.push([...cincin[0]]);
        this.onUbah({ type: 'Polygon', coordinates: [cincin] }, tarik);
    }

    /** Kembalikan peta ke keadaan semula: lepas event, kelas CSS, zoom klik-ganda, dan semua gambar lahan. */
    private bersihkan(): void {
        this.peta.off('click', this.klik);
        this.peta.off('mousemove', this.gerak);
        const wadah = this.peta.getContainer();
        wadah.classList.remove('nr-gambar-lahan', 'nr-gambar-lahan--titik');
        if (this.mode !== null && this.zoomGandaAwal) this.peta.doubleClickZoom.enable();
        this.grup.clearLayers();
        this.titik = [];
        this.tertutup = false;
        this.poligon = null;
        this.draf = null;
        this.pegangan = [];
    }
}

// ===== [BAGIAN] Gaya & geometri bantu isi hasil kapasitas =====

/** Warna tipe unit mengikuti pola TestFit: hijau, biru, ungu. Kamar kos memakai biru. */
export const WARNA_UNIT: Record<string, string> = { studio: '#2fbf71', '1br': '#4a90e2', '2br': '#7b5cd6', kamar: '#4a90e2' };

/** Tiga varian oranye atap kavling rumah tapak (dipilih dari properti `varian` modulo 3) supaya deretan rumah tidak seragam. */
const WARNA_ATAP = ['#f2994a', '#e8833a', '#f5b06b'];

/** Gaya isi hasil kapasitas: kavling + jalan (rumah tapak), unit + koridor + taman + parkir (kos/apartemen). */
function gayaIsi(p: Record<string, unknown>): L.PathOptions {
            switch (p.jenis) {
                case 'jalan':
                    return { stroke: false, fillColor: '#8a93a6', fillOpacity: 0.6 };
                case 'unit':
                    return { color: '#1d2433', weight: 0.6, fillColor: WARNA_UNIT[String(p.tipe)] ?? '#4a90e2', fillOpacity: 0.92 };
                case 'koridor':
                    return { stroke: false, fillColor: '#3b4252', fillOpacity: 0.9 };
                case 'taman':
                    return { color: '#6fbf80', weight: 1, fillColor: '#bfe3c0', fillOpacity: 0.7 };
                case 'parkir':
                    return { stroke: false, fillColor: '#6b7280', fillOpacity: 0.55 };
                case 'slot':
                    return { color: '#ffffff', weight: 0.8, fillColor: '#2fbf71', fillOpacity: 0.55 };
                case 'akses':
                    return { color: '#ffffff', weight: 1, dashArray: '4 4', fillColor: '#5b6270', fillOpacity: 0.9 };
                case 'lobi':
                    return { color: '#1d2433', weight: 0.6, fillColor: '#f2b544', fillOpacity: 0.95 };
                case 'jalur':
                    return { stroke: false, fillColor: '#e2cf9f', fillOpacity: 0.9 };
                case 'inti':
                    // Lift (berisi tangga) beton gelap, tangga abu bergaris putus, ruang servis abu pucat.
                    if (p.fungsi === 'lift') return { color: '#1d2433', weight: 1, fillColor: WARNA_INTI.lift, fillOpacity: 0.95 };
                    if (p.fungsi === 'tangga') return { color: '#1d2433', weight: 1, dashArray: '3 2', fillColor: WARNA_INTI.tangga, fillOpacity: 0.95 };
                    return { color: '#1d2433', weight: 0.6, fillColor: WARNA_INTI.servis, fillOpacity: 0.9 };
                case 'void':
                    return { color: '#e7a3a3', weight: 0.8, fillColor: '#f4b6b6', fillOpacity: 0.4 };
                case 'tapak':
                    return { color: '#1f3b6e', weight: 1.5, fillColor: '#3b6fd8', fillOpacity: 0.45 };
                // Rumah pribadi: kolam renang, halaman (perkerasan), pagar keliling.
                case 'kolam':
                    return { color: '#0f6fa8', weight: 1.2, fillColor: '#5cc8f0', fillOpacity: 0.9 };
                case 'halaman':
                    return { stroke: false, fillColor: '#d8ccb0', fillOpacity: 0.65 };
                case 'pagar':
                    return { stroke: false, fillColor: '#5a4632', fillOpacity: 0.95 };
                default:
                    return { color: '#ffffff', weight: 0.8, fillColor: WARNA_ATAP[Number(p.varian ?? 0) % 3], fillOpacity: 0.85 };
            }
}


/** Isi yang tampil satu per satu dan dianimasikan muncul/hilang; sisanya (jalan, koridor, taman, parkir) berganti bentuk saja. */
const SATUAN_ISI = new Set(['unit', 'kavling', 'slot']);
/** Lama animasi hilang (ms) sebelum layer benar-benar dilepas; disamakan dengan durasi transisi CSS nr-isi-hilang. */
const LAMA_HILANG = 280;

/** Satu isi yang sedang tampil: layer Leaflet + data pencocokan (jenis, pusat & luas dalam meter, nomor zona server). */
type ItemIsi = { layer: L.Polygon; jenis: string; tipe: string; pusat: [number, number]; luas: number; zona: number | null; prop: Record<string, unknown> };

/** Isi hasil yang kena kursor: properti dan bentuknya (untuk bayangan saat digeser). */
export type IsiKena = { prop: Record<string, unknown>; latlngs: L.LatLng[][] };

/** Penghubung alat lahan ke isi hasil: cari isi di titik, buka keterangannya, dan laporkan inti yang digeser. */
export type PeriksaIsi = { cari(ll: L.LatLng): IsiKena | null; buka(ll: L.LatLng): void; geser(id: number, titik: [number, number]): void };

/** Titik di dalam poligon (aturan genap-ganjil atas semua cincin: lubang dan bagian multipoligon ikut benar). */
function titikDalam(ll: L.LatLng, latlngs: unknown): boolean {
    const cincin: L.LatLng[][] = [];
    const kumpul = (x: unknown) => {
        if (!Array.isArray(x) || x.length === 0) return;
        // Dicek bentuknya, bukan `instanceof L.LatLng`: titik dari getLatLngs() tidak selalu berprototipe LatLng.
        if (typeof (x[0] as { lat?: unknown }).lat === 'number') cincin.push(x as L.LatLng[]);
        else x.forEach(kumpul);
    };
    kumpul(latlngs);
    // [RUMUS] Ray casting: garis mendatar dari titik ke timur; tiap sisi yang terpotong membalik status dalam/luar.
    let dalam = false;
    for (const c of cincin) {
        for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
            const a = c[i];
            const b = c[j];
            if (a.lat > ll.lat !== b.lat > ll.lat && ll.lng < ((b.lng - a.lng) * (ll.lat - a.lat)) / (b.lat - a.lat) + a.lng) dalam = !dalam;
        }
    }
    return dalam;
}

/** Titik cincin luar Polygon; untuk MultiPolygon, gabungan titik cincin luar semua bagiannya. Geometri lain = kosong. */
function cincinLuar(g: Geometry): Position[] {
    if (g.type === 'Polygon') return g.coordinates[0] ?? [];
    if (g.type === 'MultiPolygon') return g.coordinates.flatMap((p) => p[0] ?? []);
    return [];
}

/** Pusat (meter, kira-kira) dan luas (m²) dari cincin luar, cukup untuk mencocokkan isi lama dengan isi baru. */
function ukur(g: Geometry): { pusat: [number, number]; luas: number } {
    const c = cincinLuar(g);
    if (c.length === 0) return { pusat: [0, 0], luas: 0 };
    // [RUMUS] Derajat -> meter kira-kira: 1° bujur ≈ 111.320 m × cos(lintang), 1° lintang ≈ 110.574 m.
    // Luas pakai rumus shoelace (|Σ x1·y2 − x2·y1| / 2); pusat = rata-rata titik (bukan sentroid sejati, cukup untuk mencocokkan).
    const kos = Math.cos(((c[0][1] ?? 0) * Math.PI) / 180);
    const m = c.map(([x, y]) => [x * 111320 * kos, y * 110574] as const);
    let luas = 0;
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < m.length; i++) {
        const [x1, y1] = m[i];
        const [x2, y2] = m[(i + 1) % m.length];
        luas += x1 * y2 - x2 * y1;
        sx += x1;
        sy += y1;
    }
    return { pusat: [sx / m.length, sy / m.length], luas: Math.abs(luas) / 2 };
}

/** GeoJSON Polygon/MultiPolygon [lng, lat] -> susunan LatLng Leaflet (kedalaman 1 untuk Polygon, 2 untuk MultiPolygon). */
function latLngsDari(g: Geometry): L.LatLng[][] | L.LatLng[][][] {
    if (g.type === 'MultiPolygon') return L.GeoJSON.coordsToLatLngs(g.coordinates, 2) as L.LatLng[][][];
    return L.GeoJSON.coordsToLatLngs((g as Polygon).coordinates, 1) as L.LatLng[][];
}

/** Titik di dalam satu cincin (ray casting genap-ganjil); versi sederhana titikDalam() untuk satu cincin saja. */
function didalam(t: L.LatLng, poli: L.LatLng[]): boolean {
    let isi = false;
    for (let i = 0, j = poli.length - 1; i < poli.length; j = i++) {
        const a = poli[i];
        const b = poli[j];
        if (a.lat > t.lat !== b.lat > t.lat && t.lng < ((b.lng - a.lng) * (t.lat - a.lat)) / (b.lat - a.lat) + a.lng) isi = !isi;
    }
    return isi;
}

/**
 * Lapisan hasil kapasitas yang berganti dengan halus: isi yang sama dengan hasil sebelumnya tetap di tempat
 * (warnanya bertransisi), isi baru muncul memudar, isi yang tidak ada lagi memudar hilang. Selama lahan ditarik,
 * lapisan dipotong ke batas lahan dan unit/kavling yang keluar batas langsung memudar.
 */
/** Label ringkasan di bawah tepi selatan lahan (di bawah pegangan tengah tepi); tepi atas dipakai pegangan geser lahan. */
const OPSI_LABEL: L.TooltipOptions = { permanent: true, direction: 'bottom', offset: [0, 14], className: 'nr-lahan-label' };

// ===== [BAGIAN] LapisanKapasitas: isi hasil hitung kapasitas di peta =====

/**
 * [FR-23] Lapisan isi hasil Uji Lahan (penjelasan lengkap di docblock di atas OPSI_LABEL).
 * Dibuat sekali oleh PetaExplorer dengan grup layer `grupKapasitas` dan fungsi `label` (teks ringkasan dwibahasa).
 * Data masuk: perbarui(props.kapasitasLahan) = `geometri_kapasitas` dari respons POST /api/lahan.
 */
export class LapisanKapasitas {
    private peta: L.Map;
    private grup: L.LayerGroup;
    /** Pembuat teks label untuk satu isi (null = tanpa label); diganti saat bahasa berubah. */
    private label: (p: Record<string, unknown>) => string | null;
    /** Isi yang sedang tampil. */
    private item: ItemIsi[] = [];
    /** Batas lahan terakhir (tanpa titik penutup), untuk clip-path dan deteksi unit di luar lahan. */
    private batas: L.LatLng[] | null = null;
    /** Zona yang sedang ditarik pengguna: id server -> cincin barunya. */
    private zonaTarik = new Map<number, L.LatLng[][]>();
    /** Jenis isi yang disembunyikan dari panel layer (mis. 'slot'). */
    private sembunyiJenis = new Set<string>();
    /** Nomor zona server yang isinya disembunyikan. */
    private sembunyiZona = new Set<number>();

    /** Clip-path dilepas saat zoom dimulai dan dipasang lagi setelahnya, karena koordinat pane berubah selama animasi zoom. */
    constructor(peta: L.Map, grup: L.LayerGroup, label: (p: Record<string, unknown>) => string | null) {
        this.peta = peta;
        this.grup = grup;
        this.label = label;
        this.pasangPotong = this.pasangPotong.bind(this);
        this.lepasPotong = this.lepasPotong.bind(this);
        peta.on('zoomstart', this.lepasPotong);
        peta.on('zoomend viewreset', this.pasangPotong);
    }

    /** Ganti pembuat label (bahasa antarmuka berubah); berlaku pada perbarui() berikutnya. */
    setLabel(label: (p: Record<string, unknown>) => string | null): void {
        this.label = label;
    }

    /**
     * [ALUR] Terapkan hasil server baru (FeatureCollection `geometri_kapasitas`) dengan mencocokkan isi lama ke isi baru,
     * supaya peta tidak berkedip tiap respons datang (selama lahan ditarik, lahan dikirim paling sering tiap 100 ms).
     * - Isi satuan (unit/kavling/slot): cocok bila jenis sama, pusat bergeser < 1,5 m, dan luas berubah dalam rasio 0,75–1,33.
     * - Isi lain (jalan, koridor, taman, ...): dicocokkan menurut urutan kemunculan per jenis.
     * Isi yang cocok dipindah bentuknya (layer dipakai ulang); yang tidak cocok dibuat baru (animasi muncul);
     * isi lama yang tidak terpakai dihapus dengan animasi hilang.
     */
    perbarui(fc: FeatureCollection | null | undefined): void {
        const fitur = (fc?.features ?? []).filter((f) => f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'));
        // `sisa` = isi lama yang belum dipasangkan; yang tersisa di akhir akan dihapus.
        const sisa = new Set(this.item);
        const baru: ItemIsi[] = [];
        // Antrean isi lama non-satuan per jenis (dipasangkan berurutan dengan isi baru berjenis sama).
        const urutanDasar = new Map<string, ItemIsi[]>();
        for (const it of this.item) {
            if (SATUAN_ISI.has(it.jenis)) continue;
            urutanDasar.set(it.jenis, [...(urutanDasar.get(it.jenis) ?? []), it]);
        }

        for (const f of fitur) {
            const p = (f.properties ?? {}) as Record<string, unknown>;
            const jenis = String(p.jenis ?? '');
            const tipe = String(p.tipe ?? '');
            const zona = typeof p.zona === 'number' ? p.zona : null;
            const u = ukur(f.geometry);
            let cocok: ItemIsi | undefined;
            if (SATUAN_ISI.has(jenis)) {
                // [RUMUS] Cari isi lama sejenis terdekat: jarak pusat < 1,5 m (meter, dari ukur()) dan luas baru 0,75–1,33 × luas lama
                // (menyusut kurang dari 25% atau membesar kurang dari 33%). Bila ada beberapa, yang pusatnya paling dekat menang.
                let terbaik = 1.5;
                for (const it of sisa) {
                    if (it.jenis !== jenis) continue;
                    const d = Math.hypot(it.pusat[0] - u.pusat[0], it.pusat[1] - u.pusat[1]);
                    const rasio = it.luas > 0 ? u.luas / it.luas : 0;
                    if (d < terbaik && rasio > 0.75 && rasio < 1.33) {
                        terbaik = d;
                        cocok = it;
                    }
                }
            } else {
                cocok = urutanDasar.get(jenis)?.shift();
            }

            const gaya = gayaIsi(p);
            const teks = this.label(p);
            if (cocok) {
                sisa.delete(cocok);
                cocok.layer.setLatLngs(latLngsDari(f.geometry));
                cocok.layer.setStyle(gaya);
                cocok.layer.getElement()?.classList.remove('nr-isi-luar', 'nr-isi-hilang');
                if (teks) {
                    if (cocok.layer.getTooltip()) cocok.layer.setTooltipContent(teks);
                    else cocok.layer.bindTooltip(teks, OPSI_LABEL);
                    cocok.layer.getTooltip()?.setLatLng(this.posisiLabel(cocok.layer));
                } else if (cocok.layer.getTooltip()) {
                    cocok.layer.unbindTooltip();
                }
                baru.push({ ...cocok, tipe, pusat: u.pusat, luas: u.luas, zona, prop: p });
            } else {
                // Isi baru: digambar di pane 'nrLahanIsi' (pane yang dipotong clip-path ke batas lahan), tidak interaktif
                // karena klik di dalam lahan ditangani AlatLahan lewat PeriksaIsi.
                const layer = L.polygon(latLngsDari(f.geometry), { ...gaya, pane: 'nrLahanIsi', interactive: false });
                if (teks) layer.bindTooltip(teks, OPSI_LABEL);
                layer.addTo(this.grup);
                layer.getTooltip()?.setLatLng(this.posisiLabel(layer));
                layer.getElement()?.classList.add(SATUAN_ISI.has(jenis) ? 'nr-isi-muncul' : 'nr-isi-pudar-masuk');
                baru.push({ layer, jenis, tipe, pusat: u.pusat, luas: u.luas, zona, prop: p });
            }
        }

        for (const it of sisa) this.hapus(it.layer);
        this.item = baru;
        // Terapkan lagi potongan batas lahan dan status sembunyi ke isi yang baru.
        this.saring(this.batas);
        this.terapkanSembunyi();
    }

    /** Isi `jenis` yang tampil di titik `ll` (mis. ruang tangga/lift yang diklik): properti dan cincinnya, atau null. */
    cariIsi(ll: L.LatLng, jenis = 'inti'): IsiKena | null {
        if (this.sembunyiJenis.has(jenis)) return null;
        for (const it of this.item) {
            if (it.jenis !== jenis || (it.zona !== null && this.sembunyiZona.has(it.zona))) continue;
            const latlngs = it.layer.getLatLngs();
            if (!titikDalam(ll, latlngs)) continue;
            // Polygon: LatLng[][]; MultiPolygon: LatLng[][][] (bagian pertama cukup untuk bayangan).
            const cincin = (Array.isArray((latlngs as unknown[][])[0]?.[0]) ? (latlngs as unknown as L.LatLng[][][])[0] : latlngs) as L.LatLng[][];
            return { prop: it.prop, latlngs: cincin };
        }
        return null;
    }

    /** Ada ruang lift/tangga di antara isi yang tampil (untuk membedakan tangga darurat apartemen dan tangga kos). */
    adaLift(): boolean {
        return this.item.some((it) => it.jenis === 'inti' && it.prop.fungsi === 'lift');
    }

    /**
     * Sembunyikan isi hasil menurut jenis (mis. 'slot') dan menurut nomor zona (id server); hanya tampilan, hitungan tidak berubah.
     * Berlaku juga untuk isi yang datang kemudian.
     */
    setSembunyi(jenis: Iterable<string>, zona: Iterable<number>): void {
        this.sembunyiJenis = new Set(jenis);
        this.sembunyiZona = new Set(zona);
        this.terapkanSembunyi();
    }

    /** Sembunyikan lewat kelas CSS (layer tetap ada), jadi membuka lagi tidak perlu menggambar ulang. */
    private terapkanSembunyi(): void {
        for (const it of this.item) {
            const sembunyi = this.sembunyiJenis.has(it.jenis) || (it.zona !== null && this.sembunyiZona.has(it.zona));
            it.layer.getElement()?.classList.toggle('nr-isi-sembunyi', sembunyi);
            it.layer.getTooltip()?.getElement()?.classList.toggle('nr-isi-sembunyi', sembunyi);
        }
    }

    /**
     * Zona yang sedang ditarik (id server -> cincin baru): unit/kavling/slot zona itu yang keluar zona langsung memudar,
     * bagian lain zona itu (koridor, inti, aspal parkir) disamarkan sampai hasil server datang. null = lepas semua.
     */
    saringZona(id: number | null, cincin?: L.LatLng[][]): void {
        if (id === null) this.zonaTarik.clear();
        else if (cincin) this.zonaTarik.set(id, cincin.map((r) => r.map((t) => L.latLng(t.lat, t.lng))));
        this.saring(this.batas);
    }

    /**
     * Label ringkasan ("N lantai · M kamar") ditaruh di luar tepi bawah lahan supaya tidak menutupi denah; tanpa batas lahan,
     * di tengah bentuknya.
     */
    private posisiLabel(layer: L.Polygon): L.LatLng {
        if (!this.batas) return layer.getBounds().getCenter();
        const b = L.latLngBounds(this.batas);
        return L.latLng(b.getSouth(), b.getCenter().lng);
    }

    /** Batas lahan saat ini (atau null). Dipotong ke batas ini dan unit/kavling yang keluar batas dipudarkan. */
    saring(batas: L.LatLng[] | null): void {
        this.batas = batas && batas.length >= 3 ? batas.map((t) => L.latLng(t.lat, t.lng)) : null;
        this.pasangPotong();
        for (const it of this.item) {
            it.layer.getTooltip()?.setLatLng(this.posisiLabel(it.layer));
            const el = it.layer.getElement();
            if (!el) continue;
            const zona = it.zona !== null ? this.zonaTarik.get(it.zona) : undefined;
            // Isi non-satuan di zona yang sedang ditarik disamarkan seluruhnya (bentuknya baru benar setelah server menjawab).
            if (!SATUAN_ISI.has(it.jenis)) {
                el.classList.toggle('nr-isi-luar', !!zona);
                continue;
            }
            // Titik sudut ditarik 10% ke pusatnya dulu, supaya unit yang tepat menempel batas tidak dianggap keluar.
            const c = it.layer.getBounds().getCenter();
            const titik = cincinPoligon(it.layer).map((t) => L.latLng(c.lat + 0.9 * (t.lat - c.lat), c.lng + 0.9 * (t.lng - c.lng)));
            // Keluar lahan = ada titik di luar batas lahan; keluar zona = ada titik di luar cincin luar zona atau di dalam lubangnya.
            const keluarLahan = this.batas ? !titik.every((t) => didalam(t, this.batas!)) : false;
            const keluarZona = zona ? !titik.every((t) => didalam(t, zona[0]) && !zona.slice(1).some((lubang) => didalam(t, lubang))) : false;
            el.classList.toggle('nr-isi-luar', keluarLahan || keluarZona);
        }
    }

    /** Hapus semua isi (dengan animasi hilang). */
    kosongkan(): void {
        for (const it of this.item) this.hapus(it.layer);
        this.item = [];
    }

    /** Hapus semua isi, lepas event zoom, dan bersihkan clip-path pane. */
    hancurkan(): void {
        this.kosongkan();
        this.peta.off('zoomstart', this.lepasPotong);
        this.peta.off('zoomend viewreset', this.pasangPotong);
        this.lepasPotong();
    }

    /** Lepas satu layer: langsung bila belum punya elemen DOM, selain itu beri kelas animasi hilang lalu lepas setelah LAMA_HILANG ms. */
    private hapus(layer: L.Polygon): void {
        const el = layer.getElement();
        if (!el) {
            this.grup.removeLayer(layer);
            return;
        }
        el.classList.add('nr-isi-hilang');
        layer.unbindTooltip();
        window.setTimeout(() => this.grup.removeLayer(layer), LAMA_HILANG);
    }

    /** Potong pane isi ke batas lahan (clip-path dalam koordinat layer point, sama dengan koordinat pane). */
    private pasangPotong(): void {
        const pane = this.peta.getPane('nrLahanIsi');
        if (!pane) return;
        if (!this.batas) {
            pane.style.clipPath = '';
            return;
        }
        const titik = this.batas.map((t) => this.peta.latLngToLayerPoint(t));
        pane.style.clipPath = `polygon(${titik.map((p) => `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`).join(', ')})`;
    }

    /** Lepas clip-path pane isi (saat zoom dimulai atau lapisan dihancurkan). */
    private lepasPotong(): void {
        const pane = this.peta.getPane('nrLahanIsi');
        if (pane) pane.style.clipPath = '';
    }
}

/** Semua titik sebuah layer poligon diratakan jadi satu daftar (cincin luar, lubang, dan bagian multipoligon digabung). */
function cincinPoligon(layer: L.Polygon): L.LatLng[] {
    const ll = layer.getLatLngs() as unknown[];
    const datar = (x: unknown): L.LatLng[] => (Array.isArray(x) ? x.flatMap(datar) : [x as L.LatLng]);
    return datar(ll);
}
