/**
 * ENTRI FRONTEND NalarRuang (Inertia v3 + React 19).
 *
 * Peran: titik masuk Vite (dimuat oleh resources/views/app.blade.php). Laravel (routes/web.php) memakai
 * Route::inertia('/', 'Landing') [FR-22] dan Route::inertia('/peta', 'Peta') [FR-01]; Inertia mengirim nama
 * halaman itu, lalu fungsi `resolve` di bawah memuat berkas resources/js/Pages/<Nama>.tsx yang cocok.
 *
 * [ALUR] Browser buka /peta -> Laravel merender app.blade.php + props Inertia -> berkas ini -> Pages/Peta.tsx.
 * Seluruh aplikasi dibungkus BahasaProvider (lib/bahasa.tsx) supaya teks dwibahasa ID/EN tersedia di semua halaman.
 * Tidak ada auth/akun: tidak ada provider sesi pengguna di sini.
 */
import '../css/app.css';

import { createInertiaApp, type ResolvedComponent } from '@inertiajs/react';
import { createRoot } from 'react-dom/client';
import { BahasaProvider } from './lib/bahasa';

// Peta nama berkas -> pemuat dinamis. Tiap halaman jadi potongan (chunk) JS sendiri, diunduh saat halamannya dibuka.
const halaman = import.meta.glob<{ default: ResolvedComponent }>('./Pages/**/*.tsx');

createInertiaApp({
    // Judul tab browser: "<judul halaman> · NalarRuang" (judul diisi lewat <Head title> di tiap halaman).
    title: (judul) => (judul ? `${judul} · NalarRuang` : 'NalarRuang'),
    // Nama komponen dari server (mis. 'Peta') -> ./Pages/Peta.tsx. Galat bila halaman tidak ada.
    resolve: async (nama) => {
        const muat = halaman[`./Pages/${nama}.tsx`];
        if (!muat) throw new Error(`Halaman tidak ditemukan: ${nama}`);
        return (await muat()).default;
    },
    // Pasang React ke elemen akar; BahasaProvider membungkus seluruh halaman (SRS B02: Indonesia bawaan, Inggris opsional).
    setup({ el, App, props }) {
        if (!el) return;
        createRoot(el).render(
            <BahasaProvider>
                <App {...props} />
            </BahasaProvider>,
        );
    },
    // Bilah progres Inertia saat pindah halaman, warna navy merek.
    progress: {
        color: '#0f1b3d',
    },
});
