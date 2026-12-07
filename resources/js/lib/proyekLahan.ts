/**
 * Proyek Uji Lahan (FR-23) di klien: satu "snapshot" berisi semua yang membentuk desain, dengan riwayat undo/redo.
 *
 * Hook ini menggantikan enam useState terpisah di halaman Peta dengan satu sumber kebenaran. Setiap setter bentuknya
 * sama dengan setState (nilai atau fungsi pembaruan), jadi pemakai lama tidak berubah, tetapi tiap perubahan masuk riwayat
 * (logika riwayatnya murni di `riwayat.ts` dan dites di `tests/js`).
 *
 * Riwayat dimulai ulang tiap lahan baru: saat lahan berpindah dari "belum ada" ke "ada" (selesai digambar) atau sebaliknya.
 * Lapisan (nama, kunci, urutan, masking) ditambahkan ke snapshot ini pada fase berikutnya; riwayatnya otomatis ikut.
 *
 * [FR-23] Pusat state desain Uji Lahan. Dipakai oleh: `Pages/Peta.tsx` (`useProyekLahan()`); tipe `SnapLahan` dipakai
 * berkasLahan, simpanTab, skemaLahan, laporanLahan. Hook React tidak dites; logika undo/redo-nya dites lewat riwayat.ts.
 * [BR-6] Snapshot hanya berisi desain lahan (bentuk, tipe, asumsi, zona, akses, ...), tidak memuat persona.
 * [ALUR] aksi pengguna di panel/peta -> setter hook ini (`setZona`, `ubah`, ...) -> `catat` ke riwayat -> `snap` baru
 *        -> Peta.tsx menyusun badan [API] POST /api/lahan -> hasil tampil di peta/panel.
 */
import { useCallback, useRef, useState } from 'react';
import type { Polygon } from 'geojson';
import type { AksesLahanMasuk, AsumsiLahan, IntiLahanMasuk, PolaLahan, TipeLahan, ZonaLahan } from '@/types';
import { atur, bisaRedo, bisaUndo, buatRiwayat, catat, redo as ulangi, undo as urungkan, type Riwayat } from './riwayat';

/** Satu snapshot desain Uji Lahan: semua masukan yang dikirim ke POST /api/lahan, disimpan ke berkas, dan diundo/redo. */
export type SnapLahan = {
    /** Batas lahan (EPSG:4326, [lng, lat]); null = belum digambar. */
    geom: Polygon | null;
    /** Tab tipe bangunan: rumah tapak, kos, apartemen, rumah pribadi. */
    tipe: TipeLahan;
    asumsi: AsumsiLahan;
    /** null = pola bawaan tipe. */
    pola: PolaLahan | null;
    /** Zona yang ditarik pengguna; null = zona bawaan pola dari server. */
    zona: ZonaLahan[] | null;
    akses: AksesLahanMasuk[];
    /** Isi lahan kosong di luar zona sendiri secara otomatis (kos/apartemen): parkir bila kurang, sisanya taman. Bawaan aktif. */
    isiSisa: boolean;
    /** Target jumlah (kamar/unit/rumah) yang dikunci; null = jumlah dihitung biasa dari ukuran. */
    targetJumlah: number | null;
    /** Dengan target aktif: ukuran (kamar/unit/kavling) tidak boleh berubah, hanya lantai yang menyesuaikan. */
    kunciUkuran: boolean;
    /** Area banjir InaRISK bertingkat >= nilai ini (1–3) menjadi area larangan bangun otomatis; null = mati. */
    laranganBanjir: number | null;
    /** Posisi lift/tangga yang digeser sendiri (kos/apartemen); null = otomatis dari server. */
    inti: IntiLahanMasuk[] | null;
};

/** Keadaan awal: belum ada lahan, tab rumah tapak, semua pengaturan bawaan (isiSisa aktif). */
export const SNAP_AWAL: SnapLahan = { geom: null, tipe: 'rumah', asumsi: {}, pola: null, zona: null, akses: [], isiSisa: true, targetJumlah: null, kunciUkuran: false, laranganBanjir: null, inti: null };

type Bidang = keyof SnapLahan;
type Pembaruan<T> = T | ((lama: T) => T);
/** Pembaruan beberapa bidang sekaligus: objek sebagian, atau fungsi dari snapshot lama. */
type PembaruanSebagian = Partial<SnapLahan> | ((lama: SnapLahan) => Partial<SnapLahan>);

// Terima pembaruan bergaya setState: nilai langsung atau fungsi (lama) => baru.
const nilaiDari = <T,>(p: Pembaruan<T>, lama: T): T => (typeof p === 'function' ? (p as (l: T) => T)(lama) : p);

/**
 * Hook state proyek Uji Lahan dengan undo/redo.
 * Nilai balik: `snap` + tiap bidangnya, setter per bidang (`setGeom`, `setTipe`, ... `setInti`), `ubah` (banyak bidang
 * sekaligus), `mulaiBaru`, `undo`, `redo`, dan penanda `bisaUndo`/`bisaRedo` untuk tombol.
 */
export function useProyekLahan() {
    const [riwayat, setRiwayat] = useState<Riwayat<SnapLahan>>(() => buatRiwayat(SNAP_AWAL));
    // Cermin sinkron: beberapa setter bisa dipanggil berturut-turut dalam satu event dan harus saling melihat hasilnya.
    const ref = useRef(riwayat);

    const simpan = useCallback((baru: Riwayat<SnapLahan>) => {
        ref.current = baru;
        setRiwayat(baru);
    }, []);

    /** Ubah beberapa bidang sekaligus sebagai satu langkah undo (kunci = jenis perubahan untuk penggabungan). */
    const ubah = useCallback(
        (p: PembaruanSebagian, kunci: string) => {
            const lama = ref.current.kini;
            const baru: SnapLahan = { ...lama, ...(typeof p === 'function' ? p(lama) : p) };
            if ((lama.geom === null) !== (baru.geom === null)) {
                // Lahan muncul atau hilang: mulai riwayat baru, tanpa langkah undo menuju keadaan "tanpa lahan".
                simpan(atur(baru));
                return;
            }
            // Perubahan sejenis (kunci sama) dalam JEDA_GABUNG (800 ms, riwayat.ts) digabung jadi satu langkah undo (mis. menyeret titik).
            simpan(catat(ref.current, baru, kunci, Date.now()));
        },
        [simpan],
    );

    // Pabrik setter satu bidang: hasilnya berbentuk seperti setState dan memakai nama bidang sebagai kunci penggabungan.
    const bidang = useCallback(
        <K extends Bidang>(k: K) =>
            (p: Pembaruan<SnapLahan[K]>) =>
                ubah((lama) => ({ [k]: nilaiDari<SnapLahan[K]>(p, lama[k]) }) as Partial<SnapLahan>, k),
        [ubah],
    );

    // Setter dibuat sekali supaya identitasnya stabil.
    const setters = useRef({
        setGeom: bidang('geom'),
        setTipe: bidang('tipe'),
        setAsumsi: bidang('asumsi'),
        setPola: bidang('pola'),
        setZona: bidang('zona'),
        setAkses: bidang('akses'),
        setIsiSisa: bidang('isiSisa'),
        setInti: bidang('inti'),
    }).current;

    /** Mulai proyek baru dari `awal` (riwayat dibuang). */
    const mulaiBaru = useCallback((awal: SnapLahan = SNAP_AWAL) => simpan(atur(awal)), [simpan]);

    /** Kembali satu langkah; mengembalikan snapshot hasilnya, atau null bila tidak ada yang bisa di-undo. */
    const undo = useCallback((): SnapLahan | null => {
        if (!bisaUndo(ref.current)) return null;
        simpan(urungkan(ref.current));
        return ref.current.kini;
    }, [simpan]);

    /** Maju satu langkah; mengembalikan snapshot hasilnya, atau null bila tidak ada yang bisa di-redo. */
    const redo = useCallback((): SnapLahan | null => {
        if (!bisaRedo(ref.current)) return null;
        simpan(ulangi(ref.current));
        return ref.current.kini;
    }, [simpan]);

    const s = riwayat.kini;
    return {
        snap: s,
        geom: s.geom,
        tipe: s.tipe,
        asumsi: s.asumsi,
        pola: s.pola,
        zona: s.zona,
        akses: s.akses,
        isiSisa: s.isiSisa,
        targetJumlah: s.targetJumlah,
        kunciUkuran: s.kunciUkuran,
        laranganBanjir: s.laranganBanjir,
        inti: s.inti,
        ...setters,
        ubah,
        mulaiBaru,
        undo,
        redo,
        bisaUndo: bisaUndo(riwayat),
        bisaRedo: bisaRedo(riwayat),
    };
}
