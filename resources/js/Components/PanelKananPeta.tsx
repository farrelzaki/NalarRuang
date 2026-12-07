/**
 * Panel Layer Spasial (8.9), Profil Persona (8.10), tombol merek (8.11), tombol LAYER/PERSONA (8.12), slider tahun (8.13), dan kontrol Isochrone (T-056).
 *
 * Isi berkas (semua komponen tampilan; tidak memanggil API langsung):
 *   - PanelLayer          [FR-03] [FR-20] daftar enam layer + saklar + legenda per layer (sub-fitur bisa disembunyikan).
 *   - PanelProfilPersona  [FR-19] [SUBPREF] ubah persona sesi kapan saja + rincian subpreferensi (PilihSub).
 *   - TombolMerek         [FR-18] tombol logo pembuka drawer menu.
 *   - TombolLayerPersona  tombol kapsul "Layer" / "Persona" pembuka panel kanan.
 *   - SliderTahun         [FR-04] slider tahun Mesin Waktu 2026–2045.
 *   - PanelIsochrone      [FR-08] pilihan moda & durasi isochrone.
 *
 * Dipakai oleh Pages/Peta.tsx. [ALUR] Saklar layer -> onToggle(key) di Peta.tsx -> api.layer(k) -> GET /api/layers/{k}
 * -> GeoJSON digambar oleh kode di Map/. Status 'loading' / 'error' per layer juga dikelola Peta.tsx.
 */
import type { LayerKey, Persona } from '@/types';
import { useBahasa } from '@/lib/bahasa';
import {
    cx,
    ISOCHRONE_MINUTES,
    ISOCHRONE_MODES,
    LAYERS,
    PERSONA,
    PERSONA_IDS,
    SUBFITUR,
    type IsochroneMode,
    type Simbol,
} from '@/lib/nalar';
import type { SubPilihan } from '@/lib/nalar';
import { PilihSub } from './PilihSub';
import { Ikon, PanelKanan, SimbolPeta, Toggle, Wordmark } from './Dasar';

// ===== [BAGIAN] Panel Layer Spasial [FR-03] [FR-20] =====

/** Status muat satu layer: 'loading' (spinner), 'error' (saklar mati + tombol Coba lagi), undefined (siap). */
export type StatusLayer = 'loading' | 'error' | undefined;

/**
 * Props PanelLayer: `aktif` (layer yang menyala), `status` (muat/galat), onToggle & onCobaLagi (ke Peta.tsx),
 * `subMati` + onSubToggle (simbol legenda yang disembunyikan di peta, T-034).
 */
type PanelLayerProps = {
    aktif: Partial<Record<LayerKey, boolean>>;
    status: Partial<Record<LayerKey, StatusLayer>>;
    onToggle: (k: LayerKey) => void;
    onCobaLagi: (k: LayerKey) => void;
    /** Baris legenda yang dimatikan (T-034). */
    subMati: Simbol[];
    onSubToggle: (s: Simbol) => void;
    onTutup: () => void;
};

/**
 * [FR-03] Panel enam layer tematik (daftar LAYERS di lib/nalar.ts).
 * Tiap layer: saklar nyala/mati; saat menyala tampil legendanya [FR-20], saat mati tampil deskripsinya.
 * Legenda yang punya entri SUBFITUR (dan layer berisi >1 simbol) menjadi checkbox untuk menyembunyikan
 * sub-fitur itu saja di peta (mis. hanya KRL, tanpa halte).
 */
export function PanelLayer({ aktif, status, onToggle, onCobaLagi, subMati, onSubToggle, onTutup }: PanelLayerProps) {
    const { t } = useBahasa();
    return (
        <PanelKanan title={t('Layer Spasial', 'Spatial Layers')} onClose={onTutup}>
            {LAYERS.map((l) => {
                const st = status[l.key];
                // Layer yang gagal dimuat dianggap mati walau pengguna menyalakannya.
                const nyala = !!aktif[l.key] && st !== 'error';
                return (
                    <div key={l.key} className={cx('nr-layer', nyala && 'nr-layer--active')}>
                        <div className="nr-layer__top">
                            <span className="nr-layer__title">{t(l.title)}</span>
                            {st === 'loading' ? (
                                <Ikon name="loader-circle" size={16} className="nr-spin" label={t('Memuat layer', 'Loading layer')} />
                            ) : (
                                <Toggle checked={nyala} label={t(l.title)} disabled={st === 'error'} onChange={() => onToggle(l.key)} />
                            )}
                        </div>
                        {st === 'error' ? (
                            <span>
                                <span className="nr-layer__error">{t('Layer gagal dimuat.', 'Layer failed to load.')}</span>
                                <button type="button" className="nr-linkcaps" onClick={() => onCobaLagi(l.key)}>
                                    {t('Coba lagi', 'Try again')}
                                </button>
                            </span>
                        ) : nyala ? (
                            <div className={cx('nr-layer__legend', l.grid && 'nr-layer__legend--grid')}>
                                {/* Legenda bisa dicentang (sembunyikan sub-fitur) hanya bila layer punya >1 simbol dan simbol itu terdaftar di SUBFITUR */}
                                {l.legend.map(([simbol, teks]) =>
                                    l.legend.length > 1 && SUBFITUR[simbol] ? (
                                        <button
                                            key={simbol}
                                            type="button"
                                            role="checkbox"
                                            aria-checked={!subMati.includes(simbol)}
                                            className="nr-legend nr-legend--pilih"
                                            title={subMati.includes(simbol) ? t('Tampilkan', 'Show') : t('Sembunyikan', 'Hide')}
                                            onClick={() => onSubToggle(simbol)}
                                        >
                                            <span className="nr-legend__cek" aria-hidden="true">
                                                {!subMati.includes(simbol) && <Ikon name="check" size={9} strokeWidth={3.5} />}
                                            </span>
                                            <SimbolPeta kind={simbol} />
                                            {t(teks)}
                                        </button>
                                    ) : (
                                        <span key={simbol} className="nr-legend">
                                            <SimbolPeta kind={simbol} />
                                            {t(teks)}
                                        </span>
                                    ),
                                )}
                            </div>
                        ) : (
                            <span className="nr-layer__desc">{t(l.desc)}</span>
                        )}
                    </div>
                );
            })}
        </PanelKanan>
    );
}

// ===== [BAGIAN] Panel Profil Persona [FR-19] dan tombol pembuka panel =====

/**
 * [FR-19] Panel "Profil Persona": centang/hapus persona sesi kapan saja; persona yang aktif
 * menampilkan PilihSub ringkas [SUBPREF].
 * [BR-6] onUbah/onUbahSub diteruskan ke Peta.tsx yang menyimpannya ke sessionStorage saja.
 */
export function PanelProfilPersona({ terpilih, onUbah, onTutup, sub, onUbahSub }: { terpilih: Persona[]; onUbah: (p: Persona) => void; onTutup: () => void; sub: SubPilihan; onUbahSub: (p: Persona, k: string[]) => void }) {
    const { t } = useBahasa();
    return (
        <PanelKanan title={t('Profil Persona', 'Persona Profile')} className="nr-rpanel--persona" onClose={onTutup}>
            {PERSONA_IDS.map((p) => {
                const on = terpilih.includes(p);
                return (
                    <div key={p} className="nr-popt-wrap">
                        <button type="button" className="nr-popt" role="checkbox" aria-checked={on} onClick={() => onUbah(p)}>
                            {PERSONA[p].label}
                            <span className="nr-cbox">{on && <Ikon name="check" size={12} strokeWidth={3} />}</span>
                        </button>
                        {on && <PilihSub persona={p} pilihan={sub[p]} onUbah={(k) => onUbahSub(p, k)} ringkas />}
                    </div>
                );
            })}
        </PanelKanan>
    );
}

/** [FR-18] Tombol logo NalarRuang; klik membuka DrawerMenu (MenuPersona.tsx). `data-tur` dipakai tur panduan. */
export function TombolMerek({ terbuka, onKlik }: { terbuka: boolean; onKlik: () => void }) {
    const { t } = useBahasa();
    return (
        <button type="button" data-tur="menu" className="nr-brandbtn" aria-label={t('Buka menu NalarRuang', 'Open NalarRuang menu')} aria-expanded={terbuka} onClick={onKlik}>
            <Wordmark />
            <Ikon name="menu" size={16} color="var(--ink-40)" />
        </button>
    );
}

/** Panel kanan yang sedang terbuka (null = tertutup). */
export type PanelKananKey = 'layer' | 'persona' | null;

/** Dua tombol kapsul "Layer" dan "Persona"; klik yang sama dua kali menutup panel (logika di Peta.tsx). */
export function TombolLayerPersona({ terbuka, onKlik }: { terbuka: PanelKananKey; onKlik: (k: 'layer' | 'persona') => void }) {
    const tombol = (k: 'layer' | 'persona', ikon: string, label: string) => (
        <button type="button" data-tur={k} className="nr-capsbtn" aria-expanded={terbuka === k} aria-label={label} title={label} onClick={() => onKlik(k)}>
            <Ikon name={ikon} size={16} />
            <span className="nr-capsbtn__teks">{label}</span>
        </button>
    );
    return (
        <div className="nr-capsgroup">
            {tombol('layer', 'map', 'Layer')}
            {tombol('persona', 'users', 'Persona')}
        </div>
    );
}

// ===== [BAGIAN] Slider Mesin Waktu [FR-04] dan kontrol Isochrone [FR-08] =====

/**
 * [FR-04] Timeline slider Mesin Waktu. Mengubah `tahun` (state Peta.tsx) -> kode Map/ menyaring proyek infrastruktur
 * (layer mesin_waktu): yang tampil = proyek dengan tahun <= tahun terpilih, ditambah proyek tanpa tahun.
 * Peta.tsx memakai saringan yang sama untuk menghitung `proyekDiTahun` (dasar prop `kosong`).
 * Props: tahun (nilai sekarang), onUbah, kosong (true bila tidak ada proyek di tahun terpilih -> tampil pesan).
 * Catatan nama: `t` sudah dipakai sebagai variabel tahun di map tick, jadi fungsi terjemahan diberi alias `tr`.
 */
export function SliderTahun({ tahun, onUbah, kosong }: { tahun: number; onUbah: (t: number) => void; kosong?: boolean }) {
    const { t: tr } = useBahasa();
    // Sampai 2045: rencana JUTPI3 tanpa tahun resmi ditampilkan di ujung slider (keputusan tim 14 Nov 2026).
    const min = 2026;
    const max = 2045;
    // [RUMUS] Posisi kenop/isian dalam persen: (tahun - min) / (max - min) * 100.
    // <input type="range"> asli ditumpuk transparan di atas jalur buatan agar tetap bisa dipakai keyboard/pembaca layar.
    const pct = ((tahun - min) / (max - min)) * 100;
    return (
        <div className="nr-slider">
            <div className="nr-slider__row">
                <span className="nr-slider__min">{min}</span>
                <span className="nr-slider__track">
                    <span className="nr-slider__rail" />
                    <span className="nr-slider__fill" style={{ width: `${pct}%` }} />
                    {[2026, 2030, 2035, 2040, 2045].map((t) => (
                        <span key={t} className="nr-slider__tick" style={{ left: `${((t - min) / (max - min)) * 100}%` }} />
                    ))}
                    <span className="nr-slider__knob" style={{ left: `${pct}%` }} />
                    <input
                        type="range"
                        min={min}
                        max={max}
                        step={1}
                        value={tahun}
                        onChange={(e) => onUbah(Number(e.target.value))}
                        aria-label={tr('Tahun proyek infrastruktur', 'Infrastructure project year')}
                        aria-valuetext={`${tr('Tahun', 'Year')} ${tahun}`}
                    />
                </span>
                <span className="nr-slider__value">{tahun}</span>
            </div>
            {kosong && <p className="nr-slider__empty">{tr('Belum ada proyek di tahun ini.', 'No projects in this year yet.')}</p>}
            {tahun === max && !kosong && <p className="nr-slider__empty">{tr('Termasuk rencana JUTPI3 yang belum punya tahun.', 'Includes JUTPI3 plans with no set year.')}</p>}
        </div>
    );
}

/** Props PanelIsochrone: moda (pedestrian/bicycle/auto, lihat ISOCHRONE_MODES) dan durasi menit (ISOCHRONE_MINUTES = 5/10/15). */
type PanelIsochroneProps = {
    mode: IsochroneMode;
    minutes: number;
    memuat?: boolean;
    onUbahMode: (m: IsochroneMode) => void;
    onUbahMinutes: (mnt: number) => void;
};

/** Ikon SVG kecil per moda isochrone: 'auto' = mobil, 'bicycle' = sepeda, selain itu = pejalan kaki. */
function IkonModaIso({ mode }: { mode: IsochroneMode }) {
    if (mode === 'auto') {
        return (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2" />
                <circle cx="7" cy="17" r="2" />
                <path d="M9 17h6" />
                <circle cx="17" cy="17" r="2" />
            </svg>
        );
    }
    if (mode === 'bicycle') {
        return (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="18.5" cy="17.5" r="3.5" />
                <circle cx="5.5" cy="17.5" r="3.5" />
                <circle cx="15" cy="5" r="1" />
                <path d="M12 17.5V14l-3-3 4-3 2 3h2" />
            </svg>
        );
    }
    return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="5" r="1.5" />
            <path d="m9 20 3-6 3 6" />
            <path d="m6 8 6 2 6-2" />
            <path d="M12 10v4" />
        </svg>
    );
}

/**
 * [FR-08] Kontrol jangkauan isochrone (T-056): tombol moda perjalanan dan durasi menit.
 * Nilainya dikirim lib/api.ts (api.titik) sebagai `mode` & `minutes` ke [API] GET /api/inspect,
 * yang mengembalikan poligon isochrone di respons.
 * Catatan: per pemeriksaan Grep, komponen ini saat ini tidak diimpor oleh berkas mana pun di resources/js.
 * Kontrol isochrone yang benar-benar tampil di peta ada di BilahAlat.tsx (memakai ISOCHRONE_MODES/MINUTES yang sama).
 */
export function PanelIsochrone({ mode, minutes, memuat, onUbahMode, onUbahMinutes }: PanelIsochroneProps) {
    const { t } = useBahasa();
    return (
        <aside className="nr-iso nr-float" aria-label={t('Kontrol jangkauan waktu tempuh', 'Travel time reach controls')}>
            <div className="nr-iso__head">
                <span className="nr-iso__title">{t('Jangkauan Isochrone', 'Isochrone Reach')}</span>
                {memuat && <Ikon name="loader-circle" size={14} className="nr-spin" label={t('Menghitung jangkauan', 'Calculating reach')} />}
            </div>

            <div className="nr-iso__modes" role="group" aria-label={t('Moda perjalanan', 'Travel mode')}>
                {ISOCHRONE_MODES.map((m) => (
                    <button
                        key={m.value}
                        type="button"
                        className="nr-iso__modebtn"
                        aria-pressed={mode === m.value}
                        onClick={() => onUbahMode(m.value)}
                    >
                        <IkonModaIso mode={m.value} />
                        <span>{t(m.label)}</span>
                    </button>
                ))}
            </div>

            <div className="nr-iso__row">
                <span className="nr-iso__lbl">{t('Waktu', 'Time')}</span>
                <div className="nr-iso__times" role="group" aria-label={t('Durasi waktu tempuh', 'Travel time duration')}>
                    {ISOCHRONE_MINUTES.map((mnt) => (
                        <button
                            key={mnt}
                            type="button"
                            className="nr-iso__timebtn"
                            aria-pressed={minutes === mnt}
                            onClick={() => onUbahMinutes(mnt)}
                        >
                            {mnt} {t('mnt', 'min')}
                        </button>
                    ))}
                </div>
            </div>
        </aside>
    );
}