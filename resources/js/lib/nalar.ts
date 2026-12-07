/**
 * Data bersama UI (design-system.md bagian 8, 11). ID persona dan layer mengikuti kontrak API (docs/SISTEM.md bagian 2).
 *
 * KAMUS DATA FRONTEND NalarRuang: konstanta persona, subpreferensi, layer + legenda, warna lin, sumber data,
 * serta penyimpanan sesi persona. Dipakai Pages/Peta.tsx, lib/api.ts, dan banyak komponen (MenuPersona,
 * PanelKananPeta, DetailLokasi, SimulatorRute, BilahAlat, Landing/Seksi).
 *
 * Daftar isi:
 *   - PERSONA_IDS, PERSONA           [FR-13][FR-19] tujuh persona dan teks kartunya
 *   - SUB_PERSONA, SUB_BAWAAN        [FR-09][SUBPREF] subpreferensi tiap persona (cermin PersonaScoring.php)
 *   - subKeParam, bacaSubSesi, simpanSubSesi   [SUBPREF][BR-6]
 *   - ISOCHRONE_MODES/MINUTES        [FR-08] pilihan jangkauan waktu tempuh
 *   - FRASA                          [FR-17] kalimat ringkasan per jumlah bintang 0-3
 *   - LAYERS, Simbol, SUBFITUR       [FR-03][FR-20] enam layer, legenda, dan penyaring sub-fitur
 *   - WARNA_LIN, SUMBER              warna jalur transit, daftar sumber data [DATA]
 *   - bacaPersonaSesi, simpanPersonaSesi       [FR-14][BR-6] persona di sessionStorage
 */
import type { LayerKey, Persona } from '@/types';
import type { Dwi } from './bahasa';

// [FR-13] ID persona yang sah (sama dengan nilai `persona[]` di API). Empat pertama dari SRS; family/wellness/investor fase 6.
export const PERSONA_IDS: Persona[] = ['commuter', 'driver', 'social_vibe', 'zen', 'family', 'wellness', 'investor'];

/** Teks dan ikon kartu persona (dialog awal sesi, panel profil persona). `tag`/`desc` dwibahasa [ID, EN]. */
export const PERSONA: Record<Persona, { label: string; ikon: string; no: string; tag: Dwi; desc: Dwi }> = {
    commuter: { label: 'Commuter', ikon: 'tram-front', no: '01', tag: ['Akses transit paling utama', 'Transit access comes first'], desc: ['Mengutamakan akses transit, seperti stasiun dan halte.', 'Prioritises transit access, such as stations and bus stops.'] },
    driver: { label: 'Driver', ikon: 'car', no: '02', tag: ['Dekat Gerbang Tol', 'Toll Gate Nearby'], desc: ['Mengutamakan jangkauan waktu tempuh (isochrone) menuju gerbang tol terdekat.', 'Prioritises travel-time reach (isochrone) to the nearest toll gates.'] },
    social_vibe: { label: 'Social & Vibe', ikon: 'coffee', no: '03', tag: ['Dekat seru-serunya kota', 'Close to the city buzz'], desc: ['Mengutamakan hiburan, kafe, dan restoran.', 'Prioritises entertainment, cafés, and restaurants.'] },
    zen: { label: 'Zen', ikon: 'leaf', no: '04', tag: ['Tenang, hijau, bebas banjir', 'Quiet, green, flood-free'], desc: ['Mengutamakan akses ruang terbuka hijau, taman, perpustakaan, serta lokasi bebas dari risiko banjir.', 'Prioritises access to green open space, parks, libraries, and flood-free locations.'] },
    family: { label: 'Family', ikon: 'house', no: '05', tag: ['Sekolah, ibadah, kebutuhan harian', 'Schools, worship, daily needs'], desc: ['Mengutamakan sekolah, tempat ibadah, pasar dan minimarket, serta taman bermain di dekat rumah.', 'Prioritises schools, places of worship, markets and convenience stores, and playgrounds near home.'] },
    wellness: { label: 'Wellness', ikon: 'accessibility', no: '06', tag: ['Sehat dan bugar', 'Healthy and active'], desc: ['Mengutamakan rumah sakit, puskesmas, apotek, sarana olahraga, dan trotoar yang ramah kursi roda.', 'Prioritises hospitals, clinics, pharmacies, sports facilities, and wheelchair-friendly sidewalks.'] },
    investor: { label: 'Investor', ikon: 'landmark', no: '07', tag: ['Zonasi dan proyek masa depan', 'Zoning and future projects'], desc: ['Mengutamakan zona RDTR yang cocok untuk hunian, KDB/KLB, dan kedekatan dengan proyek infrastruktur Mesin Waktu.', 'Prioritises residential RDTR zoning, building ratios (KDB/KLB), and proximity to Time Machine infrastructure projects.'] },
};

/**
 * Subpreferensi tiap persona (fase 6), sama dengan PersonaScoring::SUB di server. `grup` = judul kelompok di
 * dropdown. Pilihan hanya hidup di sesi klien (BR-6) dan dikirim sebagai `sub[]=persona.kunci`.
 * [FR-09][SUBPREF] Bila daftar ini diubah, PersonaScoring::SUB di server harus diubah juga (kunci harus sama).
 */
export const SUB_PERSONA: Record<Persona, { kunci: string; label: Dwi; grup?: Dwi }[]> = {
    commuter: [
        { kunci: 'krl', label: ['KRL', 'KRL'] },
        { kunci: 'mrt', label: ['MRT', 'MRT'] },
        { kunci: 'lrt', label: ['LRT', 'LRT'] },
        { kunci: 'halte_tj', label: ['Halte TransJakarta', 'TransJakarta stop'] },
        { kunci: 'bus_kota', label: ['Bus kota Bodetabek', 'Bodetabek city bus'] },
    ],
    driver: [
        { kunci: 'tol', label: ['Gerbang tol', 'Toll gate'] },
        { kunci: 'spbu', label: ['SPBU', 'Petrol station'] },
        { kunci: 'hindari_gg', label: ['Hindari ganjil-genap', 'Avoid odd-even roads'] },
    ],
    social_vibe: [
        { kunci: 'kafe', label: ['Kafe', 'Café'] },
        { kunci: 'restoran', label: ['Restoran', 'Restaurant'] },
        { kunci: 'cepat_saji', label: ['Cepat saji', 'Fast food'] },
        { kunci: 'mal', label: ['Mal', 'Mall'] },
        { kunci: 'hiburan', label: ['Hiburan', 'Entertainment'] },
    ],
    zen: [
        { kunci: 'taman', label: ['Taman/RTH', 'Parks/green space'] },
        { kunci: 'udara', label: ['Udara bersih', 'Clean air'] },
        { kunci: 'bebas_banjir', label: ['Bebas banjir', 'Flood-free'] },
        { kunci: 'perpustakaan', label: ['Perpustakaan', 'Library'] },
    ],
    family: [
        { kunci: 'paud', label: ['PAUD/TK', 'Preschool'], grup: ['Pendidikan', 'Education'] },
        { kunci: 'sd', label: ['SD', 'Primary school'], grup: ['Pendidikan', 'Education'] },
        { kunci: 'smp', label: ['SMP', 'Junior high'], grup: ['Pendidikan', 'Education'] },
        { kunci: 'sma', label: ['SMA/SMK', 'Senior high'], grup: ['Pendidikan', 'Education'] },
        { kunci: 'pesantren', label: ['Pesantren', 'Islamic boarding school'], grup: ['Pendidikan', 'Education'] },
        { kunci: 'kampus', label: ['Kampus', 'University'], grup: ['Pendidikan', 'Education'] },
        { kunci: 'bimbel', label: ['Bimbel', 'Tutoring centre'], grup: ['Pendidikan', 'Education'] },
        { kunci: 'masjid', label: ['Masjid', 'Mosque'], grup: ['Ibadah', 'Worship'] },
        { kunci: 'gereja', label: ['Gereja', 'Church'], grup: ['Ibadah', 'Worship'] },
        { kunci: 'pura', label: ['Pura', 'Hindu temple'], grup: ['Ibadah', 'Worship'] },
        { kunci: 'vihara', label: ['Vihara', 'Buddhist temple'], grup: ['Ibadah', 'Worship'] },
        { kunci: 'klenteng', label: ['Klenteng', 'Chinese temple'], grup: ['Ibadah', 'Worship'] },
        { kunci: 'pasar', label: ['Pasar', 'Market'], grup: ['Kebutuhan harian', 'Daily needs'] },
        { kunci: 'supermarket', label: ['Supermarket', 'Supermarket'], grup: ['Kebutuhan harian', 'Daily needs'] },
        { kunci: 'minimarket', label: ['Minimarket', 'Convenience store'], grup: ['Kebutuhan harian', 'Daily needs'] },
        { kunci: 'atm', label: ['ATM/bank', 'ATM/bank'], grup: ['Kebutuhan harian', 'Daily needs'] },
        { kunci: 'pos', label: ['Kantor pos', 'Post office'], grup: ['Kebutuhan harian', 'Daily needs'] },
        { kunci: 'bermain', label: ['Taman bermain', 'Playground'], grup: ['Bermain', 'Play'] },
    ],
    wellness: [
        { kunci: 'rs', label: ['Rumah sakit', 'Hospital'], grup: ['Kesehatan', 'Health'] },
        { kunci: 'klinik', label: ['Puskesmas/klinik', 'Clinic'], grup: ['Kesehatan', 'Health'] },
        { kunci: 'apotek', label: ['Apotek', 'Pharmacy'], grup: ['Kesehatan', 'Health'] },
        { kunci: 'gym', label: ['Gym', 'Gym'], grup: ['Kebugaran', 'Fitness'] },
        { kunci: 'olahraga', label: ['Gelanggang & lapangan', 'Sports centre & pitch'], grup: ['Kebugaran', 'Fitness'] },
        { kunci: 'kolam_renang', label: ['Kolam renang', 'Swimming pool'], grup: ['Kebugaran', 'Fitness'] },
        { kunci: 'trotoar', label: ['Trotoar & akses kursi roda', 'Sidewalks & wheelchair access'], grup: ['Aksesibilitas', 'Accessibility'] },
    ],
    investor: [
        { kunci: 'zona', label: ['Zona RDTR', 'RDTR zoning'] },
        { kunci: 'kdb_klb', label: ['KDB/KLB', 'Building ratios (KDB/KLB)'] },
        { kunci: 'proyek', label: ['Proyek Mesin Waktu', 'Time Machine projects'] },
    ],
};

/** Subpreferensi bawaan (sama dengan PersonaScoring::SUB_BAWAAN); persona lama = perilaku sebelum fase 6. */
export const SUB_BAWAAN: Record<Persona, string[]> = {
    commuter: ['krl', 'mrt', 'lrt'],
    driver: ['tol'],
    social_vibe: ['kafe', 'restoran', 'cepat_saji', 'mal', 'hiburan'],
    zen: ['taman', 'udara'],
    family: ['sd', 'smp', 'masjid', 'gereja', 'pura', 'vihara', 'klenteng', 'pasar', 'minimarket', 'bermain'],
    wellness: ['rs', 'klinik', 'apotek', 'olahraga'],
    investor: ['zona', 'kdb_klb', 'proyek'],
};

/** Pilihan subpreferensi per persona, mis. { commuter: ['krl', 'halte_tj'] }. Persona yang tidak ada = bawaan. */
export type SubPilihan = Partial<Record<Persona, string[]>>;

/**
 * Nilai `sub[]` untuk API: hanya persona yang pilihannya berbeda dari bawaan, urut sesuai SUB_PERSONA.
 * [SUBPREF] Contoh: { commuter: ['krl','halte_tj'] } -> ['commuter.krl', 'commuter.halte_tj'].
 * Dipanggil lib/api.ts tiap /api/search dan /api/inspect. Pilihan kosong dilewati (server memakai bawaan).
 */
export function subKeParam(sub: SubPilihan): string[] {
    const keluar: string[] = [];
    for (const p of PERSONA_IDS) {
        const pilih = sub[p];
        if (!pilih?.length) continue;
        // Urutkan mengikuti SUB_PERSONA agar perbandingan dengan bawaan tidak bergantung urutan klik.
        const urut = SUB_PERSONA[p].map((s) => s.kunci).filter((k) => pilih.includes(k));
        // Sama dengan bawaan: tidak perlu dikirim (URL lebih pendek, hasil sama).
        if (urut.join() === SUB_BAWAAN[p].join()) continue;
        urut.forEach((k) => keluar.push(`${p}.${k}`));
    }
    return keluar;
}

// [BR-6] Kunci sessionStorage subpreferensi: hilang saat tab ditutup, tidak pernah ke cookie/basis data.
const KUNCI_SUB = 'nalarruang.sub';

/** [SUBPREF][BR-6] Baca subpreferensi dari sessionStorage; JSON rusak atau penyimpanan diblokir -> {} (semua bawaan). */
export function bacaSubSesi(): SubPilihan {
    try {
        const v = JSON.parse(sessionStorage.getItem(KUNCI_SUB) ?? '{}');
        return v && typeof v === 'object' ? (v as SubPilihan) : {};
    } catch {
        return {};
    }
}

/** [SUBPREF][BR-6] Simpan subpreferensi ke sessionStorage (dipanggil Peta.tsx saat dialog persona / panel profil diubah). */
export function simpanSubSesi(sub: SubPilihan): void {
    try {
        sessionStorage.setItem(KUNCI_SUB, JSON.stringify(sub));
    } catch {
        /* tanpa sessionStorage: pilihan hanya di memori */
    }
}

// [FR-08] Moda isochrone (nama costing Valhalla) dan pilihan menitnya untuk alat Titik.
export type IsochroneMode = 'pedestrian' | 'bicycle' | 'auto';

export const ISOCHRONE_MODES: { value: IsochroneMode; label: Dwi }[] = [
    { value: 'pedestrian', label: ['Jalan Kaki', 'Walking'] },
    { value: 'bicycle', label: ['Sepeda', 'Cycling'] },
    { value: 'auto', label: ['Mobil', 'Driving'] },
];

export const ISOCHRONE_MINUTES = [5, 10, 15] as const;

/** [FR-17] Kalimat ringkasan per jumlah bintang: indeks 0 = 0 bintang ... indeks 3 = 3 bintang. */
export const FRASA: Dwi[] = [
    ['Belum mendukung aktivitasmu, pertimbangkan lokasi lain.', 'Does not support your activities yet, consider another location.'],
    ['Mungkin kurang optimal, pertimbangkan lokasi lain.', 'May be less than ideal, consider another location.'],
    ['Cukup mendukung aktivitasmu.', 'Reasonably supports your activities.'],
    ['Sangat mendukung aktivitasmu!', 'Strongly supports your activities!'],
];

// ===== [BAGIAN] Layer, legenda, dan sub-fitur peta =====

/** [FR-20] Kunci simbol legenda; juga kunci SUBFITUR untuk menyembunyikan sub-fitur per layer. */
export type Simbol =
    | 'banjir' | 'banjir-1' | 'banjir-2' | 'banjir-3' | 'genangan' | 'hijau' | 'rth' | 'perpus' | 'kuliner' | 'komersial' | 'akses' | 'trotoar' | 'mrt' | 'lrt' | 'krl-bogor' | 'krl-rangkas'
    | 'udara-bersih' | 'udara-sedang' | 'udara-tercemar' | 'udara-berbahaya'
    | 'krl-cikarang' | 'krl-lain' | 'krl-tangerang' | 'krl-priok' | 'krl-bandara' | 'lrt-jabodebek' | 'brt' | 'bus-kota' | 'stasiun' | 'halte' | 'halte-brt' | 'tol' | 'gg' | 'waktu' | 'waktu-tol' | 'waktu-stasiun' | 'legal' | 'rute' | 'jalan-kaki' | 'terpilih' | 'isochrone';

/**
 * [FR-03][FR-20] Enam layer peta (urutan tampil di panel Layer) beserta deskripsi dan legendanya.
 * `key` = layer_id di GET /api/layers/{layer_id}. Ambang indeks banjir (0,50/0,61/0,81) dan pembagian kelas
 * PM2.5 (40%/40%/20%) hanya teks legenda; pengelompokannya dilakukan di data/server.
 */
export const LAYERS: { key: LayerKey; title: Dwi; desc: Dwi; grid?: boolean; legend: [Simbol, Dwi][] }[] = [
    { key: 'historis_risiko', title: ['Historis & Risiko', 'History & Risk'], desc: ['Merah: kerawanan banjir menurut bentuk lahan (indeks InaRISK 0–1, bukan persen peluang dan bukan riwayat). Biru: banjir yang benar-benar terjadi.', 'Red: flood susceptibility from landform (InaRISK index 0–1, not a probability or history). Blue: floods that actually happened.'],
      legend: [
          ['banjir-1', ['Cukup rawan tergenang, indeks 0,50–0,60 (merah cerah).', 'Somewhat flood-prone, index 0.50–0.60 (light red).']],
          ['banjir-2', ['Rawan tergenang, indeks 0,61–0,80 (merah medium).', 'Flood-prone, index 0.61–0.80 (medium red).']],
          ['banjir-3', ['Sangat rawan tergenang, indeks 0,81–1,00 (merah pekat).', 'Highly flood-prone, index 0.81–1.00 (dark red).']],
          ['genangan', ['Pernah tergenang saat banjir 1 Januari 2020 (biru, BNPB).', 'Flooded on 1 January 2020 (blue, BNPB).']],
      ] },
    { key: 'ekosistem', title: ['Ekosistem Mikro', 'Micro Ecosystem'], desc: ['Kafe, restoran, mal, perpustakaan, dan ruang hijau.', 'Cafés, restaurants, malls, libraries, and green space.'],
      legend: [
          ['rth', ['Taman & RTH (Hijau)', 'Parks & Green Open Space (Green)']],
          ['kuliner', ['Kafe & Restoran (Oranye Amber)', 'Cafés & Restaurants (Amber Orange)']],
          ['komersial', ['Mall & Belanja (Biru Sky)', 'Malls & Shopping (Sky Blue)']],
      ] },
    { key: 'kualitas_udara', title: ['Kualitas Udara', 'Air Quality'], desc: ['Rata-rata tahunan PM2.5 per kelurahan (satelit 2024), untuk persona Zen. Kelas relatif antarkelurahan Jabodetabek; semuanya masih di atas baku mutu tahunan 15 µg/m³.', 'Annual average PM2.5 per neighbourhood (2024 satellite), for the Zen persona. Classes are relative across Greater Jakarta; all are still above the 15 µg/m³ annual standard.'],
      legend: [
          ['udara-bersih', ['Relatif bersih: 40% kelurahan dengan PM2.5 terendah (hijau).', 'Relatively clean: the 40% of neighbourhoods with the lowest PM2.5 (green).']],
          ['udara-sedang', ['Sedang: 40% berikutnya (kuning).', 'Moderate: the next 40% (yellow).']],
          ['udara-tercemar', ['Relatif tercemar: 20% dengan PM2.5 tertinggi (oranye).', 'Relatively polluted: the 20% with the highest PM2.5 (orange).']],
      ] },
    { key: 'inklusivitas', title: ['Inklusivitas', 'Inclusivity'], desc: ['Aksesibilitas pedestrian dan fasilitas umum.', 'Pedestrian accessibility and public facilities.'],
      legend: [['trotoar', ['Trotoar dan akses pedestrian layak.', 'Proper sidewalks and pedestrian access.']], ['akses', ['Titik akses dan halte ramah kursi roda.', 'Wheelchair-friendly access points and stops.']]] },
    { key: 'mobilitas', title: ['Mobilitas & Transit', 'Mobility & Transit'], desc: ['Halte, stasiun KRL/MRT/LRT, dan rute eksisting (garis tak putus).', 'Bus stops, KRL/MRT/LRT stations, and existing routes (solid lines).'], grid: true,
      legend: [['mrt', ['MRT Lin Utara-Selatan (merah).', 'MRT North-South Line (red).']], ['krl-bogor', ['KRL Lin Bogor (merah).', 'KRL Bogor Line (red).']], ['krl-rangkas', ['KRL Lin Rangkasbitung (hijau).', 'KRL Rangkasbitung Line (green).']], ['krl-cikarang', ['KRL Lin Cikarang (biru muda).', 'KRL Cikarang Line (light blue).']], ['krl-tangerang', ['KRL Lin Tangerang (cokelat).', 'KRL Tangerang Line (brown).']], ['krl-priok', ['KRL Lin Tanjung Priok (merah muda).', 'KRL Tanjung Priok Line (pink).']], ['krl-bandara', ['KA Bandara Soekarno-Hatta (biru tua).', 'Soekarno-Hatta Airport Rail (navy).']], ['lrt', ['LRT Jakarta (oranye).', 'LRT Jakarta (orange).']], ['lrt-jabodebek', ['LRT Jabodebek Bekasi (hijau tua) & Cibubur (biru tua).', 'LRT Jabodebek Bekasi (dark green) & Cibubur (dark blue).']], ['brt', ['Rute BRT TransJakarta (warna koridor).', 'TransJakarta BRT routes (corridor colours).']], ['bus-kota', ['Bus kota Bodetabek: Biskita Trans Pakuan (hijau tosca), Trans Tangerang Tayo (oranye tua), Bus Bekasi Keren (hijau limau).', 'Bodetabek city buses: Biskita Trans Pakuan (teal), Trans Tangerang Tayo (amber), Bus Bekasi Keren (lime).']], ['stasiun', ['Stasiun transit.', 'Transit station.']], ['halte-brt', ['Halte BRT TransJakarta (perbesar peta).', 'TransJakarta BRT stop (zoom in).']], ['halte', ['Halte bus lain, termasuk Biskita (perbesar peta).', 'Other bus stops, incl. Biskita (zoom in).']], ['tol', ['Gerbang tol.', 'Toll gate.']], ['gg', ['Ruas ganjil-genap DKI (perbesar peta).', 'Jakarta odd-even roads (zoom in).']]] },
    { key: 'mesin_waktu', title: ['Mesin Waktu', 'Time Machine'], desc: ['Proyek infrastruktur dan tata ruang masa depan (garis putus-putus).', 'Future infrastructure and spatial planning projects (dashed lines).'],
      legend: [['waktu', ['Proyek MRT, LRT, dan kereta (garis putus-putus sesuai warna lin), tampil mulai tahun targetnya. Rencana JUTPI3 tanpa tahun tampil di 2045.', 'MRT, LRT, and rail projects (dashed in matching line colour), shown from their target year. JUTPI3 plans without a year appear at 2045.']], ['waktu-tol', ['Proyek jalan tol, tampil mulai tahun targetnya.', 'Toll road projects, shown from their target year.']], ['waktu-stasiun', ['Stasiun rencana (perbesar peta).', 'Planned station (zoom in).']]] },
];

/** Warna lin untuk langkah rute (sama dengan token peta di tokens.css). */
export const WARNA_LIN: Record<string, string> = {
    bogor: 'var(--map-krl-bogor)',
    rangkas: 'var(--map-krl-rangkas)',
    cikarang: 'var(--map-krl-cikarang)',
    tangerang: 'var(--map-krl-tangerang)',
    priok: 'var(--map-krl-priok)',
    bandara: 'var(--map-krl-bandara)',
    lain: 'var(--map-krl-lain)',
    mrt: 'var(--map-mrt)',
    lrt: 'var(--map-lrt)',
    'lrt-jakarta': 'var(--map-lrt)',
    'lrt-bekasi': 'var(--map-lrt-bekasi)',
    'lrt-cibubur': 'var(--map-lrt-cibubur)',
    kalayang: 'var(--map-kalayang)',
    tj: 'var(--navy-900)',
};

type Prop = Record<string, unknown>;
// Lin KRL yang punya warna sendiri di legenda; lin lain jatuh ke 'krl-lain'.
const KRL_UTAMA = ['bogor', 'rangkas', 'cikarang', 'tangerang', 'priok', 'bandara'];

/**
 * [FR-02][FR-20] Penyaring sub-fitur: tiap simbol legenda -> predikat atas `properties` fitur GeoJSON.
 * Pages/Peta.tsx (layerTampil) membuang fitur yang cocok dengan simbol yang dimatikan pengguna di panel Layer.
 * Pencocokan memakai properti `jenis`, `kategori`, `lin`, `tingkat`, `moda`, `brt` dari GeoJSON layer.
 */
export const SUBFITUR: Partial<Record<Simbol, (p: Prop) => boolean>> = {
    'udara-bersih': (p) => p.jenis === 'udara' && p.kategori === 'sehat',
    'udara-sedang': (p) => p.jenis === 'udara' && p.kategori === 'kurang_sehat',
    'udara-tercemar': (p) => p.jenis === 'udara' && p.kategori === 'tidak_sehat',
    'udara-berbahaya': (p) => p.jenis === 'udara' && p.kategori === 'berbahaya',
    banjir: (p) => p.jenis === 'banjir_tampil',
    'banjir-1': (p) => p.jenis === 'banjir_tampil' && p.tingkat === 1,
    'banjir-2': (p) => p.jenis === 'banjir_tampil' && p.tingkat === 2,
    'banjir-3': (p) => p.jenis === 'banjir_tampil' && p.tingkat === 3,
    genangan: (p) => p.jenis === 'genangan',
    rth: (p) => p.jenis === 'rth',
    kuliner: (p) => p.jenis === 'poi' && ['kafe', 'cafe', 'restoran', 'restaurant', 'kuliner', 'makanan', 'fast_food', 'kedai', 'kopi', 'coffee'].some(k => String(p.kategori ?? '').toLowerCase().includes(k)),
    // POI komersial: kategori berbau belanja, ATAU POI apa pun yang kategorinya tidak memuat kafe/cafe/restoran/
    // restaurant/perpus/library/taman/rth (kategori sisa ikut ke sini). Catatan: 'kuliner', 'makanan', 'kopi' dst.
    // tidak ada di daftar pengecualian, jadi POI kuliner semacam itu juga lolos sebagai komersial.
    komersial: (p) => p.jenis === 'poi' && ['mal', 'mall', 'belanja', 'toko', 'pasar', 'supermarket', 'komersial', 'plaza', 'swalayan', 'trade'].some(k => String(p.kategori ?? '').toLowerCase().includes(k) || !['kafe', 'cafe', 'restoran', 'restaurant', 'perpus', 'library', 'taman', 'rth'].some(x => String(p.kategori ?? '').toLowerCase().includes(x))),
    trotoar: (p) => p.jenis === 'trotoar',
    akses: (p) => p.jenis === 'akses',
    mrt: (p) => p.jenis === 'mrt',
    lrt: (p) => p.jenis === 'lrt' && !['lrt-bekasi', 'lrt-cibubur'].includes(String(p.lin)),
    'lrt-jabodebek': (p) => p.jenis === 'lrt' && ['lrt-bekasi', 'lrt-cibubur'].includes(String(p.lin)),
    'krl-tangerang': (p) => p.jenis === 'krl' && p.lin === 'tangerang',
    'krl-priok': (p) => p.jenis === 'krl' && p.lin === 'priok',
    'krl-bandara': (p) => p.jenis === 'krl' && p.lin === 'bandara',
    brt: (p) => p.jenis === 'brt',
    'bus-kota': (p) => p.jenis === 'bus',
    'krl-bogor': (p) => p.jenis === 'krl' && p.lin === 'bogor',
    'krl-rangkas': (p) => p.jenis === 'krl' && p.lin === 'rangkas',
    'krl-cikarang': (p) => p.jenis === 'krl' && p.lin === 'cikarang',
    'krl-lain': (p) => p.jenis === 'krl' && !KRL_UTAMA.includes(String(p.lin)),
    stasiun: (p) => p.jenis === 'stasiun',
    'halte-brt': (p) => p.jenis === 'halte' && p.brt === true,
    halte: (p) => p.jenis === 'halte' && p.brt !== true,
    tol: (p) => p.jenis === 'tol',
    gg: (p) => p.jenis === 'ganjil_genap',
    waktu: (p) => p.jenis === 'proyek' && p.moda !== 'tol',
    'waktu-tol': (p) => p.jenis === 'proyek' && p.moda === 'tol',
    'waktu-stasiun': (p) => p.jenis === 'stasiun_rencana',
};

/** [DATA][FR-22] Daftar sumber data dan lisensi yang ditampilkan di landing page (Components/Landing/Seksi.tsx). */
export const SUMBER: { nama: string; logo?: string }[] = [
    { nama: 'InaRISK (BNPB)', logo: '/images/logo/bnpb.png' },
    { nama: 'Batas desa BIG', logo: '/images/logo/big.png' },
    { nama: 'Pantau Banjir Jakarta', logo: '/images/logo/jakarta.png' },
    { nama: 'Overpass API (OSM)', logo: '/images/logo/osm.png' },
    { nama: 'Commute Data Platform', logo: '/images/logo/commute-data.png' },
    { nama: 'GTFS TransJakarta', logo: '/images/logo/transjakarta.png' },
    { nama: 'Biskita Trans Pakuan', logo: '/images/logo/trans-pakuan.png' },
    { nama: 'RDTR DKI Jakarta 2022', logo: '/images/logo/jakarta.png' },
    { nama: 'BNPB genangan banjir 2020', logo: '/images/logo/bnpb.png' },
    { nama: 'SatPM PM2.5 (ACAG, CC BY 4.0)' },
    { nama: 'Opentransum' },
    { nama: 'JUTPI3 2045 via ModaHub (CC BY-NC 4.0)' },
];

/** Gabung nama kelas CSS, membuang nilai falsy: cx('a', aktif && 'b') -> 'a b' atau 'a'. */
export function cx(...kelas: (string | false | null | undefined)[]): string {
    return kelas.filter(Boolean).join(' ');
}

/** Format rupiah gaya Indonesia: 15000 -> "Rp 15.000". */
export function rupiah(n: number): string {
    return 'Rp ' + n.toLocaleString('id-ID');
}

// ===== [BAGIAN] Persona sesi [FR-14][BR-6] =====
// Persona hanya di sessionStorage tab ini: hilang saat tab ditutup, tidak ke cookie, tidak dikirim untuk disimpan server.
const KUNCI_PERSONA = 'nalarruang.persona';

/**
 * [FR-14][BR-6] Baca persona sesi. null = belum memilih -> Peta.tsx membuka dialog persona [FR-13].
 * ID yang tidak dikenal (mis. diubah manual) dibuang.
 */
export function bacaPersonaSesi(): Persona[] | null {
    try {
        const v = JSON.parse(sessionStorage.getItem(KUNCI_PERSONA) ?? 'null');
        return Array.isArray(v) && v.length ? v.filter((p: string) => (PERSONA_IDS as string[]).includes(p)) : null;
    } catch {
        return null;
    }
}

/** [FR-14][FR-19][BR-6] Simpan persona ke sessionStorage. false bila gagal (Peta.tsx lalu menampilkan toast galat). */
export function simpanPersonaSesi(p: Persona[]): boolean {
    try {
        sessionStorage.setItem(KUNCI_PERSONA, JSON.stringify(p));
        return true;
    } catch {
        return false;
    }
}