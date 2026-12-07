/**
 * Tipe yang mencerminkan kontrak API (docs/SISTEM.md bagian 2).
 * Milik bersama Farrel, Adzkia, dan Nur'Afia: ubah hanya setelah kontrak disepakati.
 *
 * [FR-12][API] Tiap tipe *Response/*Request di sini = bentuk JSON satu endpoint RESTful di routes/api.php.
 * Pemakai utama: lib/api.ts (memberi tipe pada hasil fetch), Pages/Peta.tsx, dan komponen panel.
 * Tipe listing FR-24 sengaja dipisah di types/perumahan.ts.
 *
 * Daftar isi (cari dengan Ctrl+F):
 *   - Persona, RincianSub, LayerKey               : kunci persona [FR-09][SUBPREF] dan layer [FR-03]
 *   - HealthResponse                              : GET /api/health
 *   - LayerResponse                               : GET /api/layers/{layer_id} [FR-03]
 *   - HasilSearch, SearchResponse                 : GET /api/search [FR-05][FR-06]
 *   - InspectTitik/Wilayah/Area, FaktaFasilitas   : GET /api/inspect [FR-08][FR-09][FR-17]
 *   - SaranLokasi                                 : GET /api/lokasi [FR-10]
 *   - RuteModa, LangkahRute, RutePribadi, RutePublik, CommuteResponse, RuteTampil : GET /api/commute [FR-11]
 *   - TipeLahan ... LahanRequest, KapasitasLahan, TargetLahan, LahanResponse    : POST /api/lahan [FR-23]
 */
import type { FeatureCollection, Geometry, LineString, MultiLineString, MultiPolygon, Point, Polygon } from 'geojson';

/**
 * Empat persona SRS + Family, Wellness, Investor (evaluasi tim 29 Nov 2026).
 * [FR-09][BR-6] Persona pilihan pengguna hanya disimpan di sessionStorage klien (lib/nalar.ts) dan ikut dikirim di
 * tiap permintaan (query string /api/search & /api/inspect, badan POST /api/lahan) untuk menghitung skor saat itu;
 * server tidak menyimpannya.
 */
export type Persona = 'commuter' | 'driver' | 'social_vibe' | 'zen' | 'family' | 'wellness' | 'investor';

/**
 * [SUBPREF] Satu kebutuhan subpreferensi di fakta/rincian inspect (fase 6): `grup`/`label` = nama kebutuhan,
 * `nama` + `meter` = fasilitas terdekat dan jaraknya (null bila tidak ada), `jumlah` = banyaknya di dalam kawasan.
 */
export type RincianSub = { grup: string; label: string; nama: string | null; meter: number | null; jumlah?: number };

/** [FR-03] Kunci layer peta = `{layer_id}` di GET /api/layers/{layer_id}. Enam layer SRS + 'rdtr' (zonasi RDTR DKI). */
export type LayerKey = 'historis_risiko' | 'ekosistem' | 'kualitas_udara' | 'inklusivitas' | 'mobilitas' | 'mesin_waktu' | 'rdtr';

/** Respons GET /api/health (setup; bukan bagian kontrak fitur). */
export type HealthResponse = {
    status: 'ok' | 'error';
    database: string;
    postgis: string | null;
};

/** [API] GET /api/layers/{layer_id}: GeoJSON FeatureCollection (WGS84, lng/lat); properti fitur berbeda per layer. */
export type LayerResponse = FeatureCollection;

/**
 * [FR-06] Satu kawasan (kelurahan) di Top 3 rekomendasi. `match` = persen kecocokan, `pusat` = titik tujuan fly-to
 * [FR-07], `geometri` = batas kawasan untuk disorot di peta [FR-02], `alasan` = kalimat penjelas.
 */
export type HasilSearch = {
    wilayah_id: number;
    nama: string;
    tipe_kawasan: string;
    kota: string | null;
    match: number;
    pusat: { lat: number; lng: number };
    geometri: Geometry;
    alasan: string;
};

/**
 * [API] GET /api/search [FR-05][FR-06][FR-15]: tepat 3 hasil terurut dari kecocokan tertinggi, atau `hasil` kosong dengan
 * `message` (kueri di luar cakupan, tidak dipahami, atau kawasan cocok kurang dari 3) — lihat SearchController.
 */
export type SearchResponse = {
    persona: Persona[];
    hindari_banjir?: boolean;
    hasil: HasilSearch[];
    message?: string;
};

/**
 * Satu baris ringkasan layer di Detail Lokasi titik (InspectController): 'stasiun'/'tol' terdekat, 'hijau' = kafe/restoran
 * terdekat (Social & Vibe; namanya hanya kunci ikon/warna), 'banjir'/'banjir-1..3' = tingkat bahaya InaRISK,
 * 'genangan' = tergenang banjir BNPB 1 Jan 2020, 'legal' = zonasi RDTR.
 */
export type RingkasanLayer = { jenis: 'stasiun' | 'tol' | 'hijau' | 'banjir' | 'banjir-1' | 'banjir-2' | 'banjir-3' | 'genangan' | 'legal'; teks: string };

/**
 * [API] GET /api/inspect?lat=&lng= [FR-08][FR-09]: Detail Lokasi untuk satu titik.
 * [RUMUS] `stars` = bintang 0–3 per persona dari jarak fasilitas utama terdekat (`jarak_meter`):
 * <= 1,2 km = 3, <= 2,5 km = 2, <= 5 km = 1, lebih jauh = 0; null = persona tidak diminta / data tidak ada.
 * Skor dihitung di server (Services/PersonaScoring), klien hanya menampilkan.
 */
export type InspectTitik = {
    jenis_geometri: 'titik';
    nama: string;
    wilayah: string;
    wilayah_id: number | null;
    lat: number;
    lng: number;
    stars: Record<Persona, number | null>;
    jarak_meter: Record<Persona, number | null>;
    ringkasan_layer: RingkasanLayer[];
    /** Fasilitas utama terdekat per persona, untuk kalimat kesimpulan (T-033). */
    fakta?: Record<Persona, FaktaFasilitas | null>;
    kesimpulan: string[];
    data_tidak_lengkap: boolean;
    /** Zona RDTR di titik (hanya DKI Jakarta). */
    zonasi?: { zona: string; subzona: string | null; kdb: number | null; klb: number | null; sumber: string } | null;
    /** Peringatan, mis. titik di makam, perairan, atau di luar Jabodetabek. */
    catatan?: string | null;
};

/** [FR-17] Fakta per persona untuk kalimat kesimpulan otomatis: fasilitas terdekat (`nama`, `meter`) plus data pendukung. */
export type FaktaFasilitas = {
    nama: string;
    meter: number;
    jumlah_1km?: number;
    kualitas_udara?: string | null;
    pm25?: number | null;
    banjir?: string | null;
    genangan_2020?: boolean;
    /** Persona baru/subpreferensi pilihan: kebutuhan terdekat satu per satu. */
    rincian?: RincianSub[];
    ganjil_genap?: string | null;
    zona?: string | null;
    kdb?: number | null;
    klb?: number | null;
};

/**
 * [API] GET /api/inspect?wilayah_id= [FR-08][FR-09]: Detail Lokasi satu kelurahan (mis. dari klik Top 3).
 * Untuk wilayah skornya berupa centang: `match[persona]` = kawasan memenuhi kebutuhan persona tersebut.
 */
export type InspectWilayah = {
    jenis_geometri: 'wilayah';
    nama: string;
    wilayah: string;
    wilayah_id: number;
    geometri: Geometry;
    match: Record<Persona, boolean>;
    jumlah_fasilitas: Record<Persona, number>;
    /** Fasilitas utama terdekat dari batas kawasan; meter = 0 bila di dalam kawasan. */
    terdekat?: Record<Persona, { nama: string; meter: number } | null>;
    /** Persona baru/subpreferensi pilihan: tiap kebutuhan (jumlah di dalam kawasan, terdekat dari batas). */
    rincian?: Partial<Record<Persona, RincianSub[]>>;
    kesimpulan: string[];
    data_tidak_lengkap: boolean;
    udara?: { kategori: string | null; pm25: number | null; sumber: string };
    penduduk?: { jumlah: number; kepadatan_per_km2: number; sumber: string } | null;
};

/** Area yang digambar pengguna (alat Area): dinilai seperti wilayah, ditambah luas dan kelurahan yang tercakup. */
export type InspectArea = Omit<InspectWilayah, 'jenis_geometri' | 'penduduk'> & {
    jenis_geometri: 'area';
    luas_m2: number;
    /** Kelurahan yang tercakup, urut dari irisan terbesar (maks. 5); porsi = bagian luas area (0–1). */
    kelurahan: { id: number; nama: string; kecamatan: string | null; kota: string | null; porsi: number }[];
    /** Bagian luas area yang masuk tampilan rawan banjir InaRISK (indeks >= 0,50), 0–1. */
    banjir: { porsi_rawan: number; sumber: string };
};

/** Gabungan respons /api/inspect; bedakan lewat `jenis_geometri` ('titik' | 'wilayah' | 'area'). */
export type InspectResponse = InspectTitik | InspectWilayah | InspectArea;

/** Respons GET /api/lokasi (saran kolom titik A/B, FR-10). */
export type SaranLokasi = { nama: string; keterangan: string; jenis: 'wilayah' | 'stasiun' | 'halte' | 'poi'; lat: number; lng: number };

/** [FR-11] Angka dasar satu rute: jarak (km), waktu tempuh (menit), dan perkiraan biaya (Rupiah). */
export type RuteModa = {
    jarak_km: number;
    waktu_menit: number;
    biaya: number;
};

/** Langkah perjalanan transportasi umum (T-042). `garis` = indeks bagian geometri.rel untuk ruas naik. */
export type LangkahRute =
    | { tipe: 'jalan' | 'ojol'; ke: string; menit: number; meter: number; biaya?: number }
    | { tipe: 'naik'; moda: string; jenis: string; lin: string; dari: string; ke: string; henti: number; menit: number; meter: number; garis?: number | null }
    | { tipe: 'pindah'; di: string; ke: string; menit: number; meter: number };

/** [FR-11] Rute kendaraan pribadi (mobil/motor). `geometri` = garis rute dari layanan routing untuk digambar di peta. */
export type RutePribadi = RuteModa & {
    geometri: LineString;
    biaya_bbm?: number;
    biaya_tol?: number;
    lewat_tol?: boolean;
    ganjil_genap?: { hindari: boolean; ruas: string[] };
    /** Titik dekat garis lurus tapi rute mobil memutar jauh (kemungkinan hanya terjangkau lewat gang): tawaran jalan kaki langsung. */
    jalan_kaki_alternatif?: { menit: number; meter: number } | null;
};

/** [FR-11] Rute transportasi umum (KRL/MRT/LRT/TransJakarta + jalan kaki/ojol); `langkah` = urutan perjalanan. */
export type RutePublik = RuteModa & {
    rincian: string;
    biaya_transum?: number;
    biaya_ojol?: number;
    langkah?: LangkahRute[];
    stasiun: { nama: string; lat: number; lng: number }[];
    geometri: { jalan_kaki: LineString[]; ojol?: LineString[]; rel: LineString | MultiLineString };
};

/**
 * [API] GET /api/commute?dari=&ke= [FR-10][FR-11]. Maks 3 rute, terurut dari yang terbaik (tercepat/termurah), ala Google Maps.
 * `pribadi`/`publik` null bila moda itu tidak bisa dihitung; `catatan` = keterangan asumsi/keterbatasan.
 */
export type CommuteResponse = {
    pribadi: RutePribadi[] | null;
    publik: RutePublik[] | null;
    catatan: string;
};

/** Satu rute pribadi + satu rute publik yang sedang ditampilkan di peta (hasil pilih alternatif). */
export type RuteTampil = { pribadi: RutePribadi | null; publik: RutePublik | null };
/** Uji Lahan (FR-23): tipe bangunan yang diestimasi. `pribadi` = satu rumah tinggal dengan carport, kolam, taman, halaman, pagar. */
export type TipeLahan = 'rumah' | 'kos' | 'apartemen' | 'pribadi';

/** Asumsi yang bisa diubah pengguna; server menjepitnya ke rentang aman dan mengembalikan nilai yang dipakai. */
export type AsumsiLahan = {
    lebar_kavling?: number;
    panjang_kavling?: number;
    lebar_jalan?: number;
    luas_kamar?: number;
    /** Apartemen: porsi studio (24 m²) dan 2 kamar (54 m²), 0–1; sisanya 1 kamar (36 m²). */
    porsi_studio?: number;
    porsi_2br?: number;
    sempadan?: number;
    lantai?: number | null;
    /** Apartemen: slot parkir mobil per unit. */
    rasio_parkir?: number;
    /** Kos: slot parkir motor per kamar. */
    rasio_motor?: number;
    /** Parkir kos/apartemen: sudut slot terhadap lorong (30–90°), jarak slot dari tepi zona parkir (0–3 m), dan Max Run (slot per deret, 0 = tanpa batas). */
    sudut_parkir?: number;
    padding_parkir?: number;
    maks_baris?: number;
    /** Rumah pribadi: total luas bangunan semua lantai (m², 20–5000; kosong = rekomendasi), mobil di carport (0–4), luas kolam renang (m², 0 = tanpa kolam, maks 300). */
    luas_bangunan?: number | null;
    mobil?: number;
    kolam?: number;
};

/** Pola tata letak (mirip preset TestFit). rumah: grid/cluster; kos: keliling/koridor; apartemen: keliling/wrap/tower. */
export type PolaLahan = 'grid' | 'cluster' | 'keliling' | 'koridor' | 'wrap' | 'tower' | 'depan' | 'tengah';

/** Zona yang bisa ditarik sendiri-sendiri. */
export type JenisZona = 'bangunan' | 'parkir' | 'taman' | 'larangan' | 'kolam';

/** Zona yang dikirim pengguna setelah menariknya; urutan = nomor zona (`id`). */
export type ZonaLahanMasuk = {
    jenis: JenisZona;
    geometri: Polygon;
    /** Sub-layer: nomor zona induk (urutan di larik `zona`). Dipotong ke bentuk induknya dan induk kehilangan bagian ini. */
    induk?: number;
    /** Prioritas saat bertumpuk: angka lebih besar menang dan zona lain menyesuaikan diri (kosong = bangunan > parkir > taman). */
    prioritas?: number;
    /** Zona parkir: arah deret slot yang dikunci (derajat dari utara, 0–179; 0 = utara–selatan, 90 = barat–timur). Kosong = otomatis. */
    arah?: number;
};

/**
 * Zona di klien (panel layer Uji Lahan): `ZonaLahanMasuk` ditambah data yang hanya dipakai klien.
 * Hanya `jenis`, `geometri`, dan `induk` (diubah dari uid menjadi nomor urut) yang dikirim ke server (`keZonaApi`).
 */
export type ZonaLahan = {
    uid: string;
    jenis: JenisZona;
    geometri: Polygon;
    nama?: string;
    /** Terkunci: bentuknya tidak bisa ditarik, dipindah, atau dihapus dari peta dan panel. */
    kunci?: boolean;
    /** Disembunyikan dari peta (hitungan tetap memakainya). */
    sembunyi?: boolean;
    /** uid zona induk (sub-layer). */
    induk?: string;
    /** Waktu (ms) zona ini terakhir ditarik atau ditambah; yang lebih baru menang saat bertumpuk (setelah kunci). */
    tarik?: number;
    /** Zona parkir: arah deret slot yang dikunci (0–179°); kosong = mengikuti sisi terpanjang zona. */
    arah?: number;
};

/** Zona di respons: geometri yang sudah dipotong ke lahan; `lantai` untuk gedung parkir bertingkat. */
/** `otomatis`: area larangan bangun dari area banjir (dihitung server, tidak bisa disunting). */
export type ZonaLahanProps = { id: number; jenis: JenisZona; luas_m2: number; lantai?: number; otomatis?: boolean; /** Zona parkir dari rekomendasi isi lahan kosong. */ isi_otomatis?: boolean };

/** Akses yang ditaruh sendiri: gerbang kendaraan (mobil/motor) di tepi lahan, pintu masuk/keluar gedung di tepi zona bangunan. */
export type JenisAkses = 'gerbang' | 'pintu';

/** Titik akses [lng, lat]; urutan = `id` akses. Pintu diabaikan untuk rumah tapak. */
export type AksesLahanMasuk = {
    jenis: JenisAkses;
    titik: [number, number];
    /** Gerbang: lebar 2,5–30 m (kosong = bawaan tipe). Pintu: lebar bukaan 1,5–20 m (kosong = 3 m). */
    lebar?: number;
    /** Gerbang: panjang jalan masuk 2–300 m (kosong = sampai jalan/parkir). Pintu: kedalaman lobi 2–40 m (kosong = satu unit). */
    panjang?: number;
};

/** Posisi lift/tangga yang digeser sendiri [lng, lat]; urutan = `id` fitur inti di respons. Kos: `lift` dianggap tangga. */
export type IntiLahanMasuk = { fungsi: 'lift' | 'tangga'; titik: [number, number] };

/** Akses di respons: lebar dan panjang yang dipakai (gerbang: jalan masuk; pintu: lobi) dan apakah panjangnya otomatis. */
export type AksesLahanProps = { id: number; jenis: JenisAkses; lebar: number; panjang?: number; otomatis?: boolean };

/** Kepatuhan terhadap RDTR (atau asumsi); `pelanggaran` berisi kunci yang lewat batas. */
export type RingkasanLahan = {
    kdb_terpakai: number;
    kdb_batas: number;
    klb_terpakai: number;
    klb_batas: number;
    kdh_terpakai: number;
    kdh_batas: number | null;
    tinggi_lantai_m: number;
    tinggi_m: number;
    pelanggaran: ('kdb' | 'klb' | 'kdh' | 'parkir')[];
};

/** Tipe unit apartemen; kos memakai 'kamar'. */
export type TipeUnit = 'studio' | '1br' | '2br' | 'kamar';

/** Badan permintaan POST /api/lahan. */
export type LahanRequest = {
    geometri: Polygon;
    tipe: TipeLahan;
    asumsi?: AsumsiLahan;
    pola?: PolaLahan;
    /** Tanpa ini zona dibuat dari pola; dengan ini zona pengguna yang diisi. */
    zona?: ZonaLahanMasuk[];
    /** Gerbang dan pintu (≤ 6). */
    akses?: AksesLahanMasuk[];
    /** Posisi lift/tangga yang digeser sendiri (kos/apartemen, ≤ 100); tanpa ini inti ditempatkan otomatis. */
    inti?: IntiLahanMasuk[];
    /** Sisa lahan di luar semua zona menjadi taman (hanya kos/apartemen dengan zona sendiri). */
    isi_sisa_taman?: boolean;
    /** Area rawan banjir InaRISK bertingkat >= nilai ini (1–3) menjadi area larangan bangun otomatis. */
    larangan_banjir?: number;
    /** Isi lahan kosong di luar zona sendiri: 'rekomendasi' (parkir bila kurang, sisanya taman) atau 'taman'. */
    isi_sisa?: 'rekomendasi' | 'taman';
    /** Target jumlah (kamar/unit/rumah): lantai dan ukuran menyesuaikan. `kunci_ukuran` = ukuran tidak boleh berubah. */
    target?: { jumlah: number; kunci_ukuran?: boolean };
    persona?: Persona[];
};

/** [RUMUS] Hasil hitung kapasitas lahan: jumlah rumah/kamar/unit, lantai, luas tapak/lantai, dan rincian per tipe. */
export type KapasitasLahan = {
    jumlah: number;
    satuan: 'rumah' | 'kamar' | 'unit';
    lantai: number;
    lantai_maks: number;
    luas_tapak_m2: number;
    luas_lantai_m2: number;
    kepadatan_per_ha: number | null;
    /** Rumah tapak. */
    luas_kavling_m2?: number;
    luas_tapak_per_unit_m2?: number;
    luas_bangunan_per_unit_m2?: number;
    porsi_jalan_fasum?: number | null;
    /** Kos dan apartemen. */
    luas_per_unit_m2?: number;
    porsi_tapak?: number | null;
    unit_per_lantai?: number;
    /** Jumlah unit per tipe di semua lantai. */
    komposisi?: Partial<Record<TipeUnit, number>>;
    /** Slot parkir yang dibutuhkan (rasio x unit) dan yang muat; motor untuk kos, mobil untuk apartemen. */
    parkir?: { butuh: number; muat: number; jenis: 'motor' | 'mobil' | null; lantai: number };
    /**
     * Kos/apartemen 2 lantai ke atas: ruang inti dari slot unit di tepi koridor. `lift` = inti lift (berisi lift + tangga),
     * `tangga` = semua inti (tiap inti punya tangga), `slot` = slot unit per lantai yang dipakai. Tidak ada = tanpa inti.
     */
    inti?: {
        lift: number;
        tangga: number;
        slot: number;
        /** Posisi dari `inti[]` permintaan (digeser pengguna), bukan otomatis. */
        manual?: boolean;
        /** Unit/kamar per lantai yang lebih dari 20 m dari tangga terdekat (0 pada penempatan otomatis). */
        jauh?: number;
    };
    /** Rumah pribadi: luas bangunan yang dipakai/diminta/direkomendasikan, perkiraan kamar (indikatif), mobil carport, kolam. */
    pribadi?: {
        luas_bangunan_m2: number;
        luas_bangunan_diminta: number;
        rekomendasi_luas_bangunan: number;
        /** Luas yang diminta tidak muat di zona bangunan; rumah digambar sebesar yang muat. */
        tidak_muat: boolean;
        kamar_tidur: number;
        kamar_mandi: number;
        mobil: number;
        kolam_m2: number;
    };
};

/** Hasil pencarian target jumlah (null bila tidak ada target). Dipakai di `LahanResponse.target`. */
export type TargetLahan = {
    diminta: number;
    /** Jumlah yang diminta muat pada pengaturan ini. */
    tercapai: boolean;
    /** Jumlah yang dihasilkan (sama dengan diminta bila tercapai, selain itu jumlah maksimum yang muat). */
    jumlah: number;
    /** Jumlah terbanyak yang muat pada pengaturan ini (lantai maksimum, ukuran terkecil bila tidak dikunci). */
    maks: number;
    kunci_ukuran: boolean;
    /** Lantai yang dipakai (null untuk rumah tapak). */
    lantai: number | null;
    /** Ukuran yang menyesuaikan: lebar kavling (m), luas kamar (m²), atau luas rata-rata unit (m²). */
    ukuran: { nama: 'lebar_kavling' | 'luas_kamar' | 'luas_rata_unit'; nilai: number };
};

/**
 * [API] Respons POST /api/lahan (FR-23). Dihitung LahanController + Services/KapasitasLahan; luas/keliling dari PostGIS.
 * Berisi data lahan (luas, wilayah, zonasi RDTR, intensitas KDB/KLB, banjir), skor persona [FR-09], asumsi yang
 * benar-benar dipakai server, kapasitas, ringkasan kepatuhan, serta geometri hasil (zona, akses, isi kapasitas).
 */
export type LahanResponse = {
    luas_m2: number;
    keliling_m: number;
    pusat: { lat: number; lng: number };
    wilayah: string;
    wilayah_id: number;
    /** Zona RDTR paling luas di lahan (hanya DKI); porsi 0–1 dari luas lahan. */
    zonasi: { zona: string; subzona: string | null; porsi: number; sumber: string } | null;
    /** KDB dalam persen, KLB rasio; sumber 'asumsi' bila zona tidak tersedia. */
    intensitas: { kdb: number; klb: number; kdh: number | null; sumber: 'RDTR DKI 2022' | 'asumsi'; alternatif: 1 | 2; luas_persil_m2: number };
    banjir: { porsi_rawan: number; tingkat_maks: 1 | 2 | 3 | null; genangan_2020: boolean };
    match: Record<Persona, boolean>;
    terdekat: Record<Persona, { nama: string; meter: number } | null>;
    jumlah_fasilitas: Record<Persona, number>;
    kesimpulan: string[];
    tipe: TipeLahan;
    pola: PolaLahan;
    pola_tersedia: PolaLahan[];
    asumsi: AsumsiLahan;
    target: TargetLahan | null;
    kapasitas: KapasitasLahan;
    ringkasan: RingkasanLahan;
    zona: FeatureCollection<Polygon | MultiPolygon, ZonaLahanProps>;
    zona_manual: boolean;
    /** Akses yang dipakai, sudah ditempelkan ke tepi lahan (gerbang) atau tepi gedung (pintu). */
    akses: FeatureCollection<Point, AksesLahanProps>;
    /**
     * Fitur `jenis`: rumah tapak 'kavling' (varian 0–2) + 'jalan' + 'taman'; kos/apartemen 'unit' (`tipe`), 'koridor',
     * 'inti' (`fungsi`: 'lift' = lift + tangga, 'tangga', 'servis' = sisa tengah gedung; lift/tangga membawa `slot` = slot unit
     * yang dipakai; `id` = urutan inti, atau urutan pin `inti[]` bila posisinya manual), 'void', 'taman', 'parkir' (`lantai`), 'slot', 'lobi', 'jalur'; semua tipe 'akses' (jalan dari gerbang);
     * lahan sempit 'tapak'. Rumah pribadi: 'tapak' (rumah), 'parkir' + 'slot' (carport), 'kolam', 'taman', 'halaman', 'pagar'. Isi zona membawa `zona` (id zona); akses/lobi/jalur membawa `akses` (id akses).
     * 'taman'/'tapak' membawa `lantai`, `jumlah`, `satuan` untuk label.
     */
    geometri_kapasitas: FeatureCollection;
    catatan: string[];
};
