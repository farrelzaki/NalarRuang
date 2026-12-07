/**
 * Search bar (8.1) dan panel Top 3 / mode checkbox (8.2, FR-05, FR-06, FR-15).
 *
 * Isi berkas (komponen tampilan; pemanggilan API ada di Pages/Peta.tsx):
 *   - SearchBar   [FR-05] [FR-16] bilah cari teks bebas + saklar mode + tombol filter, Simulator Rute, Uji Lahan.
 *   - PanelTop3   [FR-06] tiga kawasan teratas + persen kecocokan.
 *   - PanelLokasi [FR-05] daftar hasil pencarian nama tempat/daerah.
 *   - PanelFilter [FR-15] mode checkbox: pilih kota dan persona, lalu cari.
 *
 * [ALUR] Ketik + Enter -> onCari(teks) -> Peta.tsx:
 *   - mode 'rekomendasi' -> api.cari -> [API] GET /api/search -> QueryParser + PersonaScoring (server)
 *     -> Top 3 -> PanelTop3 -> klik kartu -> fly-to [FR-07] + detail kawasan.
 *   - mode 'lokasi'      -> api.lokasi -> [API] GET /api/lokasi -> PanelLokasi -> klik -> pin + DetailLokasi.
 *   - mode 'rumah'       -> bukaListing(q): panel listing [FR-24]; data dari [API] GET /api/perumahan/cari?bbox=
 *                           (sekali untuk bbox Jabodetabek), teks q menyaring daftar di klien.
 */
import { useState, type FormEvent } from 'react';
import type { HasilSearch, Persona, SaranLokasi } from '@/types';
import { teksServer, useBahasa } from '@/lib/bahasa';
import { cx, PERSONA, PERSONA_IDS } from '@/lib/nalar';
import { Ikon, Keadaan } from './Dasar';

/** Mode pencarian (T-060): 'lokasi' mencari tempat saja, 'rekomendasi' kawasan sesuai persona (Top 3), 'rumah' listing FR-24. */
export type ModeCari = 'lokasi' | 'rekomendasi' | 'rumah';

/**
 * Props SearchBar: mode/onMode (saklar Tempat/Persona/Rumah), nilai/onUbah (teks terkendali), onCari (submit),
 * commute/onToggleCommute ([FR-16] buka Simulator Rute), filterTerbuka/onToggleFilter ([FR-15] panel checkbox),
 * lahan/onToggleLahan ([FR-23] Uji Lahan), memuat (ikon cari berganti spinner).
 */
type SearchBarProps = {
    mode: ModeCari;
    onMode: (m: ModeCari) => void;
    nilai: string;
    onUbah: (v: string) => void;
    onCari: (v: string) => void;
    memuat?: boolean;
    commute: boolean;
    onToggleCommute: () => void;
    filterTerbuka: boolean;
    onToggleFilter: () => void;
    lahan: boolean;
    onToggleLahan: () => void;
};

/**
 * Urutan bilah (evaluasi tim 29 Nov 2026): ikon cari, kolom teks selebar placeholder (tidak terpotong),
 * saklar Tempat/Persona, filter | simulator rute, Uji Lahan.
 */
export function SearchBar({ mode, onMode, nilai, onUbah, onCari, memuat, commute, onToggleCommute, filterTerbuka, onToggleFilter, lahan, onToggleLahan }: SearchBarProps) {
    const { t } = useBahasa();
    // [ALUR] Submit form (Enter): cegah reload halaman, abaikan teks kosong, kirim teks yang sudah di-trim ke Peta.tsx.
    const kirim = (e: FormEvent) => {
        e.preventDefault();
        if (nilai.trim()) onCari(nilai.trim());
    };
    // Placeholder berbeda per mode; lebar kolom input = panjang placeholder/teks (+1) dalam satuan `ch` agar tidak terpotong.
    // Kolom dinonaktifkan selama Simulator Rute terbuka (commute = true), karena titik A/B diisi di panel rute.
    const placeholder =
        mode === 'lokasi' ? t('Cari nama tempat atau daerah...', 'Search a place or area...') : mode === 'rumah' ? t('Cari rumah dijual atau disewa...', 'Find homes for sale or rent...') : t('Cari kawasan ideal untukmu...', 'Find areas that suit you...');
    return (
        <form className="nr-search nr-float" role="search" onSubmit={kirim} data-tur="cari">
            <Ikon name={memuat ? 'loader-circle' : 'search'} size={16} className={memuat ? 'nr-spin' : undefined} />
            <input
                className="nr-search__input"
                placeholder={placeholder}
                style={{ width: `${Math.max(placeholder.length, nilai.length) + 1}ch` }}
                value={nilai}
                onChange={(e) => onUbah(e.target.value)}
                aria-label={mode === 'lokasi' ? t('Cari lokasi', 'Search a location') : mode === 'rumah' ? t('Cari listing rumah', 'Search home listings') : t('Cari rekomendasi kawasan hunian', 'Search residential area recommendations')}
                role="combobox"
                aria-expanded={false}
                aria-autocomplete="list"
                disabled={commute}
            />
            <span className="nr-search__mode" role="group" aria-label={t('Mode pencarian', 'Search mode')} data-tur="mode">
                <button
                    type="button"
                    className="nr-search__opsi"
                    aria-pressed={mode === 'lokasi'}
                    aria-label={t('Cari lokasi saja', 'Search locations only')}
                    title={t('Cari lokasi: tampilkan tempat atau daerah yang kamu ketik', 'Location search: show the place or area you type')}
                    onClick={() => onMode('lokasi')}
                >
                    <Ikon name="map-pin" size={15} strokeWidth={2.4} />
                    <span className="nr-search__opsi-teks">{t('Tempat', 'Place')}</span>
                </button>
                <button
                    type="button"
                    className="nr-search__opsi"
                    aria-pressed={mode === 'rekomendasi'}
                    aria-label={t('Cari rekomendasi sesuai persona', 'Search persona-based recommendations')}
                    title={t('Rekomendasi: Top 3 kawasan yang cocok dengan persona', 'Recommendations: Top 3 areas matching your persona')}
                    onClick={() => onMode('rekomendasi')}
                >
                    <Ikon name="star" size={15} strokeWidth={2.4} />
                    <span className="nr-search__opsi-teks">Persona</span>
                </button>
                <button
                    type="button"
                    className="nr-search__opsi"
                    aria-pressed={mode === 'rumah'}
                    aria-label={t('Cari rumah dijual atau disewa', 'Search homes for sale or rent')}
                    title={t('Rumah: listing dijual/disewa dari penjual', 'Homes: listings for sale or rent from sellers')}
                    onClick={() => onMode('rumah')}
                >
                    <Ikon name="house" size={15} strokeWidth={2.4} />
                    <span className="nr-search__opsi-teks">{t('Rumah', 'Homes')}</span>
                </button>
            </span>
            <button type="button" data-tur="filter" className="nr-search__btn" aria-pressed={filterTerbuka} aria-label={t('Pilih kota dan persona', 'Choose city and persona')} title={t('Pilih kota dan persona', 'Choose city and persona')} onClick={onToggleFilter}>
                <Ikon name="sliders-horizontal" size={16} />
            </button>
            <span className="nr-search__tools">
                <button type="button" data-tur="rute" className="nr-search__btn" aria-pressed={commute} aria-label={t('Beralih ke Simulator Rute', 'Switch to Route Simulator')} title={t('Simulator Rute', 'Route Simulator')} onClick={onToggleCommute}>
                    <Ikon name="send" size={16} />
                </button>
                <button type="button" data-tur="lahan" className="nr-search__btn" aria-pressed={lahan} aria-label={t('Uji Lahan', 'Site Test')} title={t('Uji Lahan: gambar lahan dan hitung kapasitasnya', 'Site Test: draw a site and estimate its capacity')} onClick={onToggleLahan}>
                    <Ikon name="scan" size={16} />
                </button>
            </span>
        </form>
    );
}

/** Props PanelTop3; penjelasan tiap prop ada di docblock PanelTop3. */
type Top3Props = {
    personaLabel: string;
    hasil: HasilSearch[] | null;
    memuat: boolean;
    pesan?: string;
    aktif: number | null;
    onPilih: (i: number) => void;
};

/**
 * [FR-06] Panel Top 3 rekomendasi.
 * Props: hasil (HasilSearch[] dari GET /api/search; urutan peringkat sudah ditentukan server),
 * personaLabel (nama persona untuk subjudul), aktif (indeks kartu terpilih), onPilih(i) -> Peta.tsx
 * melakukan fly-to [FR-07] ke kawasan dan membuka detailnya. pesan = pesan server bila hasil kosong.
 * Tiga keadaan: memuat (skeleton), kosong (Keadaan "kosong"), atau daftar kartu.
 */
export function PanelTop3({ personaLabel, hasil, memuat, pesan, aktif, onPilih }: Top3Props) {
    const { t } = useBahasa();
    return (
        <section className="nr-top3 nr-float" aria-label={t('Top 3 rekomendasi', 'Top 3 recommendations')}>
            <div className="nr-top3__head">
                <span className="nr-label">{t('Top 3 Rekomendasi', 'Top 3 Recommendations')}</span>
                <span className="nr-desc">{t(`Kawasan ideal berdasarkan profil ${personaLabel}.`, `Ideal areas for the ${personaLabel} profile.`)}</span>
            </div>
            <div className="nr-top3__list" role={hasil?.length ? 'listbox' : undefined}>
                {memuat ? (
                    <Keadaan kind="memuat" konteks="rekomendasi" />
                ) : !hasil?.length ? (
                    <Keadaan kind="kosong" title={pesan ? teksServer(pesan) : t('Belum ada kawasan yang cocok', 'No matching area yet')} text={t('Coba longgarkan kata kunci atau pilih kota lain.', 'Try broader keywords or choose another city.')} />
                ) : (
                    hasil.map((r, i) => (
                        <button
                            key={r.wilayah_id}
                            type="button"
                            className="nr-top3__item"
                            role="option"
                            aria-selected={aktif === i}
                            aria-label={t(`Peringkat ${i + 1} dari 3, ${r.nama}, ${r.match} persen cocok`, `Rank ${i + 1} of 3, ${r.nama}, ${r.match} percent match`)}
                            onClick={() => onPilih(i)}
                        >
                            <span className="nr-top3__num">{i + 1}</span>
                            <span className="nr-top3__text">
                                <span className="nr-top3__name">{r.nama}</span>
                                <span className="nr-top3__type">{teksServer(r.tipe_kawasan)}</span>
                            </span>
                            <span className="nr-top3__match">
                                {/* [FR-06] Persen kecocokan dari server; di bawah 50% diberi gaya redup (nr-top3__pct--low). */}
                                <span className={cx('nr-top3__pct', r.match < 50 && 'nr-top3__pct--low')}>{r.match}%</span>
                                <span className="nr-top3__lbl">Match</span>
                            </span>
                        </button>
                    ))
                )}
            </div>
        </section>
    );
}

/** Props PanelLokasi: hasil (null = belum mencari), memuat, pesan server bila kosong, onPilih(saran). */
type LokasiProps = {
    hasil: SaranLokasi[] | null;
    memuat: boolean;
    pesan?: string;
    onPilih: (s: SaranLokasi) => void;
};

/**
 * Hasil pencarian lokasi (T-060): daftar tempat/daerah yang cocok; memilih salah satu menaruh pin dan membuka detailnya.
 * [FR-05] Data dari [API] GET /api/lokasi (api.lokasi di Peta.tsx). Jenis hasil: wilayah, stasiun, halte, poi.
 */
export function PanelLokasi({ hasil, memuat, pesan, onPilih }: LokasiProps) {
    const { t } = useBahasa();
    // Label jenis hasil; untuk 'wilayah' yang ditampilkan langsung keterangannya (kecamatan/kota) dari server.
    const jenis = { wilayah: t('Kelurahan', 'Area'), stasiun: t('Stasiun', 'Station'), halte: t('Halte', 'Stop'), poi: t('Tempat', 'Place') };
    return (
        <section className="nr-top3 nr-float" aria-label={t('Hasil pencarian lokasi', 'Location search results')}>
            <div className="nr-top3__head">
                <span className="nr-label">{t('Hasil Lokasi', 'Location Results')}</span>
                <span className="nr-desc">{t('Pilih tempat untuk melihatnya di peta.', 'Pick a place to see it on the map.')}</span>
            </div>
            <div className="nr-top3__list" role={hasil?.length ? 'listbox' : undefined}>
                {memuat ? (
                    <Keadaan kind="memuat" konteks="lokasi" />
                ) : !hasil?.length ? (
                    <Keadaan kind="kosong" title={pesan ? teksServer(pesan) : t('Lokasi tidak ditemukan', 'No location found')} text={t('Coba nama lain, atau beralih ke mode rekomendasi (ikon bintang).', 'Try another name, or switch to recommendation mode (star icon).')} />
                ) : (
                    hasil.map((s, i) => (
                        <button key={`${s.jenis}-${s.nama}-${i}`} type="button" className="nr-top3__item" role="option" aria-selected={false} onClick={() => onPilih(s)}>
                            <span className="nr-top3__num">
                                <Ikon name="map-pin" size={14} />
                            </span>
                            <span className="nr-top3__text">
                                <span className="nr-top3__name">{s.nama}</span>
                                <span className="nr-top3__type">{s.jenis === 'wilayah' ? s.keterangan : `${jenis[s.jenis]}${s.keterangan ? ` · ${s.keterangan}` : ''}`}</span>
                            </span>
                        </button>
                    ))
                )}
            </div>
        </section>
    );
}

// Pilihan kota untuk mode checkbox (cakupan Jabodetabek). Dikirim ke /api/search sebagai kota[].
const KOTA = ['Jakarta', 'Bogor', 'Depok', 'Tangerang', 'Bekasi'];

/** Props PanelFilter: personaSesi (bawaan centang persona) dan onCari(kota[], persona[]). */
type FilterProps = {
    personaSesi: Persona[];
    onCari: (kota: string[], persona: Persona[]) => void;
};

/**
 * Mode checkbox (FR-15). Pilihan persona di sini hanya untuk pencarian ini (BR 12).
 * [FR-15] State kota & persona lokal komponen (tidak mengubah persona sesi). Bawaan kota: Bogor + Depok;
 * bawaan persona: salinan persona sesi. Tombol "Cari" -> onCari(kota, persona) -> Peta.tsx -> GET /api/search.
 */
export function PanelFilter({ personaSesi, onCari }: FilterProps) {
    const { t } = useBahasa();
    const [kota, setKota] = useState<string[]>(['Bogor', 'Depok']);
    const [persona, setPersona] = useState<Persona[]>(personaSesi);
    // Helper generik: tambahkan v ke daftar bila belum ada, hapus bila sudah ada (toggle checkbox).
    const balik = <T,>(daftar: T[], v: T) => (daftar.includes(v) ? daftar.filter((x) => x !== v) : [...daftar, v]);
    return (
        <section className="nr-top3 nr-float" aria-label={t('Pilih kota dan persona', 'Choose city and persona')}>
            <div className="nr-top3__head">
                <span className="nr-label">{t('Pilih Kota dan Persona', 'Choose City and Persona')}</span>
                <span className="nr-desc">{t('Centang kota dan persona, lalu cari.', 'Tick cities and personas, then search.')}</span>
            </div>
            <div className="nr-filter">
                <div className="nr-filter__cities" role="group" aria-label={t('Kota', 'City')}>
                    {KOTA.map((k) => (
                        <button key={k} type="button" className="nr-chipbtn" aria-pressed={kota.includes(k)} onClick={() => setKota(balik(kota, k))}>
                            {k}
                        </button>
                    ))}
                </div>
                <div role="group" aria-label="Persona" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {PERSONA_IDS.map((p) => {
                        const on = persona.includes(p);
                        return (
                            <button key={p} type="button" className="nr-popt nr-popt--sm" role="checkbox" aria-checked={on} onClick={() => setPersona(balik(persona, p))}>
                                {PERSONA[p].label}
                                <span className="nr-cbox">{on && <Ikon name="check" size={12} strokeWidth={3} />}</span>
                            </button>
                        );
                    })}
                </div>
                {/* "Pakai persona sesi" mengembalikan centang ke persona sesi; tombol Cari nonaktif bila tidak ada persona dicentang */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <button type="button" className="nr-linkcaps" onClick={() => setPersona(personaSesi)}>
                        {t('Pakai persona sesi', 'Use session persona')}
                    </button>
                    <button type="button" className="nr-btn" disabled={!persona.length} onClick={() => onCari(kota, persona)}>
                        {t('Cari', 'Search')}
                    </button>
                </div>
            </div>
        </section>
    );
}
