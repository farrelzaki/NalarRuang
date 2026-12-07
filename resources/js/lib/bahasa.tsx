/**
 * Pilihan bahasa antarmuka: Indonesia (bawaan, SRS B02) atau Inggris.
 * Teks ditulis berpasangan di tempat pemakaiannya: t('Detail Lokasi', 'Location Details').
 * Pilihan bahasa disimpan di localStorage; ini preferensi tampilan, bukan data pribadi atau persona.
 *
 * DWIBAHASA (SRS B02, 6.2). Dipasang di akar aplikasi oleh resources/js/app.tsx (<BahasaProvider>).
 * Daftar isi:
 *   - pilihTeks / bahasaAktif   : pilih teks ID/EN, juga untuk kode di luar React (Map/isiPeta.ts).
 *   - BahasaProvider / useBahasa: konteks React; komponen memanggil `const { t } = useBahasa()` lalu t('Teks', 'Text').
 *   - PilihBahasa               : tombol "ID / EN".
 *   - teksServer                : menerjemahkan teks berbahasa Indonesia dari API ke Inggris DI KLIEN,
 *                                 sehingga kontrak API tidak perlu diubah.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Bahasa = 'id' | 'en';
/** Pasangan teks [Indonesia, Inggris]. */
export type Dwi = readonly [string, string];

// Kunci localStorage untuk pilihan bahasa (boleh jangka panjang: bukan persona, bukan data pribadi).
const KUNCI = 'nalarruang.bahasa';
// Salinan bahasa aktif di level modul, diperbarui tiap render BahasaProvider, agar bisa dibaca kode non-React.
let aktif: Bahasa = 'id';

/** Untuk kode di luar React (mis. popup Leaflet di Map/). */
export function bahasaAktif(): Bahasa {
    return aktif;
}

/**
 * Pilih teks sesuai bahasa. Dua bentuk pemanggilan:
 *   pilihTeks(b, 'Teks', 'Text')        -> dua string terpisah (bila `en` kosong, teks Indonesia dipakai);
 *   pilihTeks(b, ['Teks', 'Text'])      -> pasangan Dwi (dipakai data di lib/nalar.ts).
 */
export function pilihTeks(bahasa: Bahasa, teks: string | Dwi, en?: string): string {
    if (typeof teks !== 'string') return bahasa === 'en' ? teks[1] : teks[0];
    return bahasa === 'en' && en !== undefined ? en : teks;
}

/** Bahasa awal dari localStorage; bawaan 'id'. try/catch karena localStorage bisa diblokir (mode privat). */
function bacaAwal(): Bahasa {
    try {
        return localStorage.getItem(KUNCI) === 'en' ? 'en' : 'id';
    } catch {
        return 'id';
    }
}

type Konteks = {
    bahasa: Bahasa;
    setBahasa: (b: Bahasa) => void;
    t: (teks: string | Dwi, en?: string) => string;
};

// Nilai bawaan konteks (bila komponen dipakai di luar provider): selalu bahasa Indonesia.
const KonteksBahasa = createContext<Konteks>({ bahasa: 'id', setBahasa: () => {}, t: (teks) => pilihTeks('id', teks) });

/**
 * Penyedia konteks bahasa untuk seluruh aplikasi (dipasang di app.tsx).
 * Efek samping: menulis `aktif` (modul), atribut <html lang>, dan localStorage saat bahasa diganti.
 */
export function BahasaProvider({ children }: { children: ReactNode }) {
    const [bahasa, setState] = useState<Bahasa>(bacaAwal);
    aktif = bahasa;

    // <html lang="id|en"> untuk pembaca layar dan aksesibilitas.
    useEffect(() => {
        document.documentElement.lang = bahasa;
    }, [bahasa]);

    const setBahasa = useCallback((b: Bahasa) => {
        try {
            localStorage.setItem(KUNCI, b);
        } catch {
            // Tanpa penyimpanan, pilihan tetap berlaku selama halaman terbuka.
        }
        setState(b);
    }, []);

    // useMemo: objek konteks baru hanya saat bahasa berganti, supaya komponen tidak render ulang tanpa perlu.
    const nilai = useMemo<Konteks>(() => ({ bahasa, setBahasa, t: (teks, en) => pilihTeks(bahasa, teks, en) }), [bahasa, setBahasa]);
    return <KonteksBahasa.Provider value={nilai}>{children}</KonteksBahasa.Provider>;
}

/** Hook bahasa: `const { t, bahasa, setBahasa } = useBahasa()`. */
export function useBahasa(): Konteks {
    return useContext(KonteksBahasa);
}

/** Tombol ganti bahasa "ID / EN". */
export function PilihBahasa({ className, gelap }: { className?: string; gelap?: boolean }) {
    const { bahasa, setBahasa, t } = useBahasa();
    return (
        <div className={['nr-lang', gelap && 'nr-lang--dark', className].filter(Boolean).join(' ')} role="group" aria-label={t('Bahasa', 'Language')}>
            {(['id', 'en'] as const).map((b) => (
                <button key={b} type="button" className="nr-lang__opt" aria-pressed={bahasa === b} lang={b} onClick={() => setBahasa(b)} title={b === 'id' ? 'Bahasa Indonesia' : 'English'}>
                    {b.toUpperCase()}
                </button>
            ))}
        </div>
    );
}

// ===== [BAGIAN] Terjemahan teks dari server (teksServer) =====

// Padanan persis untuk label tipe kawasan dari API.
const TIPE_KAWASAN: Record<string, string> = {
    Permukiman: 'Residential',
    'Permukiman dekat stasiun': 'Residential near station',
    'Kawasan hijau': 'Green area',
    'Pusat aktivitas': 'Activity hub',
};

const KELAS: Record<string, string> = { rendah: 'low', sedang: 'medium', tinggi: 'high' };

/** Angka desimal gaya Indonesia (1,2 km) ke gaya Inggris (1.2 km). */
const desimal = (s: string) => s.replace(/(\d),(\d)/g, '$1.$2');

/**
 * Terjemahan teks yang dikirim API (kontrak API tetap berbahasa Indonesia).
 * Pola teks di sini harus mengikuti app/Http/Controllers/Api dan app/Services/PersonaScoring.php.
 */
export function teksServer(s: string, bahasa: Bahasa = aktif): string {
    // Bahasa Indonesia: teks server sudah benar, kembalikan apa adanya.
    if (bahasa === 'id' || !s) return s;
    if (TIPE_KAWASAN[s]) return TIPE_KAWASAN[s];
    // Daftar [pola regex, pembuat teks Inggris]. Dicoba berurutan; pola pertama yang cocok dipakai.
    // Grup tangkapan (nama, jarak, kelas) diteruskan ke fungsi pengganti; desimal() mengubah koma jadi titik.
    const aturan: [RegExp, (...m: string[]) => string][] = [
        [/^Stasiun (.*), ([\d.,]+ k?m)$/, (_, n, j) => `${n ? n + ' Station' : 'Station'}, ${desimal(j)}`],
        [/^Kafe atau restoran terdekat ([\d.,]+ k?m)$/, (_, j) => `Nearest café or restaurant ${desimal(j)}`],
        [/^Gerbang Tol (.+), ([\d.,]+ k?m)$/, (_, n, j) => `${n} toll gate, ${desimal(j)}`],
        [/^Gerbang tol terdekat ([\d.,]+ k?m)$/, (_, j) => `Nearest toll gate ${desimal(j)}`],
        [/^Area bahaya banjir kelas (\w+) \(InaRISK\)$/, (_, k) => `Flood hazard area, ${KELAS[k] ?? k} class (InaRISK)`],
        [/^Di luar area bahaya banjir InaRISK$/, () => 'Outside InaRISK flood hazard area'],
        [/^Di luar area data contoh$/, () => 'Outside the sample data area'],
        [/^Di luar cakupan NalarRuang \(Jabodetabek\)$/, () => 'Outside NalarRuang coverage (Greater Jakarta)'],
        [/^Lokasi ini di luar Jabodetabek, jadi belum bisa dinilai\.$/, () => 'This location is outside Greater Jakarta, so it cannot be rated yet.'],
        [/^Tergenang saat banjir 1 Januari 2020 \(BNPB\)$/, () => 'Flooded on 1 January 2020 (BNPB)'],
        [/^(Cukup rawan|Rawan|Sangat rawan) tergenang \(indeks bahaya InaRISK (.+)\)$/, (_, t, i) => `${({ 'Cukup rawan': 'Somewhat flood-prone', Rawan: 'Flood-prone', 'Sangat rawan': 'Highly flood-prone' } as Record<string, string>)[t]} (InaRISK hazard index ${desimal(i)})`],
        [/^Indeks bahaya banjir InaRISK di bawah 0,50$/, () => 'InaRISK flood hazard index below 0.50'],
        [/^Titik ini berada di (.+), bukan kawasan hunian\.$/, (_, t) => `This point is in a non-residential area: ${t}.`],
        [/^Zona (.+) \(RDTR DKI 2022\)$/, (_, z) => `Zone ${z.replace(/KLB ([\d,]+)/, (_m: string, v: string) => `FAR ${desimal(v)}`).replace('KDB', 'BCR')} (Jakarta RDTR 2022)`],
        [/^Kawasan permukiman\.$/, () => 'Residential area.'],
        [/^NalarRuang hanya mencakup Jabodetabek\.$/, () => 'NalarRuang only covers Greater Jakarta (Jabodetabek).'],
        [/^Kami belum memahami pencarianmu\./, () => 'We could not understand your search. Try a need such as "near a station" or an area name.'],
        [/^Titik terpilih$/, () => 'Selected point'],
        [/^(\d+) (unit|kamar) per lantai lebih dari 20 m dari tangga\. Geser tangga atau atur otomatis lagi\.$/, (_, n, s) => `${n} ${s === 'kamar' ? 'rooms' : 'units'} per floor are more than 20 m from stairs. Move a stair or place them automatically again.`],
        [/^(\d+) posisi lift\/tangga di luar gedung dilewati\.$/, (_, n) => `${n} lift/stair position${n === '1' ? '' : 's'} outside the building ${n === '1' ? 'was' : 'were'} skipped.`],
        [/^Area yang kamu gambar$/, () => 'Your drawn area'],
        [/^(.+) dan (\d+) kelurahan lain$/, (_, l, n) => `${l} and ${n} other ${n === '1' ? 'village' : 'villages'}`],
        [/^Area terlalu kecil \(minimal 500 m²\)\.$/, () => 'The area is too small (at least 500 m²).'],
        [/^Area terlalu luas \(maksimal 25 km²\)\. Perkecil areanya\.$/, () => 'The area is too large (at most 25 km²). Make it smaller.'],
        [/^Sebagian besar area berada di luar Jabodetabek\./, () => 'Most of the area is outside Greater Jakarta. Draw it inside the map boundary.'],
        [/^Bentuk area tidak valid\./, () => 'The area shape is not valid. Try redrawing it without crossing lines.'],
        [/^Area butuh minimal 3 titik sudut\.$/, () => 'An area needs at least 3 corner points.'],
        [/^Zonasi resmi baru tersedia untuk DKI Jakarta\. KDB\/KLB di sini angka asumsi, bukan aturan resmi\.$/, () => 'Official zoning is only available for Jakarta so far. The BCR/FAR here are assumptions, not official rules.'],
        [/^Estimasi indikatif dari aturan sederhana, bukan rancangan tapak atau izin bangunan\.$/, () => 'Indicative estimate from simple rules, not a site plan or building permit.'],
        [/^Parkir (mobil|motor) kurang (\d+) slot; sisanya perlu basement atau zona parkir lebih luas\.$/, (_, j, n) => `${n} ${j === 'mobil' ? 'car' : 'motorcycle'} parking slots short; the rest needs a basement or a larger parking zone.`],
        [/^Belum ada kawasan yang cocok\.?$/, () => 'No matching area yet'],
        [/^Wilayah tidak ditemukan\.$/, () => 'Area not found.'],
        [/^Permukiman di area data contoh\.$/, () => 'Residential area in the sample data.'],
    ];
    // Rincian rute umum: "Jalan 9 mnt · KRL Bogor 65 mnt · Pindah 600 m · TransJakarta 9 14 mnt · Jalan 7 mnt".
    if (/^(Jalan|Ojol) \d+ mnt · /.test(s)) {
        return s
            .split(' · ')
            .map((b) => b.replace(/^Jalan (\d+) mnt$/, 'Walk $1 min').replace(/^Ojol (\d+) mnt$/, 'Ride-hailing $1 min').replace(/^Pindah (\d+) m$/, 'Transfer, walk $1 m').replace(/ (\d+) mnt$/, ' $1 min'))
            .join(' · ');
    }
    // Kalimat utuh: aturan pertama yang cocok menang.
    for (const [pola, ganti] of aturan) {
        const m = s.match(pola);
        if (m) return ganti(...m);
    }
    // Alasan Top 3: "Stasiun 1,2 km, 5 kafe/restoran, minim area banjir."
    if (/kafe\/restoran|minim area banjir|^Stasiun (< )?[\d,]+ km|^PM2\.5|^Taman |^Gerbang tol |^Jauh dari tol/i.test(s)) {
        const bagian = s.replace(/\.$/, '').split(', ').map((b) =>
            b
                .replace(/^stasiun ((< )?[\d,]+ km)$/i, (_, j) => `station ${desimal(j)}`)
                .replace(/^taman ((< )?[\d,]+ km)$/i, (_, j) => `park ${desimal(j)}`)
                .replace(/^gerbang tol ((< )?[\d,]+ km)$/i, (_, j) => `toll gate ${desimal(j)}`)
                .replace(/^jauh dari tol \(([\d,]+ km)\)$/i, (_, j) => `far from toll roads (${desimal(j)})`)
                .replace(/^(\d+) kafe\/restoran$/, (_, n) => `${n} cafés/restaurants`)
                .replace(/^minim area banjir$/, 'minimal flood area'),
        );
        const teks = bagian.join(', ');
        return teks.charAt(0).toUpperCase() + teks.slice(1) + '.';
    }
    // Tidak ada pola yang cocok: tampilkan teks Indonesia apa adanya (lebih baik daripada kosong).
    return s;
}
