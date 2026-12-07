/**
 * Drawer menu (8.14, FR-18–21) dan dialog persona onboarding (8.15, FR-13, FR-14).
 *
 * Isi berkas:
 *   - DrawerMenu    [FR-18] menu utama (dibuka tombol merek di peta) dengan tab Panduan, Legenda, Tentang.
 *   - IsiLegenda    [FR-20] legenda simbol tiap kelompok layer.
 *   - IsiTentang    [FR-21] tab Tentang: istilah, sumber data, atribusi, catatan.
 *   - AtribusiPeta  [DATA] atribusi lisensi peta dasar & data.
 *   - DialogPersona [FR-13] [FR-14] dialog awal sesi: pilih mode Newbie/Pro, persona, dan subpreferensi.
 *
 * Dipakai oleh Pages/Peta.tsx (DrawerMenu saat state `drawer` terisi; DialogPersona saat persona sesi belum ada).
 * [FR-19] Mengubah persona kapan saja dilakukan lewat PanelProfilPersona (PanelKananPeta.tsx), bukan dari drawer.
 * [BR-6] Komponen di sini tidak menyimpan persona; hasil pilihan diserahkan ke onMulai, lalu Peta.tsx
 * menyimpannya ke sessionStorage lewat lib/nalar.ts.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Persona } from '@/types';
import { PilihBahasa, useBahasa, type Dwi } from '@/lib/bahasa';
import { PERSONA, PERSONA_IDS, SUMBER, type Simbol, type SubPilihan } from '@/lib/nalar';
import { PilihSub } from './PilihSub';
import type { ModePengguna } from './TipsPemula';
import { Ikon, SimbolPeta, Wordmark } from './Dasar';
import { DAFTAR_PAKET, type PaketPanduan } from './Panduan';

// ===== [BAGIAN] Drawer menu utama [FR-18] =====

/** Tab Persona diganti Panduan (evaluasi 29 Nov 2026): persona tetap bisa diubah lewat tombol Persona di peta. */
export type TabMenu = 'panduan' | 'legenda' | 'tentang';

/** Props DrawerMenu (semua dikendalikan Pages/Peta.tsx); lihat docblock DrawerMenu. */
type DrawerProps = {
    mode: ModePengguna | null;
    onMode: (m: ModePengguna) => void;
    tab: TabMenu;
    onTab: (t: TabMenu) => void;
    onTutup: () => void;
    onPanduan: (paket: PaketPanduan) => void;
};

/**
 * [FR-18] Drawer menu utama.
 * Props: tab/onTab (tab aktif, dikendalikan induk), mode/onMode ([MODE-PEMULA] ganti Newbie/Pro),
 * onPanduan (mulai tur panduan paket tertentu), onTutup (tutup drawer).
 * Efek samping: fokus ke tombol tutup saat dibuka (aksesibilitas) dan tombol Escape menutup drawer.
 */
export function DrawerMenu({ tab, onTab, onTutup, onPanduan, mode, onMode }: DrawerProps) {
    const { t } = useBahasa();
    const tutupRef = useRef<HTMLButtonElement>(null);
    // Pasang pendengar Escape selama drawer terbuka; dilepas lagi saat drawer ditutup (cleanup).
    useEffect(() => {
        tutupRef.current?.focus();
        const esc = (e: KeyboardEvent) => e.key === 'Escape' && onTutup();
        window.addEventListener('keydown', esc);
        return () => window.removeEventListener('keydown', esc);
    }, [onTutup]);

    // Daftar tab: [kunci, label terjemahan, nama ikon].
    // Catatan tab Panduan (JSX di bawah): bila mode belum pernah dipilih (null), tombol 'pro' tampil aktif.
    const tabs: [TabMenu, string, string][] = [
        ['panduan', t('Panduan', 'Guide'), 'book-open'],
        ['legenda', t('Legenda', 'Legend'), 'map'],
        ['tentang', t('Tentang', 'About'), 'info'],
    ];
    return (
        <div className="nr-drawer" role="dialog" aria-modal="true" aria-label="Menu">
            <div className="nr-drawer__head">
                <Wordmark />
                <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <PilihBahasa />
                    <button ref={tutupRef} type="button" className="nr-drawer__close" aria-label={t('Tutup menu', 'Close menu')} onClick={onTutup}>
                        <Ikon name="x" size={15} />
                    </button>
                </span>
            </div>
            <div className="nr-tabs" role="tablist">
                {tabs.map(([k, label, ikon]) => (
                    <button key={k} type="button" className="nr-tab" role="tab" aria-selected={tab === k} onClick={() => onTab(k)}>
                        <Ikon name={ikon} size={12} />
                        {label}
                    </button>
                ))}
            </div>
            <div className="nr-drawer__body" role="tabpanel">
                {/* Tab Panduan: pilihan mode Newbie/Pro [MODE-PEMULA] + daftar paket tur (DAFTAR_PAKET dari Panduan.tsx) */}
                {tab === 'panduan' && (
                    <>
                        <h3 className="nr-drawer__heading">{t('Pilih Panduan', 'Choose a Guide')}</h3>
                        <p className="nr-drawer__text">{t('Ikuti tur lengkap atau pelajari satu fitur saja. Tiap panduan memintamu mencoba fiturnya langsung.', 'Take the full tour or learn a single feature. Each guide has you try the feature yourself.')}</p>
                        <div className="nr-drawer__mode" role="radiogroup" aria-label={t('Mode tampilan', 'Display mode')}>
                            {(['newbie', 'pro'] as ModePengguna[]).map((m) => (
                                <button key={m} type="button" className="nr-chip" role="radio" aria-checked={(mode ?? 'pro') === m} aria-pressed={(mode ?? 'pro') === m} onClick={() => onMode(m)}>
                                    {m === 'newbie' ? t('Newbie: tur & tips', 'Newbie: tour & tips') : t('Pro: tanpa bantuan', 'Pro: no hints')}
                                </button>
                            ))}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                            {DAFTAR_PAKET.map((p) => (
                                <button key={p.kunci} type="button" className="nr-pcard" onClick={() => onPanduan(p.kunci)}>
                                    <span className="nr-pcard__box">
                                        <Ikon name={p.ikon} size={14} />
                                    </span>
                                    <span>
                                        <span className="nr-pcard__name">{t(p.judul)}</span>
                                        <span className="nr-pcard__desc">{t(p.isi)}</span>
                                    </span>
                                </button>
                            ))}
                        </div>
                    </>
                )}
                {tab === 'legenda' && <IsiLegenda />}
                {tab === 'tentang' && <IsiTentang />}
            </div>
        </div>
    );
}

// ===== [BAGIAN] Isi tab Legenda [FR-20] dan Tentang [FR-21] =====

/**
 * [FR-20] Legenda peta per kelompok layer.
 * Tiap baris: [judul Dwi, daftar Simbol yang digambar SimbolPeta, keterangan Dwi | null].
 * Keterangan null (Mobilitas & Transit) diganti teks khusus berisi warna jalur MRT/KRL/LRT di JSX bawah.
 */
function IsiLegenda() {
    const { t } = useBahasa();
    const baris: [Dwi, Simbol[], Dwi | null][] = [
        [['Historis & Risiko', 'History & Risk'], ['banjir-1', 'banjir-2', 'banjir-3', 'genangan'], ['Kerawanan banjir menurut bentuk lahan, makin pekat makin rawan (merah); pernah tergenang Januari 2020 (biru).', 'Flood susceptibility from landform, darker is more prone (red); flooded in January 2020 (blue).']],
        [['Ekosistem Mikro', 'Micro Ecosystem'], ['hijau'], ['Ruang hijau, taman & fasilitas gaya hidup (hijau).', 'Green space, parks & lifestyle amenities (green).']],
        [['Mobilitas & Transit', 'Mobility & Transit'], ['mrt', 'krl-bogor', 'krl-rangkas', 'krl-cikarang', 'krl-tangerang', 'krl-priok', 'krl-bandara', 'lrt', 'lrt-jabodebek', 'brt', 'stasiun', 'halte-brt', 'halte', 'tol', 'gg'], null],
        [['Mesin Waktu', 'Time Machine'], ['waktu', 'waktu-tol', 'waktu-stasiun'], ['Infrastruktur masa depan, garis putus-putus: MRT/LRT (oranye) & tol (merah); lingkaran = stasiun rencana.', 'Future infrastructure, dashed: MRT/LRT (orange) & toll road (red); circle = planned station.']],
        [['Inklusivitas', 'Inclusivity'], ['trotoar', 'akses'], ['Trotoar layak (biru putus-putus) & titik akses disabilitas (biru).', 'Proper sidewalks (dashed blue) & disability access points (blue).']],
    ];
    return (
        <>
            <h3 className="nr-drawer__heading">{t('Legenda Peta', 'Map Legend')}</h3>
            <p className="nr-drawer__text">{t('Panduan membaca simbol dan warna pada Visual Explorer.', 'A guide to the symbols and colours in the Visual Explorer.')}</p>
            {baris.map(([judul, simbol, teks]) => (
                <div key={judul[0]} className="nr-lgrow">
                    <span className="nr-lgrow__syms">
                        {simbol.map((s) => (
                            <SimbolPeta key={s} kind={s} />
                        ))}
                    </span>
                    <span>
                        <span className="nr-lgrow__title">{t(judul)}</span>
                        {teks ? (
                            <span className="nr-lgrow__text">{t(teks)}</span>
                        ) : (
                            <>
                                <span className="nr-lgrow__text">{t('MRT (oranye solid) · KRL Merah · KRL Hijau · KRL Biru · LRT (ungu solid) · Stasiun (titik putih) · Halte TransJakarta/Biskita (titik navy) · Gerbang tol (kotak oranye).', 'MRT (solid orange) · KRL Red · KRL Green · KRL Blue · LRT (solid purple) · Station (white dot) · TransJakarta/Biskita stop (navy dot) · Toll gate (orange square).')}</span>
                                <span className="nr-lgrow__text" style={{ marginTop: 4 }}>
                                    {t('Garis putus-putus ungu = ', 'Dashed purple line = ')}
                                    <b>{t('Mesin Waktu', 'Time Machine')}</b> {t('(proyek 2026–2045, termasuk rencana JUTPI3).', '(2026–2045 projects, incl. JUTPI3 plans).')}
                                </span>
                            </>
                        )}
                    </span>
                </div>
            ))}
        </>
    );
}

/** Satu entri glosarium di tab Tentang (judul + penjelasan). */
function Istilah({ judul, children }: { judul: string; children: ReactNode }) {
    return (
        <div className="nr-term">
            <p className="nr-term__title">{judul}</p>
            <p className="nr-term__text">{children}</p>
        </div>
    );
}

/**
 * [FR-21] Tab Tentang: deskripsi platform, glosarium istilah (Isochrone, Point Inspector, Commute Simulator,
 * Persona Grading), [DATA] daftar sumber data (SUMBER di lib/nalar.ts), atribusi lisensi, dan catatan keterbatasan.
 */
function IsiTentang() {
    const { t } = useBahasa();
    return (
        <>
            <h3 className="nr-drawer__heading">{t('Tentang NalarRuang 2.0', 'About NalarRuang 2.0')}</h3>
            <p className="nr-drawer__text" style={{ color: 'var(--ink-55)' }}>
                {t(
                    'Platform analitik spasial untuk membantu keputusan memilih tempat tinggal di kawasan Jabodetabek berdasarkan data terbuka.',
                    'A spatial analytics platform that helps you choose where to live in Greater Jakarta (Jabodetabek) using open data.',
                )}
            </p>
            <Istilah judul="Isochrone">{t('Area yang bisa dijangkau dalam batas waktu tertentu dari satu titik.', 'The area reachable within a given time from a single point.')}</Istilah>
            <Istilah judul="Point Inspector">{t('Panel evaluasi kawasan (0–3 Bintang) yang muncul saat klik peta.', 'An area evaluation panel (0–3 stars) that appears when you click the map.')}</Istilah>
            <Istilah judul="Commute Simulator">{t('Kalkulator waktu & biaya estimasi kendaraan pribadi vs transportasi umum.', 'Estimated time & cost calculator: private vehicle vs public transport.')}</Istilah>
            <Istilah judul="Persona Grading">{t('3★ Sangat Cocok · 2★ Cukup · 1★ Kurang Cocok.', '3★ Great match · 2★ Fair · 1★ Poor match.')}</Istilah>
            <Istilah judul={t('Sumber data', 'Data sources')}>{SUMBER.map((x) => x.nama).join(' · ')}.</Istilah>
            <Istilah judul={t('Atribusi & lisensi', 'Attribution & licences')}>
                <AtribusiPeta />
            </Istilah>
            <Istilah judul={t('Catatan', 'Note')}>
                {t(
                    'Skor dan rekomendasi merupakan estimasi dari data sekunder publik, bukan penilaian resmi. Kualitas udara memakai rata-rata PM2.5 tahun 2024 dari satelit, dan zona lahan RDTR baru tersedia untuk DKI Jakarta. Dibuat oleh Kelompok 4 — Developer Rumah, IPB University.',
                    'Scores and recommendations are estimates from public secondary data, not official assessments. Air quality uses satellite-based 2024 average PM2.5, and RDTR zoning is only available for Jakarta so far. Built by Group 4 — Developer Rumah, IPB University.',
                )}
            </Istilah>
        </>
    );
}

/**
 * [DATA] Atribusi yang diwajibkan lisensi; dipindah dari pojok peta ke menu (keputusan tim 29 Nov 2026).
 * Lisensi: OpenStreetMap/Commute Data (ODbL), SatPM ACAG (CC BY 4.0), JUTPI3 via ModaHub (CC BY-NC 4.0).
 * Tautan dibuka di tab baru dengan rel="noopener noreferrer" (aman dari akses window.opener).
 */
function AtribusiPeta() {
    const { t } = useBahasa();
    const tautan = (href: string, teks: string) => (
        <a href={href} target="_blank" rel="noopener noreferrer">
            {teks}
        </a>
    );
    return (
        <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span>{t('Peta dasar', 'Basemap')}: {tautan('https://openfreemap.org', 'OpenFreeMap')} © {tautan('https://openmaptiles.org', 'OpenMapTiles')}, {t('data', 'data')} © {tautan('https://www.openstreetmap.org/copyright', 'OpenStreetMap contributors')} (ODbL).</span>
            <span>{t('Medan 3D', '3D terrain')}: Mapzen Terrain Tiles (AWS). {t('Rute', 'Routing')}: Valhalla (FOSSGIS), OSRM.</span>
            <span>Transit: {tautan('https://data.commute.shiorilabs.id/', 'Commute Data Platform')} (ODbL) · {t('Bus Bodetabek', 'Greater Jakarta buses')}: Opentransum.</span>
            <span>{t('Banjir', 'Flood')}: InaRISK & BNPB · {t('Zona', 'Zoning')}: RDTR DKI 2022 · PM2.5: SatPM ACAG (CC BY 4.0).</span>
            <span>{t('Rencana 2045', '2045 plans')}: JUTPI3 via {tautan('https://modahub.petakpeta.com/atribusi', 'ModaHub')} (CC BY-NC 4.0).</span>
        </span>
    );
}

// ===== [BAGIAN] Dialog persona awal sesi [FR-13] [FR-14] =====

/**
 * [FR-13] [FR-14] Dialog pilih persona di awal sesi (onboarding).
 * Props:
 *   - awal / subAwal / modeAwal : nilai awal dari state Peta.tsx (persona/sub/mode sesi). Dialog hanya dibuka
 *     Peta.tsx bila sesi belum punya persona, jadi `awal` praktis kosong.
 *   - onMulai(persona, sub, mode) : dipanggil tombol "Mulai Jelajah" bila minimal satu persona dicentang.
 * Semua pilihan ditahan di state lokal dulu; baru diserahkan ke induk saat "Mulai Jelajah".
 * [BR-6] Induk (Pages/Peta.tsx) yang menyimpannya ke sessionStorage, tidak ada yang dikirim untuk disimpan server.
 */
export function DialogPersona({ awal, subAwal, modeAwal, onMulai }: { awal: Persona[]; subAwal: SubPilihan; modeAwal: ModePengguna | null; onMulai: (p: Persona[], sub: SubPilihan, mode: ModePengguna) => void }) {
    const { t } = useBahasa();
    const [terpilih, setTerpilih] = useState<Persona[]>(awal);
    const [peringatan, setPeringatan] = useState(false);
    const [sub, setSub] = useState<SubPilihan>(subAwal);
    // [MODE-PEMULA] Bawaan Newbie bila pengguna belum pernah memilih mode.
    const [mode, setMode] = useState<ModePengguna>(modeAwal ?? 'newbie');
    const kartuPertama = useRef<HTMLButtonElement>(null);
    // Aksesibilitas: fokus langsung ke kartu persona pertama saat dialog muncul.
    useEffect(() => kartuPertama.current?.focus(), []);

    // Centang/hapus centang persona; peringatan "pilih minimal satu" disembunyikan lagi.
    const balik = (p: Persona) => {
        setPeringatan(false);
        setTerpilih((t) => (t.includes(p) ? t.filter((x) => x !== p) : [...t, p]));
    };

    return (
        <div className="nr-dialog" role="dialog" aria-modal="true" aria-labelledby="nr-dialog-title">
            <PilihBahasa className="nr-dialog__lang" />
            <div>
                <h2 className="nr-dialog__title" id="nr-dialog-title">
                    {t('Pilih Persona mu!', 'Choose your Persona!')}
                </h2>
                <p className="nr-dialog__lead">{t('Pilih minimal satu persona yang menggambarkan keseharianmu untuk mendapatkan rekomendasi dan kurasi hunian yang tepat sasaran.', 'Choose at least one persona that describes your daily life to get well-targeted housing recommendations.')}</p>
                <div className="nr-dialog__mode" role="radiogroup" aria-label={t('Seberapa terbiasa kamu dengan NalarRuang?', 'How familiar are you with NalarRuang?')}>
                    <span className="nr-dialog__subjudul">{t('Seberapa terbiasa kamu?', 'How familiar are you?')}</span>
                    {([
                        ['newbie', 'book-open', ['Saya baru di sini', "I'm new here"], ['Ada tur yang dipandu dan tips di tiap fitur.', 'A guided tour and tips for each feature.']],
                        ['pro', 'arrow-right', ['Sudah terbiasa', 'I know my way around'], ['Langsung ke peta, semua opsi terbuka.', 'Straight to the map, all options open.']],
                    ] as [ModePengguna, string, [string, string], [string, string]][]).map(([k, ikon, judul, isi]) => (
                        <button key={k} type="button" className="nr-dialog__modeopsi" role="radio" aria-checked={mode === k} onClick={() => setMode(k)}>
                            <Ikon name={ikon} size={16} />
                            <span>
                                <strong>{t(judul)}</strong>
                                <span>{t(isi)}</span>
                            </span>
                        </button>
                    ))}
                </div>
            </div>
            <div>
                <div className="nr-dialog__cards">
                    {PERSONA_IDS.map((p, i) => {
                        const info = PERSONA[p];
                        const on = terpilih.includes(p);
                        return (
                            <button key={p} ref={i === 0 ? kartuPertama : undefined} type="button" className="nr-dcard" role="checkbox" aria-checked={on} onClick={() => balik(p)}>
                                <span className="nr-dcard__top">
                                    <Ikon name={info.ikon} size={32} strokeWidth={1.5} />
                                    <span className="nr-dcard__check">{on && <Ikon name="check" size={16} strokeWidth={3} />}</span>
                                </span>
                                <span className="nr-dcard__meta">
                                    {info.no}
                                    <span className="nr-dcard__tag">{t(info.tag)}</span>
                                </span>
                                <span className="nr-dcard__name">{info.label}</span>
                                <span className="nr-dcard__desc">{t(info.desc)}</span>
                            </button>
                        );
                    })}
                </div>
                {/* [SUBPREF] Rincian opsional hanya untuk persona yang sedang dicentang (PilihSub per persona) */}
                {terpilih.length > 0 && (
                    <div className="nr-dialog__sub">
                        <span className="nr-dialog__subjudul">{t('Atur rincian (opsional)', 'Fine-tune (optional)')}</span>
                        {PERSONA_IDS.filter((p) => terpilih.includes(p)).map((p) => (
                            <PilihSub key={p} persona={p} pilihan={sub[p]} onUbah={(k) => setSub((s) => ({ ...s, [p]: k }))} />
                        ))}
                    </div>
                )}
                <div className="nr-dialog__foot">
                    {peringatan && (
                        <p className="nr-dialog__warn" role="alert">
                            {t('Pilih minimal satu persona dulu, ya.', 'Please choose at least one persona first.')}
                        </p>
                    )}
                    {/* [FR-13] Validasi minimal satu persona: kosong -> tampilkan peringatan; ada -> onMulai (induk simpan ke sesi, [BR-6]) */}
                    <button
                        type="button"
                        className="nr-dialog__go"
                        aria-disabled={terpilih.length === 0}
                        onClick={() => (terpilih.length ? onMulai(terpilih, sub, mode) : setPeringatan(true))}
                    >
                        {t('Mulai Jelajah', 'Start Exploring')}
                        <Ikon name="arrow-right" size={40} strokeWidth={1.75} />
                    </button>
                </div>
            </div>
        </div>
    );
}
