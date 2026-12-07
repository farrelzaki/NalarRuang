/** Komponen dasar design system NalarRuang (Ikon, Wordmark, Bintang, SimbolPeta, Toggle, Toast, keadaan). */
/*
 * Peran: "batu bata" UI yang dipakai ulang di hampir semua komponen (Peta.tsx, DetailLokasi, Pencarian,
 * PanelKananPeta, SimulatorRute, PanelLahan, PanelListing, MenuPersona, halaman Landing, dll.).
 * Berkas ini murni tampilan: tidak memanggil API, tidak menyentuh Leaflet/MapLibre, tidak menyimpan state global.
 *
 * Daftar isi (cari dengan Find):
 *   - Ikon        : ikon SVG dari kamus `ikon-data.ts`.
 *   - Wordmark    : logo teks "NalarRuang".
 *   - Bintang     : skor bintang 0-3 per persona [FR-09] (dipakai DetailLokasi).
 *   - SimbolPeta  : simbol kecil legenda layer [FR-20] (dipakai PanelKananPeta, DetailLokasi, MenuPersona).
 *   - Toggle      : saklar on/off (toggle layer [FR-03], opsi tol/ganjil-genap di Simulator Rute).
 *   - Toast       : pesan singkat melayang (Peta.tsx).
 *   - Memuat      : pemuat kata bergilir ("Menakar risiko banjir...") per konteks proses.
 *   - Keadaan     : kotak keadaan kosong / peringatan / galat / memuat.
 *   - PanelKanan  : kerangka panel kanan (judul + tombol tutup).
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useBahasa } from '@/lib/bahasa';
import { cx, type Simbol } from '@/lib/nalar';
import { IKON } from './ikon-data';

type IkonProps = { name: string; size?: number; strokeWidth?: number; color?: string; fill?: string; className?: string; label?: string; style?: CSSProperties };

/**
 * Ikon SVG bergaya Lucide (garis 24x24). `name` = kunci di kamus `IKON` (mis. 'map-pin', 'star').
 * Nama yang tidak dikenal -> tidak merender apa pun (null), bukan error.
 * Aksesibilitas: tanpa `label` ikon dianggap hiasan (aria-hidden); dengan `label` ia dibaca pembaca layar (role="img").
 */
export function Ikon({ name, size = 16, strokeWidth = 2, color = 'currentColor', fill = 'none', className, label, style }: IkonProps) {
    const node = IKON[name];
    if (!node) return null;
    return (
        <svg
            className={cx('nr-svg', className)}
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill={fill}
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden={label ? undefined : true}
            role={label ? 'img' : undefined}
            aria-label={label}
            style={style}
        >
            {node.map(([tag, attrs], i) => {
                // Nama tag dari data ('path', 'circle', 'rect', ...) dipakai langsung sebagai elemen JSX;
                // cast ke 'path' hanya untuk memuaskan TypeScript.
                const Tag = tag as 'path';
                return <Tag key={i} {...attrs} />;
            })}
        </svg>
    );
}

/** Logo teks "Nalar*Ruang*" (bagian "Ruang" miring lewat CSS `.nr-wordmark i`). */
export function Wordmark({ size, style }: { size?: number; style?: CSSProperties }) {
    return (
        <span className="nr-wordmark" style={{ ...(size ? { fontSize: size } : {}), ...style }}>
            Nalar<i>Ruang</i>
        </span>
    );
}

/**
 * [FR-09] Tampilan skor bintang 0-3 per persona (dipakai DetailLokasi / Point Inspector [FR-08]).
 * Komponen ini HANYA menggambar; angka skornya dihitung server (ambang jarak <=1,2 km = 3 bintang,
 * <=2,5 km = 2, <=5 km = 1) lalu dikirim lewat respons API.
 * @param score  skor dari server; dijepit ke rentang 0-3.
 * @param muted  true = warna pudar. BarisSkor (DetailLokasi) memakai `muted={!sesi}`: persona yang
 *               bukan bagian profil sesi pengguna ditampilkan pudar.
 */
export function Bintang({ score, muted }: { score: number; muted?: boolean }) {
    const { t } = useBahasa();
    // Jepit ke 0..3 agar nilai di luar rentang tidak merusak jumlah bintang yang diwarnai.
    const nilai = Math.max(0, Math.min(3, score));
    const warna = muted ? 'var(--star-muted)' : 'var(--star-on)';
    return (
        <span className="nr-stars" aria-hidden="true">
            {nilai === 0 && <span className="nr-stars__zero">{t('0 dari 3', '0 of 3')}</span>}
            {[0, 1, 2].map((i) => (
                <Ikon key={i} name="star" size={16} color={i < nilai ? warna : 'var(--slate-200)'} fill={i < nilai ? warna : 'none'} />
            ))}
        </span>
    );
}

/**
 * [FR-20] Simbol legenda layer peta (kotak poligon, garis rel, titik POI, ikon halte/tol).
 * `kind` = jenis simbol (tipe `Simbol` di lib/nalar). Warna di sini harus sama dengan gaya layer di
 * folder `Map/` agar legenda cocok dengan yang tergambar di peta.
 * Dipakai PanelKananPeta (daftar layer), DetailLokasi, dan MenuPersona (legenda).
 */
export function SimbolPeta({ kind, size = 16 }: { kind: Simbol; size?: number }) {
    const WARNA_TITIK: Record<string, string> = {
        kuliner: '#d97706',   // Kafe & Restoran (Oranye Amber)
        komersial: '#0284c7', // Mall & Belanja (Biru Langit)
    };

    // Render simbol berupa titik lingkaran untuk POI (Point)
    if (WARNA_TITIK[kind]) {
        return (
            <span
                style={{
                    width: '12px',
                    height: '12px',
                    borderRadius: '50%',
                    backgroundColor: WARNA_TITIK[kind],
                    display: 'inline-block',
                    flexShrink: 0,
                    border: '1.5px solid #ffffff',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                    alignSelf: 'center'
                }}
            />
        );
    }

    // Tiga "cetakan" simbol: garis putus-putus (jalur rel/trotoar), batang (MRT/LRT), kotak (area poligon,
    // `isi` = opasitas isian). Semua digambar di viewBox 16x16.
    const garis = (warna: string, d = '4 2.5') => <line x1={1} x2={15} y1={8} y2={8} style={{ stroke: warna, strokeWidth: 3, strokeDasharray: d }} />;
    const batang = (warna: string) => <rect x={0} y={6} width={16} height={4} rx={2} style={{ fill: warna }} />;
    const kotak = (warna: string, isi: number) => (
        <rect x={1.5} y={2.5} width={13} height={11} rx={2} style={{ fill: warna, fillOpacity: isi, stroke: warna, strokeWidth: 1.5 }} />
    );

    // Peta jenis simbol -> gambar SVG. Dikelompokkan per layer [FR-03]:
    // banjir/genangan = Historis & Risiko; udara-* = Kualitas Udara; rth/hijau = Ekosistem Mikro;
    // akses/trotoar/halte = Inklusivitas; krl-*/mrt/lrt/brt/tol/stasiun = Mobilitas & Transit;
    // waktu* = Mesin Waktu; rute/jalan-kaki = Simulator Rute; terpilih = wilayah yang sedang dipilih.
    const isi: Partial<Record<Simbol, ReactNode>> = {
        banjir: kotak('var(--map-banjir)', 0.3),
        'banjir-1': kotak('#f87171', 0.3),
        'banjir-2': kotak('#dc2626', 0.4),
        'banjir-3': kotak('#7f1d1d', 0.55),
        genangan: kotak('#1d4ed8', 0.35),
        legal: kotak('var(--map-legal)', 0.2),
        'udara-bersih': kotak('#4ade80', 0.45),
        'udara-sedang': kotak('#facc15', 0.45),
        'udara-tercemar': kotak('#f97316', 0.45),
        'udara-berbahaya': kotak('#b91c1c', 0.5),
        rth: kotak('#22c55e', 0.25), // <-- DITAMBAHKAN KEMBALI: Kotak poligon hijau untuk Taman & RTH
        hijau: <circle cx={8} cy={8} r={6} style={{ fill: 'var(--map-hijau)', fillOpacity: 0.8, stroke: 'var(--white)', strokeWidth: 2 }} />,
        akses: <circle cx={8} cy={8} r={6} style={{ fill: 'var(--map-akses)', stroke: 'var(--white)', strokeWidth: 2 }} />,
        halte: <image href="/images/peta/halte.png" x={2.5} y={0.5} width={11} height={15} />,
        'halte-brt': <image href="/images/peta/halte-brt.png" x={2} y={0} width={12} height={16} />,
        tol: <image href="/images/peta/tol.png" x={2} y={0} width={12} height={16} />,
        gg: batang('var(--rose-800)'),
        trotoar: garis('var(--map-akses)', '3 2.5'),
        mrt: batang('var(--map-mrt)'),
        lrt: batang('var(--map-lrt)'),
        'krl-bogor': garis('var(--map-krl-bogor)'),
        'krl-rangkas': garis('var(--map-krl-rangkas)'),
        'krl-cikarang': garis('var(--map-krl-cikarang)'),
        'krl-lain': garis('var(--map-krl-lain)'),
        'krl-tangerang': garis('var(--map-krl-tangerang)'),
        'krl-priok': garis('var(--map-krl-priok)'),
        'krl-bandara': garis('var(--map-krl-bandara)'),
        'lrt-jabodebek': (
            <>
                <rect x={0} y={3} width={16} height={4} rx={2} style={{ fill: 'var(--map-lrt-bekasi)' }} />
                <rect x={0} y={9} width={16} height={4} rx={2} style={{ fill: 'var(--map-lrt-cibubur)' }} />
            </>
        ),
        brt: (
            <>
                <line x1={1} x2={15} y1={5} y2={5} style={{ stroke: '#d62126', strokeWidth: 2.5 }} />
                <line x1={1} x2={15} y1={11} y2={11} style={{ stroke: '#2f489c', strokeWidth: 2.5 }} />
            </>
        ),
        'bus-kota': (
            <>
                <line x1={1} x2={15} y1={3.5} y2={3.5} style={{ stroke: '#0d9488', strokeWidth: 2.5 }} />
                <line x1={1} x2={15} y1={8} y2={8} style={{ stroke: '#d97706', strokeWidth: 2.5 }} />
                <line x1={1} x2={15} y1={12.5} y2={12.5} style={{ stroke: '#65a30d', strokeWidth: 2.5 }} />
            </>
        ),
        waktu: garis('var(--map-mrt)', '4 3'),
        'waktu-tol': garis('#e892a2', '4 3'),
        'waktu-stasiun': <circle cx={8} cy={8} r={5} style={{ fill: '#fbf9f6', stroke: 'var(--map-mrt)', strokeWidth: 2.5 }} />,
        stasiun: <circle cx={8} cy={8} r={5} style={{ fill: 'var(--map-stasiun)', stroke: 'var(--navy-900)', strokeWidth: 2 }} />,
        rute: (
            <g>
                <line x1={1} x2={15} y1={8} y2={8} style={{ stroke: 'var(--navy-900)', strokeWidth: 4, strokeLinecap: 'round' }} />
                <path d="M6.5 5.5 9 8 6.5 10.5" style={{ fill: 'none', stroke: 'var(--white)', strokeWidth: 1.4, strokeLinecap: 'round' }} />
            </g>
        ),
        'jalan-kaki': <line x1={2} x2={15} y1={8} y2={8} style={{ stroke: 'var(--navy-900)', strokeWidth: 3, strokeDasharray: '0.1 5', strokeLinecap: 'round' }} />,
        terpilih: <rect x={1.5} y={2.5} width={13} height={11} rx={2} style={{ fill: 'var(--navy-900)', fillOpacity: 0.08, stroke: 'var(--navy-900)', strokeWidth: 2 }} />,
    };

    return (
        <svg className="nr-svg" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
            {isi[kind]}
        </svg>
    );
}

/**
 * Saklar on/off (role="switch"). Bentuk visual sepenuhnya dari CSS `.nr-toggle` + `aria-checked`.
 * Dipakai untuk menyalakan layer [FR-03] (PanelKananPeta) dan opsi tol / ganjil-genap (SimulatorRute [FR-11]).
 */
export function Toggle({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange?: () => void }) {
    return <button type="button" className="nr-toggle" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={onChange} />;
}

/** Nada pesan toast: menentukan warna titik dan peran ARIA. */
export type NadaToast = 'info' | 'success' | 'warning' | 'danger';

/**
 * Pesan singkat melayang (dipakai Peta.tsx lewat fungsi `kabar(...)`, hilang sendiri setelah 4 detik).
 * Nada 'danger' memakai role="alert" (langsung dibacakan pembaca layar), selain itu role="status".
 */
export function Toast({ tone = 'info', children }: { tone?: NadaToast; children: ReactNode }) {
    const warna = { success: 'var(--status-success)', danger: 'var(--status-danger)', warning: 'var(--status-warning)', info: 'var(--navy-900)' }[tone];
    return (
        <div className="nr-toast" role={tone === 'danger' ? 'alert' : 'status'}>
            <span className="nr-toast__dot" style={{ background: warna }} />
            {children}
        </div>
    );
}

/**
 * Pemuat bergaya kata (evaluasi tim 29 Nov 2026): kata kerja bergilir sesuai proses, berkilau, dengan bintang
 * yang berdenyut. Tiap proses punya kosakatanya sendiri agar pengguna tahu apa yang sedang dikerjakan.
 */
export type KonteksMemuat = 'umum' | 'rekomendasi' | 'lokasi' | 'detail' | 'area' | 'rute' | 'lahan' | 'layer' | 'listing';

// Kosakata pemuat per konteks, pasangan [Indonesia, Inggris] yang diterjemahkan lewat t(...).
// Konteks dipilih pemanggil, mis. Pencarian memakai 'rekomendasi'/'lokasi', SimulatorRute 'rute', PanelLahan 'lahan'.
const KATA_MEMUAT: Record<KonteksMemuat, [string, string][]> = {
    umum: [['Menyiapkan data', 'Prepping the data'], ['Menyusun hasil', 'Assembling the results'], ['Hampir siap', 'Almost there']],
    rekomendasi: [['Menimbang persona', 'Weighing your personas'], ['Menyisir kelurahan', 'Combing through villages'], ['Membandingkan skor', 'Comparing scores'], ['Memeringkat Top 3', 'Ranking the Top 3'], ['Menakar kecocokan', 'Gauging the fit']],
    lokasi: [['Membuka gazetir', 'Opening the gazetteer'], ['Mencocokkan nama', 'Matching names'], ['Menelusuri peta', 'Scanning the map']],
    detail: [['Menakar risiko banjir', 'Gauging flood risk'], ['Mengukur jarak ke stasiun', 'Measuring the walk to stations'], ['Mengintip ruang hijau', 'Peeking at green space'], ['Menghitung bintang', 'Counting the stars'], ['Membaca zonasi', 'Reading the zoning']],
    area: [['Menjahit kelurahan', 'Stitching villages together'], ['Merata-ratakan skor', 'Averaging the scores'], ['Menimbang luas', 'Weighing the area']],
    rute: [['Merangkai rute', 'Stringing the route together'], ['Mencari stasiun terdekat', 'Finding the nearest stations'], ['Menimbang jalan tol', 'Weighing the toll roads'], ['Menghitung ongkos', 'Tallying the fares'], ['Membandingkan moda', 'Comparing modes']],
    lahan: [['Mengukur kavling', 'Measuring the plots'], ['Menata gedung', 'Arranging the buildings'], ['Menghitung parkir', 'Counting parking slots'], ['Membaca aturan zona', 'Reading the zoning rules'], ['Menumpuk lantai', 'Stacking the floors']],
    layer: [['Menggambar layer', 'Drawing the layer'], ['Mengambil data peta', 'Fetching map data'], ['Mewarnai peta', 'Colouring the map']],
    listing: [['Mencari rumah', 'Looking for homes'], ['Membuka etalase', 'Opening the listings'], ['Menyaring harga', 'Filtering by price']],
};

/** Indeks kata bergilir tiap ~1,8 detik. Diam bila prefers-reduced-motion. */
function useGilir(aktif: boolean, jeda = 1800) {
    const [i, setI] = useState(0);
    useEffect(() => {
        if (!aktif) return;
        setI(0);
        // Aksesibilitas: pengguna yang memilih "kurangi gerakan" melihat kata pertama saja (tidak bergilir).
        if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
        const id = window.setInterval(() => setI((n) => n + 1), jeda);
        return () => window.clearInterval(id);
    }, [aktif, jeda]);
    return i;
}

/** Bintang empat sudut yang berputar dan berdenyut; tanda khas pemuat NalarRuang. */
function BintangMemuat({ size = 16 }: { size?: number }) {
    return (
        <svg className="nr-memuat__bintang" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 1.5c.6 5.2 4.3 8.9 9.5 9.5v2c-5.2.6-8.9 4.3-9.5 9.5h-2c-.6-5.2-4.3-8.9-9.5-9.5v-2C5.7 10.4 9.4 6.7 10 1.5z" transform="translate(1 0)" fill="currentColor" />
        </svg>
    );
}

/** Pemuat kata: "✦ Menakar risiko banjir…" dengan kilau bergerak. `judul` (bila ada) tampil lebih dulu. */
export function Memuat({ konteks = 'umum', judul, kecil, className }: { konteks?: KonteksMemuat; judul?: string; kecil?: boolean; className?: string }) {
    const { t } = useBahasa();
    const i = useGilir(true);
    const kata = [...(judul ? [judul] : []), ...KATA_MEMUAT[konteks].map((k) => t(...k))];
    // Indeks terus naik; modulo membuat daftar kata berputar tanpa batas.
    const kini = kata[i % kata.length];
    return (
        <span className={cx('nr-memuat', kecil && 'nr-memuat--kecil', className)} role="status" aria-live="polite" aria-label={kini}>
            <BintangMemuat size={kecil ? 13 : 16} />
            {/* key={kini}: elemen dibuat ulang tiap kata berganti, jadi animasi CSS kilau diputar ulang. */}
            <span key={kini} className="nr-memuat__kata">
                {kini}
                <span className="nr-memuat__titik" aria-hidden="true">
                    <span>.</span>
                    <span>.</span>
                    <span>.</span>
                </span>
            </span>
        </span>
    );
}

/**
 * Kotak keadaan seragam untuk panel: 'kosong' (hasil tidak ada), 'peringatan', 'galat' (gagal memuat API),
 * 'memuat' (pemuat kata + kerangka skeleton). `action`/`onAction` = tombol opsional, mis. "Coba lagi".
 * Dipakai Pencarian, DetailLokasi, SimulatorRute, PanelLahan, PanelListing.
 */
export function Keadaan({ kind, title, text, action, onAction, konteks }: { kind: 'kosong' | 'peringatan' | 'galat' | 'memuat'; title?: string; text?: string; action?: string; onAction?: () => void; konteks?: KonteksMemuat }) {
    if (kind === 'memuat') {
        return (
            <div className="nr-state" aria-busy="true" style={{ flexDirection: 'column', gap: 10 }}>
                <Memuat konteks={konteks} judul={title} />
                <span className="nr-skeleton" style={{ width: '40%' }} />
                <span className="nr-skeleton" style={{ width: '85%' }} />
                <span className="nr-skeleton" style={{ width: '70%' }} />
            </div>
        );
    }
    // Ikon dan warna per jenis keadaan (variabel ini bukan peta geografis, hanya tabel pemetaan).
    const peta = { kosong: ['search-x', 'var(--ink-60)'], peringatan: ['triangle-alert', 'var(--amber-600)'], galat: ['circle-alert', 'var(--red-600)'] } as const;
    const [ikon, warna] = peta[kind];
    return (
        <div className="nr-state" role={kind === 'galat' ? 'alert' : 'status'}>
            <span className="nr-state__icon" style={{ color: warna }}>
                <Ikon name={ikon} size={16} />
            </span>
            <div>
                <p className="nr-state__title">{title}</p>
                <p className="nr-state__text">{text}</p>
                {action && (
                    <button type="button" className="nr-linkcaps nr-state__action" onClick={onAction}>
                        {action}
                    </button>
                )}
            </div>
        </div>
    );
}

/** Kerangka panel sisi kanan: kepala berjudul + tombol tutup (X) + isi. Dipakai PanelKananPeta (Layer, Profil Persona). */
export function PanelKanan({ title, className, onClose, children }: { title: string; className?: string; onClose: () => void; children: ReactNode }) {
    const { t } = useBahasa();
    return (
        <section className={cx('nr-rpanel', className)} aria-label={title}>
            <div className="nr-panelhead">
                <span className="nr-label">{title}</span>
                <button type="button" className="nr-iconbtn" aria-label={`${t('Tutup', 'Close')} ${title.toLowerCase()}`} onClick={onClose}>
                    <Ikon name="x" size={14} />
                </button>
            </div>
            <div className="nr-rpanel__body">{children}</div>
        </section>
    );
}
