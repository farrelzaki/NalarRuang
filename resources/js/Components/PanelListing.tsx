/**
 * Listing rumah di peta utama (FR-24, disetujui PM dan tim 26 Nov 2026; dipindah dari /demo-perumahan
 * atas evaluasi tim 29 Nov 2026). Pencarian memakai GET /api/perumahan/cari untuk seluruh Jabodetabek;
 * teks, tipe, dan harga disaring di klien agar kontrak API yang dibekukan tidak berubah.
 * Token kelola disimpan di localStorage perangkat penjual (bukan preferensi persona, bukan data pribadi).
 *
 * [FR-24] Dirender Pages/Peta.tsx saat `panelKiri === 'listing'` (dibuka dari mode pencarian 'rumah' di Pencarian.tsx).
 * Komponen ini TIDAK memanggil API langsung; semua permintaan lewat callback dari Peta.tsx:
 *   [ALUR] buka panel -> Peta.tsx muatListing() -> [API] GET /api/perumahan/cari?bbox=BBOX_JABODETABEK (api.perumahan.cari)
 *          -> prop `fc` -> saringListing() di klien -> daftar hasil -> klik -> onPilih -> peta terbang ke titik (FR-07).
 *   [ALUR] "Pasang listing" -> onTambah(true) -> pengguna klik peta (titikBaru) -> FormListing -> onUnggah
 *          -> [API] POST /api/perumahan (api.perumahan.unggah) -> token_kelola disimpan Peta.tsx ke localStorage.
 *   [ALUR] "Hapus listing saya" (hanya bila token ada di perangkat ini) -> onHapus
 *          -> [API] DELETE /api/perumahan/{id} dengan token_kelola (api.perumahan.hapus).
 * Batas cakupan: harga hanya indikatif; kontak langsung lewat WhatsApp, tidak ada transaksi/pembayaran.
 *
 * Daftar isi: TIPE_LISTING/SATUAN/BATAS_HARGA (label & pilihan filter), kunciToken/tokenListing (token di localStorage),
 * saringListing (filter murni), PanelListing (kerangka panel + daftar), DetailListing (kartu listing terpilih),
 * FormListing (formulir pasang listing).
 */
import { useMemo, useState, type FormEvent } from 'react';
import { useBahasa, type Dwi } from '@/lib/bahasa';
import { cx } from '@/lib/nalar';
import type { HargaSatuan, PerumahanFeatureCollection, PerumahanProperties, PerumahanRequest, TipePerumahan } from '@/types/perumahan';
import { Ikon, Keadaan } from './Dasar';

/** Label dwibahasa tipe listing; diekspor juga untuk dropdown formulir. */
export const TIPE_LISTING: Record<TipePerumahan, Dwi> = { rumah: ['Rumah', 'House'], kos: ['Kos', 'Boarding room'], apartemen: ['Apartemen', 'Apartment'] };
/** Label satuan harga: 'jual' = harga jual, sisanya sewa per bulan / per tahun (sama dengan HARGA_SATUAN di server). */
const SATUAN: Record<HargaSatuan, Dwi> = { jual: ['dijual', 'for sale'], sewa_bulan: ['/bulan', '/month'], sewa_tahun: ['/tahun', '/year'] };
/** Pilihan filter harga maksimum (Rupiah). Satu daftar untuk jual dan sewa: ambang kecil cocok untuk sewa, besar untuk jual. */
const BATAS_HARGA: { nilai: number | null; label: Dwi }[] = [
    { nilai: null, label: ['Semua harga', 'Any price'] },
    { nilai: 2_000_000, label: ['≤ Rp2 jt', '≤ Rp2M'] },
    { nilai: 10_000_000, label: ['≤ Rp10 jt', '≤ Rp10M'] },
    { nilai: 500_000_000, label: ['≤ Rp500 jt', '≤ Rp500M'] },
    { nilai: 1_000_000_000, label: ['≤ Rp1 M', '≤ Rp1B'] },
    { nilai: 2_000_000_000, label: ['≤ Rp2 M', '≤ Rp2B'] },
];

/**
 * Kunci localStorage untuk token kelola listing `id`. Dipakai juga Peta.tsx untuk menyimpan (setelah unggah) dan
 * menghapus (setelah hapus) token. Token = pengganti akun: bukti bahwa perangkat ini pemasang listing tersebut.
 */
export const kunciToken = (id: number) => `nr-perumahan-token-${id}`;
/** Baca token kelola listing `id` dari perangkat ini; null bila tidak ada. */
export function tokenListing(id: number): string | null {
    // [CADANGAN] localStorage bisa melempar galat (mode privat / diblokir): anggap saja token tidak ada.
    try {
        return localStorage.getItem(kunciToken(id));
    } catch {
        return null;
    }
}

/** Format Rupiah gaya Indonesia, mis. Rp500.000.000. */
const rupiah = (n: number) => `Rp${n.toLocaleString('id-ID')}`;

/**
 * Saring listing menurut teks (nama/deskripsi), tipe, dan harga maksimum; logika murni.
 * Penyaringan sengaja di klien supaya kontrak GET /api/perumahan/cari yang beku tidak perlu parameter baru.
 * @returns larik Feature yang lolos (kosong bila `fc` belum dimuat).
 */
export function saringListing(fc: PerumahanFeatureCollection | null, kueri: string, tipe: TipePerumahan | null, hargaMaks: number | null) {
    if (!fc) return [];
    // Kueri dipecah per kata (tanpa membedakan huruf besar/kecil); listing harus memuat SEMUA kata (logika AND).
    const kata = kueri.toLowerCase().split(/\s+/).filter(Boolean);
    return fc.features.filter((f) => {
        const p = f.properties;
        if (tipe && p.tipe !== tipe) return false;
        // Saat filter harga aktif, listing tanpa harga ikut disembunyikan.
        if (hargaMaks != null && (p.harga == null || p.harga > hargaMaks)) return false;
        const teks = `${p.nama} ${p.deskripsi ?? ''}`.toLowerCase();
        return kata.every((k) => teks.includes(k));
    });
}

/**
 * Props dari Pages/Peta.tsx. `fc` = hasil GET /api/perumahan/cari (null sebelum dimuat), `kueri` = kata kunci dari
 * kotak pencarian, `aktif` = id listing terpilih. onUnggah/onHapus mengembalikan Promise agar formulir bisa
 * menampilkan status kirim dan galat.
 */
type Props = {
    fc: PerumahanFeatureCollection | null;
    memuat: boolean;
    galat: string | null;
    kueri: string;
    aktif: number | null;
    onPilih: (p: PerumahanProperties, titik: { lat: number; lng: number }) => void;
    /** Mode pasang: pengguna mengklik peta untuk memilih lokasi; `titikBaru` hasilnya. */
    tambah: boolean;
    titikBaru: { lat: number; lng: number } | null;
    onTambah: (on: boolean) => void;
    onUnggah: (badan: PerumahanRequest) => Promise<{ id: number; token_kelola: string }>;
    onHapus: (id: number, token: string) => Promise<void>;
    onTutup: () => void;
};

/**
 * [FR-24] Panel kiri listing rumah: filter tipe & harga, kartu detail listing terpilih, daftar hasil, dan tombol
 * "Pasang listing". Dalam mode `tambah` isinya diganti FormListing.
 */
export function PanelListing(props: Props) {
    const { t } = useBahasa();
    const [tipe, setTipe] = useState<TipePerumahan | null>(null);
    const [hargaMaks, setHargaMaks] = useState<number | null>(null);
    const hasil = useMemo(() => saringListing(props.fc, props.kueri, tipe, hargaMaks), [props.fc, props.kueri, tipe, hargaMaks]);
    // Listing terpilih dicari dari seluruh `fc` (bukan `hasil`), jadi detailnya tetap tampil walau tersaring filter.
    const terpilih = props.fc?.features.find((f) => f.properties.id === props.aktif) ?? null;

    return (
        <section className="nr-top3 nr-float nr-listing" aria-label={t('Listing rumah', 'Home listings')}>
            <div className="nr-top3__head nr-listing__head">
                <span>
                    <span className="nr-label">{props.tambah ? t('Pasang Listing', 'Add a Listing') : t('Rumah Dijual & Disewa', 'Homes for Sale & Rent')}</span>
                    <span className="nr-desc">
                        {props.tambah
                            ? t('Lokasi, kontak WhatsApp, dan harga indikatif. Tanpa akun dan tanpa transaksi.', 'Location, WhatsApp contact, and an indicative price. No account, no transactions.')
                            : t('Listing dari penjual. Hubungi langsung lewat WhatsApp.', 'Listings from sellers. Contact them directly on WhatsApp.')}
                    </span>
                </span>
                <button type="button" className="nr-iconbtn" aria-label={t('Tutup', 'Close')} onClick={props.onTutup}>
                    <Ikon name="x" size={14} />
                </button>
            </div>

            {props.tambah ? (
                <FormListing titik={props.titikBaru} onBatal={() => props.onTambah(false)} onUnggah={props.onUnggah} />
            ) : (
                <>
                    <div className="nr-listing__filter">
                        <div className="nr-listing__chips" role="group" aria-label={t('Tipe', 'Type')}>
                            {([null, 'rumah', 'kos', 'apartemen'] as (TipePerumahan | null)[]).map((k) => (
                                <button key={k ?? 'semua'} type="button" className="nr-chip" aria-pressed={tipe === k} onClick={() => setTipe(k)}>
                                    {k ? t(TIPE_LISTING[k]) : t('Semua', 'All')}
                                </button>
                            ))}
                        </div>
                        <select className="nr-listing__harga" value={hargaMaks ?? ''} onChange={(e) => setHargaMaks(e.target.value ? Number(e.target.value) : null)} aria-label={t('Harga maksimum', 'Maximum price')}>
                            {BATAS_HARGA.map((b) => (
                                <option key={b.nilai ?? 'semua'} value={b.nilai ?? ''}>
                                    {t(b.label)}
                                </option>
                            ))}
                        </select>
                    </div>

                    {terpilih && <DetailListing p={terpilih.properties} onHapus={props.onHapus} />}

                    <div className="nr-top3__list">
                        {props.memuat ? (
                            <Keadaan kind="memuat" konteks="listing" />
                        ) : props.galat ? (
                            <Keadaan kind="galat" title={t('Listing gagal dimuat', 'Could not load listings')} text={props.galat} />
                        ) : !hasil.length ? (
                            <Keadaan
                                kind="kosong"
                                title={t('Belum ada listing yang cocok', 'No matching listings yet')}
                                text={props.kueri ? t('Coba kata kunci lain atau longgarkan filter.', 'Try other keywords or loosen the filters.') : t('Jadilah yang pertama memasang listing.', 'Be the first to add a listing.')}
                            />
                        ) : (
                            hasil.map((f) => {
                                const p = f.properties;
                                // GeoJSON menyimpan koordinat sebagai [lng, lat] (urutan x, y), bukan [lat, lng].
                                const [lng, lat] = f.geometry.coordinates;
                                return (
                                    <button key={p.id} type="button" className="nr-top3__item nr-listing__item" aria-selected={props.aktif === p.id} onClick={() => props.onPilih(p, { lat, lng })}>
                                        <span className="nr-top3__num nr-listing__ikon">
                                            <Ikon name={p.tipe === 'apartemen' ? 'landmark' : p.tipe === 'kos' ? 'box' : 'house'} size={14} />
                                        </span>
                                        <span className="nr-top3__text">
                                            <span className="nr-top3__name">{p.nama}</span>
                                            <span className="nr-top3__type">
                                                {t(TIPE_LISTING[p.tipe])}
                                                {p.harga != null && ` · ${rupiah(p.harga)} ${p.harga_satuan ? t(SATUAN[p.harga_satuan]) : ''}`}
                                            </span>
                                        </span>
                                    </button>
                                );
                            })
                        )}
                    </div>
                    <div className="nr-listing__kaki">
                        <button type="button" className="nr-listing__pasang" onClick={() => props.onTambah(true)}>
                            <Ikon name="plus" size={14} />
                            {t('Pasang listing', 'Add a listing')}
                        </button>
                    </div>
                </>
            )}
        </section>
    );
}

/**
 * Kartu detail listing terpilih: nama, tipe, harga, deskripsi, tautan WhatsApp, dan tombol hapus.
 * Tombol hapus hanya muncul bila token kelola listing ini tersimpan di perangkat ini (pemasangnya).
 */
function DetailListing({ p, onHapus }: { p: PerumahanProperties; onHapus: Props['onHapus'] }) {
    const { t } = useBahasa();
    const token = tokenListing(p.id);
    const [menghapus, setMenghapus] = useState(false);
    // Tautan wa.me butuh nomor format internasional tanpa '+': buang non-digit, lalu ganti awalan 0 dengan 62 (Indonesia).
    return (
        <div className="nr-listing__detail">
            <strong className="nr-listing__nama">{p.nama}</strong>
            <span className="nr-desc">{t(TIPE_LISTING[p.tipe])}</span>
            {p.harga != null && (
                <strong className="nr-listing__hargateks">
                    {rupiah(p.harga)} {p.harga_satuan && t(SATUAN[p.harga_satuan])}
                </strong>
            )}
            {p.deskripsi && <p className="nr-listing__desk">{p.deskripsi}</p>}
            <a className="nr-listing__wa" href={`https://wa.me/${p.kontak_wa.replace(/\D/g, '').replace(/^0/, '62')}`} target="_blank" rel="noopener noreferrer">
                {t('Hubungi via WhatsApp', 'Contact via WhatsApp')}
            </a>
            {token && (
                <button
                    type="button"
                    className="nr-listing__hapus"
                    disabled={menghapus}
                    onClick={() => {
                        setMenghapus(true);
                        onHapus(p.id, token).finally(() => setMenghapus(false));
                    }}
                >
                    {t('Hapus listing saya', 'Delete my listing')}
                </button>
            )}
        </div>
    );
}

/**
 * [FR-24] Formulir pasang listing. Lokasi diambil dari klik peta (`titik`), lalu nama, tipe, harga indikatif + satuan,
 * nomor WhatsApp, dan deskripsi. Setelah berhasil, formulir berganti menjadi layar "Listing terpasang!" yang
 * menampilkan token kelola (kode hapus) untuk dicatat.
 */
function FormListing({ titik, onBatal, onUnggah }: { titik: { lat: number; lng: number } | null; onBatal: () => void; onUnggah: Props['onUnggah'] }) {
    const { t } = useBahasa();
    const [nama, setNama] = useState('');
    const [tipe, setTipe] = useState<TipePerumahan>('rumah');
    const [harga, setHarga] = useState('');
    const [satuan, setSatuan] = useState<HargaSatuan>('jual');
    const [wa, setWa] = useState('');
    const [deskripsi, setDeskripsi] = useState('');
    const [mengirim, setMengirim] = useState(false);
    const [galat, setGalat] = useState<string | null>(null);
    // Token kelola dari respons POST /api/perumahan; terisi = unggah berhasil.
    const [token, setToken] = useState<string | null>(null);

    if (token) {
        return (
            <div className="nr-listing__form">
                <strong>{t('Listing terpasang!', 'Listing published!')}</strong>
                <p className="nr-desc">{t('Kode hapus listing (tersimpan di perangkat ini; catat juga untuk jaga-jaga). Listing tampil 90 hari.', 'Listing delete code (saved on this device; note it down too). The listing stays up for 90 days.')}</p>
                <code className="nr-listing__token">{token}</code>
                <button type="button" className="nr-listing__pasang" onClick={onBatal}>
                    {t('Selesai', 'Done')}
                </button>
            </div>
        );
    }

    /** [API] POST /api/perumahan lewat onUnggah. Validasi utama (nomor WA, batas Jabodetabek) tetap di server (422 -> `galat`). */
    const kirim = (e: FormEvent) => {
        e.preventDefault();
        if (!titik || !nama.trim() || !wa.trim()) return;
        setMengirim(true);
        setGalat(null);
        // Harga boleh diketik dengan titik/spasi ("500.000.000"); ambil digitnya saja. Satuan hanya dikirim bila harga diisi.
        const angka = harga.replace(/\D/g, '');
        onUnggah({ nama: nama.trim(), deskripsi: deskripsi.trim() || undefined, tipe, harga: angka ? Number(angka) : undefined, harga_satuan: angka ? satuan : undefined, kontak_wa: wa.trim(), lat: titik.lat, lng: titik.lng })
            .then((r) => setToken(r.token_kelola))
            .catch((er: Error) => setGalat(er.message))
            .finally(() => setMengirim(false));
    };

    return (
        <form className="nr-listing__form" onSubmit={kirim}>
            <p className={cx('nr-listing__langkah', titik && 'is-tuntas')}>
                <Ikon name={titik ? 'check' : 'map-pin'} size={14} />
                {titik ? t('Lokasi dipilih. Klik peta lagi untuk memindahkannya.', 'Location set. Click the map again to move it.') : t('Klik lokasi rumah di peta.', 'Click the home’s location on the map.')}
            </p>
            <label>
                {t('Nama', 'Name')}
                <input value={nama} onChange={(e) => setNama(e.target.value)} placeholder={t('Rumah 2 lantai dekat stasiun', '2-storey house near the station')} maxLength={120} required />
            </label>
            <label>
                {t('Tipe', 'Type')}
                <select value={tipe} onChange={(e) => setTipe(e.target.value as TipePerumahan)}>
                    {(Object.keys(TIPE_LISTING) as TipePerumahan[]).map((k) => (
                        <option key={k} value={k}>
                            {t(TIPE_LISTING[k])}
                        </option>
                    ))}
                </select>
            </label>
            <div className="nr-listing__baris">
                <label>
                    {t('Harga (opsional)', 'Price (optional)')}
                    <input inputMode="numeric" value={harga} onChange={(e) => setHarga(e.target.value)} placeholder="500000000" />
                </label>
                <label>
                    {t('Satuan', 'Unit')}
                    <select value={satuan} onChange={(e) => setSatuan(e.target.value as HargaSatuan)}>
                        {(Object.keys(SATUAN) as HargaSatuan[]).map((k) => (
                            <option key={k} value={k}>
                                {t(SATUAN[k])}
                            </option>
                        ))}
                    </select>
                </label>
            </div>
            <label>
                {t('Nomor WhatsApp', 'WhatsApp number')}
                <input value={wa} onChange={(e) => setWa(e.target.value)} placeholder="081234567890" inputMode="tel" required />
            </label>
            <label>
                {t('Deskripsi (opsional)', 'Description (optional)')}
                <textarea value={deskripsi} onChange={(e) => setDeskripsi(e.target.value)} rows={3} maxLength={1000} />
            </label>
            {galat && <p className="nr-listing__galat">{galat}</p>}
            <div className="nr-listing__baris">
                <button type="button" className="nr-listing__batal" onClick={onBatal}>
                    {t('Batal', 'Cancel')}
                </button>
                <button type="submit" className="nr-listing__pasang" disabled={mengirim || !titik || !nama.trim() || !wa.trim()}>
                    {mengirim ? t('Mengirim...', 'Submitting...') : t('Pasang listing', 'Publish listing')}
                </button>
            </div>
        </form>
    );
}
