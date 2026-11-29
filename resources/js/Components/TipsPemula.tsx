/**
 * Mode Newbie/Pro (spesifikasi 22 Nov 2026, dikerjakan 29 Nov 2026). Pilihan mode hanya di sesi klien
 * (sessionStorage, seperti persona, BR-6). Newbie: tur dengan penjelasan tambahan, tips sekali per fitur,
 * opsi lanjutan dilipat. Pro: tanpa tur dan tips, semua opsi terbuka.
 */
import { useBahasa, type Dwi } from '@/lib/bahasa';
import { Ikon } from './Dasar';

export type ModePengguna = 'newbie' | 'pro';

const KUNCI_MODE = 'nalarruang.mode';
const KUNCI_TIPS = 'nalarruang.tips';

export function bacaModeSesi(): ModePengguna | null {
    try {
        const v = sessionStorage.getItem(KUNCI_MODE);
        return v === 'newbie' || v === 'pro' ? v : null;
    } catch {
        return null;
    }
}

export function simpanModeSesi(m: ModePengguna): void {
    try {
        sessionStorage.setItem(KUNCI_MODE, m);
    } catch {
        /* tanpa sessionStorage: mode hanya di memori */
    }
}

/** Kunci tips yang sudah ditampilkan di sesi ini. */
export function tipsTerlihat(): string[] {
    try {
        const v = JSON.parse(sessionStorage.getItem(KUNCI_TIPS) ?? '[]');
        return Array.isArray(v) ? v : [];
    } catch {
        return [];
    }
}

export function tandaiTips(kunci: string): void {
    try {
        sessionStorage.setItem(KUNCI_TIPS, JSON.stringify([...new Set([...tipsTerlihat(), kunci])]));
    } catch {
        /* abaikan */
    }
}

/** Tips singkat per fitur untuk pengguna baru: apa yang sedang dilihat dan langkah berikutnya. */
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
