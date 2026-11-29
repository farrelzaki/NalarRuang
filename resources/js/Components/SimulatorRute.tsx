/** Simulator Rute (8.8, FR-10, FR-11, FR-16). Titik A/B dipilih di peta atau diketik (saran dari /api/lokasi). */
import { useEffect, useState } from 'react';
import type { CommuteResponse, LangkahRute, RutePribadi, RutePublik, SaranLokasi } from '@/types';
import { api } from '@/lib/api';
import { teksServer, useBahasa } from '@/lib/bahasa';
import { cx, rupiah, WARNA_LIN } from '@/lib/nalar';
import { Ikon, Keadaan, Toggle } from './Dasar';

export type Moda = 'mobil' | 'motor' | 'transit';
export type TitikRute = { lat: number; lng: number; label: string } | null;

type Props = {
    a: TitikRute;
    b: TitikRute;
    menunggu: 'a' | 'b' | null;
    /** Mobil dan motor di-fetch paralel (masing-masing /api/commute, parameter kendaraan berbeda) agar 3 kotak moda tampil sekaligus. */
    hasilMobil: CommuteResponse | null;
    hasilMotor: CommuteResponse | null;
    memuat: boolean;
    moda: Moda;
    onModa: (m: Moda) => void;
    /** Rute alternatif (maks 3 per moda, ala Google Maps): indeks terpilih per moda, 0 = tercepat/terbaik. */
    altIndex: Record<Moda, number>;
    onAltIndex: (m: Moda, i: number) => void;

    // Konsumsi BBM (bawaan 12 km/L mobil, 40 km/L motor; lihat Pages/Peta.tsx)
    konsumsiBbm?: number;
    onUbahKonsumsiBbm?: (kmLiter: number) => void;

    lewatTol: boolean;
    onLewatTol: () => void;
    hindariGg: boolean;
    onHindariGg: () => void;
    hargaBbm: number;
    onHargaBbm: (rp: number) => void;
    onPilihDiPeta: (titik: 'a' | 'b') => void;
    onIsiTitik: (kunci: 'a' | 'b', titik: NonNullable<TitikRute>) => void;
    onReset: () => void;
    onTutup: () => void;
    /** Mode Newbie: opsi tol, ganjil-genap, dan BBM dilipat di balik "Opsi lanjutan". */
    sederhana?: boolean;
};

export function SimulatorRute({
    a,
    b,
    menunggu,
    hasilMobil,
    hasilMotor,
    memuat,
    moda,
    onModa,
    altIndex,
    onAltIndex,
    konsumsiBbm = 12,
    onUbahKonsumsiBbm,
    lewatTol,
    onLewatTol,
    hindariGg,
    onHindariGg,
    hargaBbm,
    onHargaBbm,
    onPilihDiPeta,
    onIsiTitik,
    onReset,
    onTutup,
    sederhana = false,
}: Props) {
    const [opsiLanjutan, setOpsiLanjutan] = useState(false);
    const tampilLanjutan = !sederhana || opsiLanjutan;
    const { t, bahasa } = useBahasa();
    const kedua = !!(a && b);
    const isMotor = moda === 'motor';
    const daftarPribadi = isMotor ? hasilMotor?.pribadi : hasilMobil?.pribadi;
    const daftarPublik = hasilMobil?.publik ?? hasilMotor?.publik;
    const daftarAktif = moda === 'transit' ? daftarPublik : daftarPribadi;
    const aktifPribadi = daftarPribadi?.[altIndex[moda] ?? 0];
    const aktifPublik = daftarPublik?.[altIndex.transit ?? 0];
    const lengkap = kedua && !!(moda === 'transit' ? aktifPublik : aktifPribadi);

    const baris = (huruf: 'A' | 'B', titik: TitikRute, kunci: 'a' | 'b') => (
        <KolomTitik huruf={huruf} titik={titik} menunggu={menunggu === kunci} onPilihDiPeta={() => onPilihDiPeta(kunci)} onIsi={(x) => onIsiTitik(kunci, x)} />
    );

    const kotak = (kunci: Moda, ikon: string, label: string) => {
        // Kotak selalu menampilkan rute TERBAIK (indeks 0); alternatif dipilih lewat DaftarAlternatif di bawah.
        const m = (kunci === 'mobil' ? hasilMobil?.pribadi : kunci === 'motor' ? hasilMotor?.pribadi : daftarPublik)?.[0];
        const kosong = !kedua || (memuat && !m);
        const na = !kosong && !m;
        return (
            <button
                type="button"
                className="nr-mode"
                aria-pressed={lengkap && moda === kunci}
                disabled={kosong || na}
                onClick={() => onModa(kunci)}
                aria-label={label + (kosong ? '' : na ? t(', tidak tersedia', ', not available') : `, ${m!.waktu_menit} ${t('menit', 'minutes')}, ${rupiah(m!.biaya)}`)}
            >
                <span className="nr-mode__label">
                    <Ikon name={ikon} size={14} />
                    {label}
                </span>
                {kosong ? (
                    <span className="nr-mode__time" style={{ color: 'var(--ink-40)' }}>
                        {memuat ? '…' : '—'}
                    </span>
                ) : na ? (
                    <>
                        <span className="nr-mode__na">{t('Tidak tersedia', 'Not available')}</span>
                        <span className="nr-mode__cost">{kunci === 'transit' ? t('Tidak ada stasiun atau halte di dekat titik', 'No station or stop near the point') : t('Coba titik yang lebih dekat ke jalan', 'Try a point closer to a road')}</span>
                    </>
                ) : (
                    <>
                        <span>
                            <span className="nr-mode__time">{m!.waktu_menit}</span>
                            <span className="nr-mode__unit">{t('mnt', 'min')}</span>
                        </span>
                        <span className="nr-mode__cost">{rupiah(m!.biaya)}</span>
                    </>
                )}
            </button>
        );
    };

    const jarak = aktifPribadi?.jarak_km ?? aktifPublik?.jarak_km ?? 0;
    const langkah = lengkap && moda === 'transit' ? aktifPublik?.langkah : undefined;
    const rincian = lengkap && moda === 'transit' && aktifPublik && !langkah ? `${teksServer(aktifPublik.rincian)}. ` : '';
    const literDibutuhkan = jarak > 0 && konsumsiBbm > 0 ? (jarak / konsumsiBbm).toFixed(1) : '0';

    return (
        <section className="nr-route nr-float" aria-label={t('Simulator Rute', 'Route Simulator')}>
            <div className="nr-route__head">
                <span className="nr-label">{t('Simulator Rute', 'Route Simulator')}</span>
                {lengkap && jarak != null && <span className="nr-route__dist">{jarak.toLocaleString(bahasa === 'en' ? 'en-US' : 'id-ID')} km</span>}
                {(a || b) && (
                    <button type="button" className="nr-iconbtn" aria-label={t('Reset rute', 'Reset route')} title="Reset" onClick={onReset}>
                        <Ikon name="rotate-ccw" size={14} />
                    </button>
                )}
                <button type="button" className="nr-iconbtn" aria-label={t('Tutup Simulator Rute', 'Close Route Simulator')} onClick={onTutup}>
                    <Ikon name="x" size={14} />
                </button>
            </div>

            <div className="nr-route__points">
                {baris('A', a, 'a')}
                {baris('B', b, 'b')}
            </div>

            {/* KOTAK MODA: Mobil, Motor, Transit tampil sekaligus (hasilMobil dan hasilMotor di-fetch paralel) */}
            <div className="nr-route__modes" role="group" aria-label={t('Moda', 'Mode')}>
                {kotak('mobil', 'car', t('Mobil', 'Car'))}
                {kotak('motor', 'bike', t('Motor', 'Motorcycle'))}
                {kotak('transit', 'tram-front', t('Transit', 'Transit'))}
            </div>

            {/* RUTE ALTERNATIF moda aktif (maks 3, ala Google Maps); hanya tampil bila ada >1 pilihan */}
            {lengkap && daftarAktif && daftarAktif.length > 1 && (
                <DaftarAlternatif daftar={daftarAktif} terpilih={altIndex[moda] ?? 0} onPilih={(i) => onAltIndex(moda, i)} />
            )}

            {lengkap && sederhana && (moda === 'mobil' || moda === 'motor') && (
                <button type="button" className="nr-route__lanjutan" aria-expanded={opsiLanjutan} onClick={() => setOpsiLanjutan((o) => !o)}>
                    <Ikon name="sliders-horizontal" size={13} />
                    {opsiLanjutan ? t('Sembunyikan opsi lanjutan', 'Hide advanced options') : t('Opsi lanjutan: tol, ganjil-genap, BBM', 'Advanced options: tolls, odd-even, fuel')}
                </button>
            )}

            {/* OPSI JALAN TOL (HANYA MUNCUL PADA MOBIL; MOTOR DILARANG LEWAT TOL DI INDONESIA) */}
            {lengkap && tampilLanjutan && moda === 'mobil' && (
                <div className="nr-route__opsi">
                    <span>{t('Lewat jalan tol', 'Use toll roads')}</span>
                    <Toggle checked={lewatTol} label={t('Lewat jalan tol', 'Use toll roads')} onChange={onLewatTol} />
                </div>
            )}

            {/* OPSI GANJIL-GENAP (HANYA MOBIL) */}
            {lengkap && tampilLanjutan && moda === 'mobil' && (
                <div className="nr-route__opsi">
                    <span>{t('Hindari ruas ganjil-genap', 'Avoid odd-even roads')}</span>
                    <Toggle checked={hindariGg} label={t('Hindari ruas ganjil-genap', 'Avoid odd-even roads')} onChange={onHindariGg} />
                </div>
            )}

            {lengkap && moda === 'mobil' && <InfoGanjilGenap gg={aktifPribadi?.ganjil_genap} />}
            {lengkap && moda === 'mobil' && <SaranJalanKaki alternatif={aktifPribadi?.jalan_kaki_alternatif} />}
            {lengkap && tampilLanjutan && (moda === 'mobil' || moda === 'motor') && <IsianBbm nilai={hargaBbm} onSimpan={onHargaBbm} />}
            {lengkap && tampilLanjutan && (moda === 'mobil' || moda === 'motor') && <IsianKonsumsiBbm nilai={konsumsiBbm} onSimpan={(val) => onUbahKonsumsiBbm?.(val)} />}

            {langkah && <DaftarLangkah langkah={langkah} biayaOjol={aktifPublik?.biaya_ojol ?? 0} biayaTransum={aktifPublik?.biaya_transum} />}
            {memuat && <Keadaan kind="memuat" konteks="rute" />}

            {lengkap && (
                <p className="nr-route__foot">
                    {rincian}
                    {(moda === 'mobil' || moda === 'motor') && aktifPribadi?.biaya_bbm != null &&
                        t(
                            `BBM ${rupiah(aktifPribadi.biaya_bbm)}${!isMotor && aktifPribadi.biaya_tol ? ` + tol ${rupiah(aktifPribadi.biaya_tol)}` : ''} (perkiraan). `,
                            `Fuel ${rupiah(aktifPribadi.biaya_bbm)}${!isMotor && aktifPribadi.biaya_tol ? ` + tolls ${rupiah(aktifPribadi.biaya_tol)}` : ''} (estimate). `,
                        )}
                    {(moda === 'mobil' || moda === 'motor') && (
                        <span>
                            {t(
                                `Est. konsumsi ${isMotor ? 'Motor' : 'Mobil'}: ±${literDibutuhkan} Liter (${konsumsiBbm} km/L). `,
                                `Est. ${isMotor ? 'Motorcycle' : 'Car'} fuel: ±${literDibutuhkan} Litres (${konsumsiBbm} km/L). `,
                            )}
                        </span>
                    )}
                    {t('Estimasi tanpa lalu lintas real-time.', 'Estimate without real-time traffic.')}
                </p>
            )}
        </section>
    );
}

/** Daftar rute alternatif moda yang sedang aktif (maks 3, terurut dari terbaik), ala kartu rute Google Maps. */
function DaftarAlternatif({ daftar, terpilih, onPilih }: { daftar: (RutePribadi | RutePublik)[]; terpilih: number; onPilih: (i: number) => void }) {
    const { t } = useBahasa();
    return (
        <div className="nr-route__alt" role="group" aria-label={t('Rute alternatif', 'Alternative routes')}>
            {daftar.map((r, i) => (
                <button
                    key={i}
                    type="button"
                    className={cx('nr-route__altitem', i === terpilih && 'nr-route__altitem--aktif')}
                    aria-pressed={i === terpilih}
                    onClick={() => onPilih(i)}
                >
                    <span className="nr-route__alt-label">{i === 0 ? t('Tercepat', 'Fastest') : t(`Alternatif ${i}`, `Alternative ${i}`)}</span>
                    <span className="nr-route__alt-menit">
                        {r.waktu_menit} {t('mnt', 'min')}
                    </span>
                    <span className="nr-route__alt-biaya">{rupiah(r.biaya)}</span>
                </button>
            ))}
        </div>
    );
}

/** Titik dekat garis lurus tapi rute mobil memutar jauh (kemungkinan hanya terjangkau lewat gang): tawarkan jalan kaki langsung. */
function SaranJalanKaki({ alternatif }: { alternatif?: { menit: number; meter: number } | null }) {
    const { t } = useBahasa();
    if (!alternatif) return null;
    const jarak = alternatif.meter < 1000 ? `${Math.round(alternatif.meter / 10) * 10} m` : `${(alternatif.meter / 1000).toFixed(1)} km`;
    return (
        <p className="nr-route__gg" role="status">
            <Ikon name="footprints" size={12} />
            <span>
                {t(
                    `Rute mobil memutar; titik ini mungkin lebih cepat dicapai jalan kaki langsung (±${alternatif.menit} mnt, ${jarak}).`,
                    `The car route loops around; this point may be faster on foot directly (±${alternatif.menit} min, ${jarak}).`,
                )}
            </span>
        </p>
    );
}

/** Keterangan ganjil-genap DKI (Pergub 88/2019) untuk rute kendaraan pribadi (T-024). */
function InfoGanjilGenap({ gg }: { gg?: { hindari: boolean; ruas: string[] } }) {
    const { t } = useBahasa();
    if (!gg) return null;
    const ruas = gg.ruas.join(', ');
    const jam = t('Berlaku Senin–Jumat 06.00–10.00 & 16.00–21.00 WIB, kecuali libur nasional.', 'Applies Mon–Fri 06:00–10:00 & 16:00–21:00, except public holidays.');
    let teks: string;
    if (gg.hindari) {
        teks = ruas
            ? t(`Ruas ganjil-genap yang tidak bisa dihindari: ${ruas}.`, `Odd-even roads that could not be avoided: ${ruas}.`)
            : t('Rute tidak menyusuri ruas ganjil-genap.', 'The route avoids odd-even roads.');
    } else {
        if (!ruas) return null;
        teks = t(`Rute melewati ruas ganjil-genap: ${ruas}. ${jam}`, `The route uses odd-even roads: ${ruas}. ${jam}`);
    }
    return (
        <p className={cx('nr-route__gg', gg.hindari && !ruas && 'nr-route__gg--aman')} role="status">
            <Ikon name={gg.hindari && !ruas ? 'check' : 'info'} size={12} />
            <span>{teks}</span>
        </p>
    );
}

/** Langkah perjalanan transportasi umum ala aplikasi navigasi (T-042). */
function DaftarLangkah({ langkah, biayaOjol, biayaTransum }: { langkah: LangkahRute[]; biayaOjol: number; biayaTransum?: number }) {
    const { t, bahasa } = useBahasa();
    const jarak = (m: number) =>
        m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toLocaleString(bahasa === 'en' ? 'en-US' : 'id-ID', { maximumFractionDigits: 1 })} km`;
    const tempat = (s: string) => (s === 'tujuan' ? t('tujuan', 'your destination') : s);
    return (
        <ol className="nr-langkah" aria-label={t('Langkah perjalanan', 'Journey steps')}>
            {langkah.map((l, i) => {
                let ikon = 'footprints';
                let warna = 'var(--ink-40)';
                let judul: string;
                let ket: string;
                if (l.tipe === 'jalan') {
                    judul = t(`Jalan kaki ke ${tempat(l.ke)}`, `Walk to ${tempat(l.ke)}`);
                    ket = `${l.menit} ${t('mnt', 'min')} · ${jarak(l.meter)}`;
                } else if (l.tipe === 'ojol') {
                    ikon = 'bike';
                    warna = 'var(--green-500)';
                    judul = t(`Naik ojek online ke ${tempat(l.ke)}`, `Take a ride-hailing motorbike to ${tempat(l.ke)}`);
                    ket = `${l.menit} ${t('mnt', 'min')} · ${jarak(l.meter)} · ±${rupiah(l.biaya ?? 0)}`;
                } else if (l.tipe === 'pindah') {
                    judul = t(`Pindah di ${l.di}`, `Transfer at ${l.di}`) + (l.ke && l.ke !== l.di ? ` → ${l.ke}` : '');
                    ket = `${t('Jalan', 'Walk')} ${jarak(l.meter)} · ${l.menit} ${t('mnt', 'min')}`;
                } else {
                    const n = l as Extract<LangkahRute, { tipe: 'naik' }>;
                    ikon = n.jenis === 'tj' ? 'bus-front' : 'tram-front';
                    warna = WARNA_LIN[n.lin] ?? 'var(--navy-900)';
                    judul = t(`${n.moda}: ${n.dari} → ${n.ke}`, `${n.moda}: ${n.dari} → ${n.ke}`);
                    ket = `${n.henti} ${n.jenis === 'tj' ? t('halte', n.henti > 1 ? 'stops' : 'stop') : t('stasiun', n.henti > 1 ? 'stations' : 'station')} · ${n.menit} ${t('mnt', 'min')}`;
                }
                return (
                    <li key={i} className={cx('nr-langkah__baris', l.tipe === 'naik' && 'nr-langkah__baris--naik')} style={{ ['--warna' as string]: warna }}>
                        <span className="nr-langkah__ikon" aria-hidden="true">
                            <Ikon name={ikon} size={13} />
                        </span>
                        <span className="nr-langkah__teks">
                            <span className="nr-langkah__judul">{judul}</span>
                            <span className="nr-langkah__ket">{ket}</span>
                        </span>
                    </li>
                );
            })}
            {(biayaOjol > 0 || biayaTransum != null) && (
                <li className="nr-langkah__biaya">
                    {biayaOjol > 0
                        ? t(`Tarif transum ${rupiah(biayaTransum ?? 0)} + ojol ±${rupiah(biayaOjol)}`, `Transit fare ${rupiah(biayaTransum ?? 0)} + ride-hailing ±${rupiah(biayaOjol)}`)
                        : t(`Tarif resmi ${rupiah(biayaTransum ?? 0)}`, `Official fare ${rupiah(biayaTransum ?? 0)}`)}
                </li>
            )}
        </ol>
    );
}

function IsianBbm({ nilai, onSimpan }: { nilai: number; onSimpan: (rp: number) => void }) {
    const { t } = useBahasa();
    const [teks, setTeks] = useState(String(nilai));
    useEffect(() => setTeks(String(nilai)), [nilai]);
    const simpan = () => {
        const rp = Math.round(Number(teks.replace(/\D/g, '')));
        if (rp >= 5000 && rp <= 30000) onSimpan(rp);
        else setTeks(String(nilai));
    };
    return (
        <label className="nr-route__opsi">
            <span>{t('Harga BBM per liter (Rp)', 'Fuel price per litre (Rp)')}</span>
            <input
                className="nr-route__bbm"
                inputMode="numeric"
                value={teks}
                onChange={(e) => setTeks(e.target.value)}
                onBlur={simpan}
                onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
                aria-label={t('Harga BBM per liter dalam rupiah', 'Fuel price per litre in rupiah')}
            />
        </label>
    );

}

function IsianKonsumsiBbm({ nilai, onSimpan }: { nilai: number; onSimpan: (kmLiter: number) => void }) {
    const { t } = useBahasa();
    const [teks, setTeks] = useState(String(nilai));
    useEffect(() => setTeks(String(nilai)), [nilai]);
    const simpan = () => {
        const val = Number(teks.replace(/\D/g, ''));
        if (val > 0 && val <= 100) onSimpan(val);
        else setTeks(String(nilai));
    };
    return (
        <label className="nr-route__opsi">
            <span>{t('Konsumsi BBM (km/liter)', 'Fuel consumption (km/L)')}</span>
            <input
                className="nr-route__bbm"
                inputMode="numeric"
                value={teks}
                onChange={(e) => setTeks(e.target.value)}
                onBlur={simpan}
                onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
                aria-label={t('Konsumsi BBM dalam kilometer per liter', 'Fuel consumption in km per liter')}
            />
        </label>
    );
}

/** Kolom titik A/B: bisa diketik (min. 3 huruf) dengan saran lokasi, atau dipilih di peta. */
function KolomTitik({ huruf, titik, menunggu, onPilihDiPeta, onIsi }: {
    huruf: 'A' | 'B';
    titik: TitikRute;
    menunggu: boolean;
    onPilihDiPeta: () => void;
    onIsi: (t: NonNullable<TitikRute>) => void;
}) {
    const { t } = useBahasa();
    const [teks, setTeks] = useState('');
    const [ketik, setKetik] = useState(false);
    const [saran, setSaran] = useState<SaranLokasi[]>([]);

    useEffect(() => {
        const q = teks.trim();
        if (!ketik || q.length < 3) {
            setSaran([]);
            return;
        }
        const ctrl = new AbortController();
        const jeda = setTimeout(() => api.lokasi(q, ctrl.signal).then((r) => setSaran(r.hasil)).catch(() => {}), 300);
        return () => {
            clearTimeout(jeda);
            ctrl.abort();
        };
    }, [teks, ketik]);

    const pilih = (s: SaranLokasi) => {
        onIsi({ lat: s.lat, lng: s.lng, label: `${s.nama}, ${s.keterangan}` });
        setKetik(false);
        setSaran([]);
    };
    const jenis = { wilayah: t('Kelurahan', 'Area'), stasiun: t('Stasiun', 'Station'), halte: t('Halte', 'Stop'), poi: t('Tempat', 'Place') };

    return (
        <div className="nr-route__row">
            <span className={cx('nr-route__dot', huruf === 'A' && 'nr-route__dot--a')} aria-hidden="true">
                {huruf}
            </span>
            <label className="nr-route__field">
                <span className="nr-sr">{huruf === 'A' ? t('Titik asal', 'Origin') : t('Titik tujuan', 'Destination')}</span>
                <input
                    className="nr-route__input"
                    value={ketik ? teks : titik ? teksServer(titik.label) : ''}
                    placeholder={menunggu ? t('Klik peta atau ketik nama tempat…', 'Click the map or type a place…') : t('Ketik nama tempat atau pilih di peta', 'Type a place or pick on the map')}
                    onFocus={() => {
                        setKetik(true);
                        setTeks('');
                    }}
                    onChange={(e) => setTeks(e.target.value)}
                    onBlur={() => setTimeout(() => setKetik(false), 150)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && saran[0]) pilih(saran[0]);
                        if (e.key === 'Escape') (e.currentTarget as HTMLInputElement).blur();
                    }}
                    role="combobox"
                    aria-expanded={saran.length > 0}
                    aria-autocomplete="list"
                />
                {!titik && !ketik && (
                    <button type="button" className="nr-linkcaps" onClick={onPilihDiPeta}>
                        {t('Pilih di peta', 'Pick on map')}
                    </button>
                )}
                {ketik && saran.length > 0 && (
                    <ul className="nr-route__saran" role="listbox">
                        {saran.map((s, i) => (
                            <li key={`${s.jenis}-${s.nama}-${i}`} role="option" aria-selected={i === 0}>
                                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pilih(s)}>
                                    <span className="nr-route__saran-nama">{s.nama}</span>
                                    <span className="nr-route__saran-ket">{s.jenis === 'wilayah' ? s.keterangan : jenis[s.jenis]}</span>
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
            </label>
        </div>
    );
}