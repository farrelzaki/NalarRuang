/**
 * Mode Newbie/Pro (spesifikasi 22 Nov 2026, dikerjakan 29 Nov 2026). Pilihan mode hanya di sesi klien
 * (sessionStorage, seperti persona, BR-6). Newbie: tur dengan penjelasan tambahan, tips sekali per fitur,
 * opsi lanjutan dilipat. Pro: tanpa tur dan tips, semua opsi terbuka.
 *
 * [MODE-PEMULA] Isi berkas:
 *   - ModePengguna, bacaModeSesi(), simpanModeSesi()  : baca/tulis mode di sessionStorage ('nalarruang.mode').
 *   - tipsTerlihat(), tandaiTips()                    : daftar tips yang sudah muncul di sesi ('nalarruang.tips').
 *   - TIPS                                            : teks tips dwibahasa per fitur (kunci = nama panel).
 *   - KartuTips                                       : kartu kecil yang menampilkan satu tips.
 *
 * Dipakai oleh Pages/Peta.tsx: mode dibaca saat halaman dimuat, dipilih di DialogPersona/DrawerMenu (MenuPersona.tsx),
 * dan efek di Peta.tsx memunculkan tips sekali per fitur saat panel pertama kali dibuka (hilang sendiri setelah 12 detik).
 * Mode juga dipakai SimulatorRute (prop `sederhana`) untuk melipat opsi lanjutan.
 *
 * [BR-6] Mode dan tips tidak pernah dikirim ke server; hanya sessionStorage (hilang saat tab ditutup).
 */
import { useBahasa, type Dwi } from '@/lib/bahasa';
import { Ikon } from './Dasar';

/** [MODE-PEMULA] Dua mode tampilan: 'newbie' (tur + tips + opsi dilipat) atau 'pro' (tanpa bantuan). */
export type ModePengguna = 'newbie' | 'pro';

// [BR-6] Kunci sessionStorage: hanya hidup selama tab browser terbuka, tidak pernah ke cookie/server.
const KUNCI_MODE = 'nalarruang.mode';
const KUNCI_TIPS = 'nalarruang.tips';

/**
 * Baca mode dari sessionStorage. Mengembalikan null bila belum dipilih atau nilainya tidak sah.
 * Dipanggil sekali sebagai nilai awal state `modePengguna` di Pages/Peta.tsx. Null tidak memicu dialog sendiri:
 * DialogPersona memakai bawaan 'newbie', sedangkan DrawerMenu menampilkan 'pro' aktif.
 * try/catch: sessionStorage bisa melempar galat (mode privat/diblokir), maka dianggap belum ada.
 */
export function bacaModeSesi(): ModePengguna | null {
    try {
        const v = sessionStorage.getItem(KUNCI_MODE);
        return v === 'newbie' || v === 'pro' ? v : null;
    } catch {
        return null;
    }
}

/** [BR-6] Simpan mode ke sessionStorage; gagal diam-diam (mode tetap ada di state React). */
export function simpanModeSesi(m: ModePengguna): void {
    try {
        sessionStorage.setItem(KUNCI_MODE, m);
    } catch {
        /* tanpa sessionStorage: mode hanya di memori */
    }
}

/**
 * Kunci tips yang sudah ditampilkan di sesi ini.
 * Disimpan sebagai array JSON; isi rusak/bukan array dianggap kosong. Kunci khusus 'tur' menandai tur Newbie sudah jalan.
 */
export function tipsTerlihat(): string[] {
    try {
        const v = JSON.parse(sessionStorage.getItem(KUNCI_TIPS) ?? '[]');
        return Array.isArray(v) ? v : [];
    } catch {
        return [];
    }
}

/** Tandai satu tips sudah tampil (agar tidak muncul lagi di sesi ini). Set dipakai supaya kunci tidak dobel. */
export function tandaiTips(kunci: string): void {
    try {
        sessionStorage.setItem(KUNCI_TIPS, JSON.stringify([...new Set([...tipsTerlihat(), kunci])]));
    } catch {
        /* abaikan */
    }
}

/**
 * Tips singkat per fitur untuk pengguna baru: apa yang sedang dilihat dan langkah berikutnya.
 * Kunci = nama panel di Pages/Peta.tsx (panel kiri: top3, detail, lokasi, rute, lahan, listing;
 * panel kanan: layer, persona). Tiap nilai berupa pasangan Dwi [Indonesia, Inggris].
 */
export const TIPS: Record<string, { judul: Dwi; isi: Dwi }> = {
    top3: {
        judul: ['Ini 3 kawasan paling cocok', 'These are the 3 best-matching areas'],
        isi: ['Persen kecocokan dihitung dari persona yang kamu pilih. Klik salah satu kartu untuk melihat detail dan batas kawasannya di peta.', 'The match percentage comes from your chosen personas. Click a card to see its details and boundary on the map.'],
    },
    detail: {
        judul: ['Cara membaca skor', 'How to read the scores'],
        isi: ['Bintang 0–3 menunjukkan seberapa dekat fasilitas yang penting untuk tiap persona. Persona milikmu ditandai "Profil Anda". Kesimpulan di bawah menjelaskan alasannya.', 'The 0–3 stars show how close the facilities that matter to each persona are. Your personas are marked "Your Profile". The summary below explains why.'],
    },
    lokasi: {
        judul: ['Hasil pencarian tempat', 'Place search results'],
        isi: ['Klik salah satu hasil untuk terbang ke sana dan langsung melihat skornya.', 'Click a result to fly there and see its scores right away.'],
    },
    rute: {
        judul: ['Membandingkan perjalanan', 'Comparing trips'],
        isi: ['Klik peta untuk menaruh titik A (asal), lalu titik B (tujuan). Kotak di atas membandingkan mobil, motor, dan transportasi umum.', 'Click the map to place point A (start), then point B (destination). The boxes compare car, motorcycle, and public transport.'],
    },
    lahan: {
        judul: ['Menghitung kapasitas lahan', 'Estimating site capacity'],
        isi: ['Klik titik-titik sudut lahan di peta, lalu klik titik pertama untuk menutupnya. NalarRuang menghitung berapa rumah, kamar, atau unit yang muat sesuai aturan zona.', 'Click the corners of the site on the map, then click the first corner to close it. NalarRuang estimates how many houses, rooms, or units fit under the zoning rules.'],
    },
    listing: {
        judul: ['Rumah dijual dan disewa', 'Homes for sale and rent'],
        isi: ['Listing dipasang langsung oleh penjual. Hubungi mereka lewat WhatsApp; NalarRuang tidak memproses transaksi.', 'Listings are posted directly by sellers. Contact them on WhatsApp; NalarRuang does not handle transactions.'],
    },
    layer: {
        judul: ['Menyalakan layer', 'Turning on layers'],
        isi: ['Tiap layer menambah informasi di peta, misalnya risiko banjir atau jalur KRL. Nyalakan secukupnya agar peta tetap mudah dibaca.', 'Each layer adds information to the map, such as flood risk or KRL lines. Turn on only what you need so the map stays readable.'],
    },
    persona: {
        judul: ['Mengatur persona', 'Setting up personas'],
        isi: ['Centang persona yang sesuai keseharianmu. Tombol rincian di bawahnya mengatur apa yang dihitung, misalnya hanya SD dan masjid.', 'Tick the personas that fit your daily life. The details button below each one sets what is counted, for example only primary schools and mosques.'],
    },
};

/**
 * [MODE-PEMULA] Kartu tips mengambang. `kunci` memilih isi dari TIPS (kunci tak dikenal -> tidak tampil).
 * role="status" agar pembaca layar mengumumkan tips tanpa memindah fokus. onTutup dipanggil tombol X.
 */
export function KartuTips({ kunci, onTutup }: { kunci: string; onTutup: () => void }) {
    const { t } = useBahasa();
    const tips = TIPS[kunci];
    if (!tips) return null;
    return (
        <div className="nr-tips nr-float" role="status">
            <span className="nr-tips__ikon">
                <Ikon name="info" size={16} />
            </span>
            <span className="nr-tips__teks">
                <strong>{t(tips.judul)}</strong>
                {t(tips.isi)}
            </span>
            <button type="button" className="nr-iconbtn" aria-label={t('Tutup tips', 'Close tip')} onClick={onTutup}>
                <Ikon name="x" size={14} />
            </button>
        </div>
    );
}
