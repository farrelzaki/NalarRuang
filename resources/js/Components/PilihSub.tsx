/**
 * Dropdown subpreferensi satu persona (fase 6, evaluasi tim 29 Nov 2026): daftar centang, dikelompokkan bila
 * persona punya banyak item (Family, Wellness). Minimal satu item tetap tercentang. Pilihan hanya di sesi (BR-6).
 *
 * [FR-09] [SUBPREF] Peran dalam sistem: komponen "rincian persona", mis. Commuter hanya menghitung KRL,
 * atau Family hanya SD dan masjid. Pilihan ini memengaruhi skor bintang/centang di server lewat parameter `sub[]`.
 *
 * Dipakai oleh:
 *   - MenuPersona.tsx -> DialogPersona (dialog awal sesi, bagian "Atur rincian (opsional)").
 *   - PanelKananPeta.tsx -> PanelProfilPersona (panel kanan "Persona", varian `ringkas`).
 *
 * [ALUR] centang item -> onUbah(kunci[]) -> state `sub` di halaman (Pages/Peta.tsx) -> disimpan ke sessionStorage
 * (lib/nalar.ts) -> lib/api.ts mengirimnya sebagai `sub[]` pada /api/inspect dan /api/search
 * -> PersonaScoring (server) menghitung ulang skor hanya dari kebutuhan terpilih.
 * [BR-6] Komponen ini tidak menyimpan apa pun sendiri; ia hanya memanggil onUbah. Penyimpanan sesi ada di lib/nalar.ts.
 *
 * Daftar item & bawaan: SUB_PERSONA dan SUB_BAWAAN di lib/nalar.ts (cermin PersonaScoring::SUB_BAWAAN).
 */
import { useState } from 'react';
import type { Persona } from '@/types';
import { useBahasa, type Dwi } from '@/lib/bahasa';
import { PERSONA, SUB_BAWAAN, SUB_PERSONA } from '@/lib/nalar';
import { Ikon } from './Dasar';

/**
 * Props PilihSub.
 * - persona : persona yang diatur rinciannya.
 * - pilihan : kunci subpreferensi terpilih dari state sesi; undefined/kosong = pakai bawaan (SUB_BAWAAN).
 * - onUbah  : dipanggil dengan daftar kunci baru (urut sesuai SUB_PERSONA).
 * - ringkas : true di panel kanan; nama persona tidak ditulis ulang di tombol.
 */
type Props = { persona: Persona; pilihan: string[] | undefined; onUbah: (kunci: string[]) => void; ringkas?: boolean };

/**
 * [SUBPREF] Tombol lipat + daftar centang subpreferensi satu persona.
 * State lokal hanya `buka` (dropdown terbuka/tertutup); pilihan sebenarnya dikendalikan induk lewat props.
 */
export function PilihSub({ persona, pilihan, onUbah, ringkas }: Props) {
    const { t } = useBahasa();
    const [buka, setBuka] = useState(false);
    const item = SUB_PERSONA[persona];
    // Belum pernah diatur (atau kosong) -> anggap bawaan, jadi tampilan sama dengan perilaku server tanpa `sub[]`.
    const aktif = pilihan?.length ? pilihan : SUB_BAWAAN[persona];

    // Kelompokkan item BERURUTAN yang punya judul grup sama (mis. "Pendidikan", "Ibadah" di Family).
    // Item tanpa grup masuk kelompok berjudul null. Urutan asli SUB_PERSONA dipertahankan.
    const kelompok: { judul: Dwi | null; isi: typeof item }[] = [];
    for (const s of item) {
        const akhir = kelompok[kelompok.length - 1];
        if (akhir && (akhir.judul?.[0] ?? null) === (s.grup?.[0] ?? null)) akhir.isi.push(s);
        else kelompok.push({ judul: s.grup ?? null, isi: [s] });
    }

    // Centang/hapus centang satu item.
    // Aturan "minimal satu tercentang": bila hasilnya kosong, onUbah tidak dipanggil (klik diabaikan).
    // Hasil diurutkan ulang mengikuti SUB_PERSONA agar `sub[]` stabil (lib/nalar.ts membandingkannya dengan bawaan).
    const balik = (k: string) => {
        const baru = aktif.includes(k) ? aktif.filter((x) => x !== k) : [...aktif, k];
        if (baru.length) onUbah(item.map((s) => s.kunci).filter((x) => baru.includes(x)));
    };
    // Teks ringkas di tombol: maksimal 3 label, sisanya "+n" (mis. "SD, SMP, masjid +2").
    const terpilih = item.filter((s) => aktif.includes(s.kunci)).map((s) => t(s.label));
    const teks = terpilih.length > 3 ? `${terpilih.slice(0, 3).join(', ')} +${terpilih.length - 3}` : terpilih.join(', ');

    return (
        <div className={`nr-sub${buka ? ' is-buka' : ''}`}>
            <button type="button" className="nr-sub__toggle" aria-expanded={buka} onClick={() => setBuka((b) => !b)}>
                <Ikon name="sliders-horizontal" size={13} />
                <span className="nr-sub__teks">
                    {!ringkas && <span className="nr-sub__nama">{PERSONA[persona].label}: </span>}
                    {teks}
                </span>
                <Ikon name={buka ? 'arrow-up' : 'arrow-down'} size={12} />
            </button>
            {buka && (
                <div className="nr-sub__daftar" role="group" aria-label={t(`Subpreferensi ${PERSONA[persona].label}`, `${PERSONA[persona].label} sub-preferences`)}>
                    {kelompok.map((g, i) => (
                        <div key={i} className="nr-sub__grup">
                            {g.judul && <span className="nr-sub__judul">{t(g.judul)}</span>}
                            {g.isi.map((s) => {
                                const on = aktif.includes(s.kunci);
                                return (
                                    <button key={s.kunci} type="button" className="nr-sub__item" role="checkbox" aria-checked={on} onClick={() => balik(s.kunci)}>
                                        <span className="nr-cbox">{on && <Ikon name="check" size={10} strokeWidth={3} />}</span>
                                        {t(s.label)}
                                    </button>
                                );
                            })}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
