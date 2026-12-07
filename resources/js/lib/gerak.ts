/**
 * Gerak landing saat digulir (kelas di gerak.css).
 * 1. Reveal umum: elemen di SASARAN naik dan muncul, saudara satu induk berurutan (--urut).
 * 2. Koreografi per seksi: elemen ber-atribut `data-gerak="..."` hanya diberi `is-terlihat`;
 *    gerakannya (garis tergambar, kipas, foto berkembang, dll.) ditulis di CSS per nilai atribut.
 *
 * [FR-22] Animasi landing page. Dipakai oleh: `Pages/Landing.tsx` (`useScrollReveal(halaman)`). Bukan logika bisnis, tidak dites.
 * Tanpa IntersectionObserver (peramban lama) hook ini tidak melakukan apa-apa, jadi semua konten tetap tampil.
 */
import { useLayoutEffect, type RefObject } from 'react';

// Selektor CSS elemen yang mendapat efek "reveal" umum (judul, paragraf, kartu fitur, langkah, dll. di seksi landing).
const SASARAN = [
    '.ed-sec .ed-title',
    '.ed-sec .ed-eyebrow',
    '.ed-sec .ed-bracket',
    '.ed-sec .ed-intro',
    '.ed-lead-tengah',
    '.ed-sec .ed-body',
    '.ed-feature',
    '.ed-step',
    '.ed-vision > div:first-child',
    '.ed-mission__title',
].join(', ');

/**
 * Hook React: pasang animasi muncul-saat-digulir di dalam elemen `akar`.
 * @param akar ref ke wadah halaman (semua sasaran dicari di dalamnya)
 * @param ulang daftar dependensi; bila berubah, pengamat dipasang ulang (mis. konten berganti)
 * Efek samping: menambah kelas `ed-reveal`, `ed-gerak-siap`, `is-terlihat`, `is-luar` dan variabel CSS `--urut`. Saat unmount
 * hanya kedua IntersectionObserver yang diputus; kelas yang sudah terpasang tidak dicabut.
 */
export function useScrollReveal(akar: RefObject<HTMLElement | null>, ulang: unknown[] = []) {
    // useLayoutEffect: kelas terpasang sebelum digambar, jadi tidak ada kedip muncul lalu hilang.
    useLayoutEffect(() => {
        const wadah = akar.current;
        if (!wadah || typeof IntersectionObserver === 'undefined') return;
        // Hero dan elemen berkoreografi sendiri tidak ikut reveal umum; yang sudah berkelas ed-reveal tidak dipasang dua kali.
        const el = Array.from(wadah.querySelectorAll<HTMLElement>(SASARAN)).filter((e) => !e.closest('.ed-hero') && !e.closest('[data-gerak]') && !e.classList.contains('ed-reveal'));
        // Nomor urut per induk (maks. 6) dipakai CSS sebagai jeda bertingkat, jadi saudara muncul bergantian.
        const urut = new Map<Element, number>();
        for (const e of el) {
            const induk = e.parentElement!;
            const i = urut.get(induk) ?? 0;
            urut.set(induk, i + 1);
            e.style.setProperty('--urut', String(Math.min(i, 6)));
            e.classList.add('ed-reveal');
        }
        const koreo = Array.from(wadah.querySelectorAll<HTMLElement>('[data-gerak]'));
        // Penanda bahwa JS aktif: tanpa ini (mis. JS mati) koreografi tidak menyembunyikan apa pun.
        wadah.classList.add('ed-gerak-siap');
        const pengamat = new IntersectionObserver(
            // Sekali terlihat, elemen berhenti diamati: animasi muncul hanya diputar satu kali.
            (daftar) => {
                for (const d of daftar) {
                    if (d.isIntersecting) {
                        d.target.classList.add('is-terlihat');
                        pengamat.unobserve(d.target);
                    }
                }
            },
            // Dipicu saat 12% elemen terlihat; area pengamatan dipotong 8% dari bawah layar supaya tidak terlalu dini.
            { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
        );
        [...el, ...koreo].forEach((e) => pengamat.observe(e));

        // Hemat baterai: animasi tak berujung dihentikan selama seksinya tidak terlihat.
        const berulang = Array.from(wadah.querySelectorAll<HTMLElement>('.ed-hero, .ed-marquee, .ed-tiles, .ed-logos--jalan, .ed-try__card'));
        const penjaga = new IntersectionObserver((daftar) => {
            for (const d of daftar) d.target.classList.toggle('is-luar', !d.isIntersecting);
        });
        berulang.forEach((e) => penjaga.observe(e));
        return () => {
            pengamat.disconnect();
            penjaga.disconnect();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, ulang);
}
