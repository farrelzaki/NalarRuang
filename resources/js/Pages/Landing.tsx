/** Landing page (FR-22, UI06). Urutan seksi design-system.md bagian 10. */
import { Head } from '@inertiajs/react';
import { useEffect, useRef, useState } from 'react';
import {
    AccordionFAQ,
    BandCTA,
    CobaSekarang,
    HeroLanding,
    JudulSeksi,
    KartuFitur,
    KartuFotoPersona,
    KartuLangkah,
    KolomFitur,
    KolomLayer,
    FiturLain,
    MisiKami,
    StripSumberData,
    VisiKami,
} from '@/Components/Landing/Seksi';
import { Ikon } from '@/Components/Dasar';
import { useBahasa } from '@/lib/bahasa';
import { useScrollReveal } from '@/lib/gerak';
import { PERSONA, PERSONA_IDS } from '@/lib/nalar';
import type { Persona } from '@/types';

/** Foto kartu persona. Family, Wellness, dan Investor memakai foto layer yang paling dekat maknanya. */
const FOTO_PERSONA: Record<Persona, { src: string; posisi?: string }> = {
    commuter: { src: '/images/landing-page-card-commuter.jpg' },
    driver: { src: '/images/landing-page-card-driver.jpeg' },
    social_vibe: { src: '/images/landing-page-card-sosial.jpeg' },
    zen: { src: '/images/landing-page-card-zen.jpeg', posisi: 'center 85%' },
    family: { src: '/images/foto-ekosistem-mikro.jpeg', posisi: 'center 80%' },
    wellness: { src: '/images/foto-inklusivitas.jpeg', posisi: 'center 90%' },
    investor: { src: '/images/foto-mesin-waktu.jpeg' },
};

const MENU: [string, string, string][] = [
    ['Visi & Misi', 'Vision & Mission', '#visi'],
    ['Persona', 'Personas', '#persona'],
    ['Fitur', 'Features', '#fitur'],
    ['Layer', 'Layers', '#layer'],
    ['Cara Kerja', 'How It Works', '#cara-kerja'],
    ['FAQ', 'FAQ', '#faq'],
];

export default function Landing() {
    const { t } = useBahasa();
    const [menu, setMenu] = useState(false);
    const halaman = useRef<HTMLDivElement>(null);
    useScrollReveal(halaman);

    useEffect(() => {
        document.documentElement.dataset.theme = 'editorial';
        return () => {
            delete document.documentElement.dataset.theme;
        };
    }, []);

    return (
        <>
            <Head title={t('Hunian yang cocok, kota yang terbaca', 'A home that fits, a city you can read')} />
            <div className="ed-page" ref={halaman}>
                <HeroLanding onMenu={() => setMenu(true)} />

                <section className="ed-sec" id="visi">
                    <JudulSeksi intro={t('Mengurai Visi,', 'Unpacking the Vision,')} judul={t('Menata Kota Bersama.', 'Shaping the City Together.')} />
                    <div style={{ marginTop: 64 }}>
                        <KolomFitur
                            kolom={[
                                {
                                    judul: t('Spasial', 'Spatial'),
                                    teks: t(
                                        'Menganalisis data ruang kota secara komprehensif. Menghindari asumsi buta, tapi membantu pencarian berbasis bukti. Fokus pada fakta jarak dan aksesibilitas.',
                                        'Analyse urban spatial data comprehensively. No blind assumptions, only evidence-based search. Focused on the facts of distance and accessibility.',
                                    ),
                                },
                                {
                                    judul: 'Persona',
                                    teks: t(
                                        'Menyesuaikan dengan gaya hidupmu. Kenyamanan tanpa kemudahan akses adalah mustahil. Kami merangkul kebutuhan unik perjalanan setiap orang.',
                                        'Tailored to your lifestyle. Comfort without easy access is impossible. We embrace everyone’s unique travel needs.',
                                    ),
                                },
                                {
                                    judul: t('Rekomendasi', 'Recommendation'),
                                    teks: t(
                                        'Belajar dari pola kehidupan kota terbaik. Memberikan pilihan kawasan hunian secara terbuka. Mengadaptasi data makro perkotaan ke realita kebutuhan mikromu.',
                                        'Learning from the best urban living patterns. Offering housing areas openly. Adapting macro urban data to the reality of your micro needs.',
                                    ),
                                },
                            ]}
                        />
                    </div>
                </section>

                <div className="ed-wrap">
                    <VisiKami />
                    <MisiKami />
                </div>

                <section className="ed-sec" id="persona">
                    <div style={{ textAlign: 'center' }}>
                        <h2 className="ed-title" style={{ fontSize: 64, lineHeight: '61px' }}>
                            {t('Tujuh Cara', 'Seven Ways')}
                            <br />
                            {t('Memandang Suatu Kota.', 'of Seeing a City.')}
                        </h2>
                        <p className="ed-lead-tengah">
                            {t(
                                'Pilihanmu dapat beririsan, dan tiap persona bisa diatur rinciannya. Temukan persona yang paling menggambarkan keseharianmu untuk mendapatkan hasil pencarian hunian terbaik.',
                                'Your choices can overlap, and each persona can be fine-tuned. Find the personas that best describe your daily life to get the best home search results.',
                            )}
                        </p>
                    </div>
                    {[PERSONA_IDS.slice(0, 4), PERSONA_IDS.slice(4)].map((baris, b) => (
                        <div key={b} className="ed-persona-row" data-gerak="kipas">
                            {baris.map((id, i) => (
                                <KartuFotoPersona key={id} indeks={i} jumlah={baris.length} nama={PERSONA[id].label} desc={t(PERSONA[id].desc)} src={FOTO_PERSONA[id].src} posisi={FOTO_PERSONA[id].posisi} />
                            ))}
                        </div>
                    ))}
                </section>

                <section className="ed-sec" id="fitur">
                    <JudulSeksi varian="kiri" eyebrow={t('Fitur Utama', 'Key Features')} judul={t('Satu peta, banyak cara menjelajah.', 'One map, many ways to explore.')} />
                    <div className="ed-fitur-grid">
                        <KartuFitur judul="Requirement Search" desc={t('Ketik kebutuhanmu, dapatkan tiga kawasan paling cocok lengkap dengan persen kecocokan.', 'Type what you need and get the three best-matching areas with a match percentage.')} gambar="/images/fitur-search.jpg" video="/videos/demo-search.mp4" />
                        <KartuFitur judul="Smart Point Inspector" desc={t('Klik titik mana pun untuk melihat skor 0–3 bintang per persona, kesimpulannya, dan jangkauan jalan kaki atau mobil.', 'Click any point to see a 0–3 star score per persona, a summary, and its walking or driving reach.')} gambar="/images/fitur-inspector.jpg" video="/videos/demo-inspector.mp4" />
                        <KartuFitur judul="Commute Simulator" desc={t('Bandingkan waktu dan biaya mobil, motor, dan transportasi umum, lengkap dengan tol dan ganjil-genap.', 'Compare the time and cost of car, motorbike, and public transport, including tolls and odd-even rules.')} gambar="/images/fitur-commute.jpg" video="/videos/demo-commute.mp4" />
                    </div>
                    <FiturLain
                        butir={[
                            { ikon: 'pentagon', judul: t('Uji Lahan', 'Land Test'), teks: t('Gambar lahanmu untuk melihat kapasitas bangunan, aturan zonasi, dan kecocokannya, juga dalam 3D di peta.', 'Draw your plot to see building capacity, zoning rules, and suitability, also in 3D on the map.') },
                            { ikon: 'house', judul: t('Listing Rumah', 'Home Listings'), teks: t('Lihat listing rumah di peta, atau pasang listing dengan lokasi, harga indikatif, dan kontak penjual.', 'Browse home listings on the map, or add one with its location, indicative price, and seller contact.') },
                            { ikon: 'box', judul: t('Peta 2D, Miring, 3D', '2D, Tilted, 3D Map'), teks: t('Miringkan dan putar peta, atau tampilkan gedung dan medan 3D.', 'Tilt and rotate the map, or show 3D buildings and terrain.') },
                            { ikon: 'book-open', judul: t('Panduan & Dwibahasa', 'Guide & Bilingual'), teks: t('Panduan interaktif untuk pemula, mode Pro untuk yang sudah mahir, dalam bahasa Indonesia atau Inggris.', 'An interactive guide for newcomers and a Pro mode for experts, in Indonesian or English.') },
                        ]}
                    />
                </section>

                <section className="ed-sec ed-layer-sec" id="layer">
                    <div>
                        <h2 className="ed-title" style={{ fontSize: 64, lineHeight: '61px' }}>
                            {t('Enam layer,', 'Six layers,')}
                            <br />
                            {t('satu kota.', 'one city.')}
                        </h2>
                        <p className="ed-body" style={{ marginTop: 24, maxWidth: 420 }}>
                            {t(
                                'Data spasial terbuka digabungkan menjadi enam layer interaktif: risiko banjir, ekosistem sekitar, kualitas udara, inklusivitas, mobilitas, dan proyek masa depan.',
                                'Open spatial data combined into six interactive layers: flood risk, the surrounding ecosystem, air quality, inclusivity, mobility, and future projects.',
                            )}
                        </p>
                    </div>
                    <KolomLayer
                        kolom={[
                            [
                                { judul: t('Historis & Risiko', 'History & Risk'), src: '/images/foto-historis-dan-risiko.jpeg' },
                                { judul: t('Inklusivitas', 'Inclusivity'), src: '/images/foto-inklusivitas.jpeg', posisi: 'center 90%', tinggi: 276 },
                                { judul: t('Akses jalan & tol', 'Roads & toll access'), lapis: t('Mobilitas & Transit', 'Mobility & Transit'), src: '/images/landing-page-card-driver.jpeg', posisi: 'center 70%', tinggi: 260 },
                            ],
                            [
                                { judul: t('Ekosistem Mikro', 'Micro Ecosystem'), src: '/images/foto-ekosistem-mikro.jpeg', posisi: 'center 80%', tinggi: 276 },
                                { judul: t('Mesin Waktu', 'Time Machine'), src: '/images/foto-mesin-waktu.jpeg' },
                                { judul: t('Kafe & restoran', 'Cafés & restaurants'), lapis: t('Ekosistem Mikro', 'Micro Ecosystem'), src: '/images/landing-page-card-sosial.jpeg', tinggi: 290 },
                                { judul: t('Proyek MRT, LRT & tol', 'MRT, LRT & toll projects'), lapis: t('Mesin Waktu', 'Time Machine'), src: '/images/foto-aerial-jakarta.jpg', tinggi: 236 },
                            ],
                            [
                                { judul: t('Mobilitas & Transit', 'Mobility & Transit'), src: '/images/foto-mobilitas-dan-transit.jpeg', tinggi: 290 },
                                { judul: t('Taman & ruang hijau', 'Parks & green space'), lapis: t('Ekosistem Mikro', 'Micro Ecosystem'), src: '/images/landing-page-card-zen.jpeg', posisi: 'center 80%', tinggi: 250 },
                                { judul: t('Kualitas Udara', 'Air Quality'), src: '/images/foto-interior-malam.jpg', tinggi: 236 },
                            ],
                        ]}
                    />
                </section>

                <section className="ed-sec">
                    <StripSumberData />
                </section>

                <section className="ed-sec" id="cara-kerja">
                    <JudulSeksi
                        varian="kurung"
                        eyebrow={t('[ Cara Kerja ]', '[ How It Works ]')}
                        judul={
                            <>
                                {t('Dari Data Terbuka', 'From Open Data')}
                                <br />
                                {t('ke Rekomendasi.', 'to Recommendations.')}
                            </>
                        }
                    />
                    <div style={{ marginTop: 64 }}>
                        <KartuLangkah
                            langkah={[
                                { no: '01', judul: t('Kumpulkan', 'Collect'), teks: t('Data publik mentah dihimpun dari OpenStreetMap, InaRISK, GTFS transit, satelit PM2.5, dan RDTR DKI.', 'Raw public data is gathered from OpenStreetMap, InaRISK, transit GTFS, PM2.5 satellite data, and the Jakarta RDTR.'), foto: '/images/foto-aerial-jakarta.jpg' },
                                { no: '02', judul: t('Olah', 'Process'), teks: t('Pembersihan dan penataan struktur data di QGIS menjadi enam layer spasial.', 'Data is cleaned and structured in QGIS into six spatial layers.'), foto: '/images/foto-legalitas-lahan.png' },
                                { no: '03', judul: t('Hitung', 'Score'), teks: t('Interseksi spasial dan pembobotan skor tujuh persona (0–3 bintang).', 'Spatial intersection and score weighting for seven personas (0–3 stars).'), foto: '/images/fitur-inspector.jpg' },
                                {
                                    no: '04',
                                    judul: t('Tampilkan', 'Present'),
                                    teks: t('Rekomendasi 3 besar, Point Inspector, simulator rute, dan Uji Lahan disajikan.', 'Top 3 recommendations, the Point Inspector, the route simulator, and the Land Test are presented.'),
                                    foto: '/images/foto-tahap-tampil.jpeg',
                                },
                            ]}
                        />
                    </div>
                </section>

                <CobaSekarang />

                <section className="ed-sec ed-faq-sec" id="faq">
                    <div>
                        <div className="ed-eyebrow" style={{ color: 'var(--faq-eyebrow)' }}>
                            {t('Pertanyaan Umum', 'Common Questions')}
                        </div>
                        <h2 className="ed-title" style={{ fontSize: 60, lineHeight: '57.6px' }}>
                            {t('Yang sering', 'Frequently')}
                            <br />
                            {t('ditanyakan.', 'asked.')}
                        </h2>
                    </div>
                    <AccordionFAQ
                        butir={[
                            { q: t('Apakah NalarRuang gratis?', 'Is NalarRuang free?'), a: t('Ya. Semua fitur bisa dipakai tanpa akun dan tanpa login.', 'Yes. Every feature works without an account or login.') },
                            {
                                q: t('Datanya dari mana?', 'Where does the data come from?'),
                                a: t(
                                    'Dari data terbuka: bahaya banjir InaRISK (BNPB) dan Pantau Banjir Jakarta, OpenStreetMap lewat Overpass API, jaringan KRL/MRT/LRT/TransJakarta dari Commute Data Platform dan GTFS TransJakarta, Biskita Trans Pakuan, serta zonasi RDTR DKI 2022.',
                                    'From open data: InaRISK (BNPB) and Pantau Banjir Jakarta flood hazard, OpenStreetMap via the Overpass API, the KRL/MRT/LRT/TransJakarta network from Commute Data Platform and GTFS TransJakarta, Biskita Trans Pakuan, and the Jakarta 2022 RDTR zoning.',
                                ),
                            },
                            {
                                q: t('Bagaimana skor bintang dihitung?', 'How are star scores calculated?'),
                                a: t(
                                    'Untuk titik, dari jarak ke fasilitas utama persona: 3 bintang bila ≤ 1,2 km (15-minute city), 2 bintang ≤ 2,5 km, 1 bintang ≤ 5 km. Zen memakai kualitas udara dan jarak ke ruang hijau. Wilayah diberi centang cocok atau belum cocok.',
                                    'For a point, from the distance to the persona’s key facility: 3 stars if ≤ 1.2 km (15-minute city), 2 stars ≤ 2.5 km, 1 star ≤ 5 km. Zen uses air quality and distance to green space. Areas get a match / not-yet-a-match tick.',
                                ),
                            },
                            {
                                q: t('Apakah preferensiku disimpan?', 'Are my preferences stored?'),
                                a: t('Tidak. Pilihan persona hanya hidup selama sesi browser dan tidak dikirim untuk disimpan ke server.', 'No. Your persona choices live only in the browser session and are never sent to the server for storage.'),
                            },
                            {
                                q: t(
                                    'Apa makna dari ketujuh pilihan persona gaya hidup di NalarRuang?',
                                    'What is the meaning of the seven lifestyle persona choices in NalarRuang?'
                                ),
                                a: t(
                                    `Ketujuh persona ini adalah algoritma sistem kami untuk mencocokkan kondisi suatu kawasan dengan prioritas harian Anda: \n\n

                            Commuter: Cocok bagi Anda yang mengandalkan transportasi umum. Sistem memprioritaskan kawasan Transit-Oriented Development (TOD) dan lokasi dengan akses jalan kaki terdekat menuju stasiun atau halte.

                            Driver: Didesain khusus bagi pengguna kendaraan pribadi (mobil). Fokus pencarian jarak radius dengan gerbang tol terdekat.

                            Social & Vibe: Ditujukan bagi Anda yang mencari gaya hidup aktif dan dinamis. Sistem akan merekomendasikan lokasi yang dikelilingi oleh pusat hiburan, deretan kafe, dan kawasan komersial.

                            Zen: Diciptakan bagi pencari ketenangan dan privasi. Sistem secara ketat menyaring kawasan yang asri, dekat dengan ruang terbuka hijau (RTH), serta memiliki tingkat polusi udara yang rendah.

                            Family: Untuk keluarga. Sistem menilai jarak ke sekolah, tempat ibadah, pasar dan minimarket, serta taman bermain.

                            Wellness: Untuk yang mengutamakan kesehatan. Sistem menilai jarak ke rumah sakit, puskesmas, apotek, sarana olahraga, dan trotoar ramah kursi roda.

                            Investor: Untuk yang membeli atau membangun sebagai investasi. Sistem menilai zona RDTR, KDB/KLB, dan kedekatan dengan proyek infrastruktur Mesin Waktu.

                            Setiap persona bisa diatur rinciannya, misalnya hanya SD dan masjid, lewat tombol Persona di peta.`,

                                    `These seven personas are our system algorithms to match area conditions with your daily priorities:

                            Commuter: Ideal for those who rely on public transportation. The system prioritizes Transit-Oriented Development (TOD) areas and walkability to the nearest stations or bus stops.

                            Driver: Specifically designed for private vehicle (car) users. Focuses on search radius to the nearest toll gates.

                            Social & Vibe: Aimed at those seeking an active and dynamic lifestyle. The system recommends locations surrounded by entertainment hubs, cafes, and commercial areas.

                            Zen: Created for those seeking peace and privacy. The system strictly filters lush areas close to green open spaces (RTH) with low air pollution levels.

                            Family: For families. The system weighs distance to schools, places of worship, markets and convenience stores, and playgrounds.

                            Wellness: For those who put health first. The system weighs distance to hospitals, clinics, pharmacies, sports facilities, and wheelchair-friendly sidewalks.

                            Investor: For buying or building as an investment. The system weighs RDTR zoning, building ratios (KDB/KLB), and proximity to Time Machine infrastructure projects.

                            Each persona can be fine-tuned, for example only primary schools and mosques, from the Persona button on the map.`
                                )
                            },
                            {
                                q: t(
                                    'Apa fungsi dari keenam layer spasial pada peta NalarRuang?',
                                    'What is the function of the six spatial layers on the NalarRuang map?'
                                ),
                                a: t(
                                    `Peta interaktif kami menggunakan 6 tumpukan data spasial (layer) yang dapat Anda atur secara dinamis untuk mengevaluasi suatu kawasan secara holistik:

                            Historis & Risiko: Memetakan tingkat bahaya banjir dari InaRISK (BNPB) dan genangan banjir 2020 di sekitar kawasan.

                            Kualitas Udara: Menampilkan rata-rata tahunan PM2.5 per kelurahan dari data satelit.

                            Ekosistem Mikro & Gaya Hidup: Menampilkan distribusi fasilitas umum, komersial, dan pusat aktivitas di sekitar kawasan hunian.

                            Inklusivitas: Mengidentifikasi fasilitas, trotoar, dan halte TransJakarta yang ramah bagi penyandang disabilitas.

                            Mobilitas & Transit: Memetakan stasiun KRL, MRT, dan LRT, halte TransJakarta dan Biskita, jalur rel, serta gerbang tol.

                            Mesin Waktu (Future Planning): Memungkinkan Anda melihat proyeksi pembangunan tata ruang dan infrastruktur masa depan melalui fitur timeline slider.`,

                                    `Our interactive map uses 6 spatial data layers that you can adjust dynamically to evaluate an area holistically:

                            History & Risk: Maps flood hazard from InaRISK (BNPB) and the 2020 floods around an area.

                            Air Quality: Shows the annual average PM2.5 per kelurahan from satellite data.

                            Micro Ecosystem & Lifestyle: Displays the distribution of public facilities, commercial spots, and activity hubs around residential areas.

                            Inclusivity: Identifies facilities, sidewalks, and TransJakarta stops that are accessible to people with disabilities.

                            Mobility & Transit: Maps KRL, MRT, and LRT stations, TransJakarta and Biskita stops, rail lines, and toll gates.

                            Time Machine (Future Planning): Allows you to view spatial development projects and future infrastructure via a timeline slider feature.`
                                )
                            }
                        ]}
                    />
                </section>

                <BandCTA />

                {menu && (
                    <div className="ed-menu" role="dialog" aria-modal="true" aria-label="Menu">
                        <button type="button" className="ed-menu__tutup" aria-label={t('Tutup menu', 'Close menu')} onClick={() => setMenu(false)}>
                            <Ikon name="x" size={24} />
                        </button>
                        <nav>
                            {MENU.map(([id, en, href]) => (
                                <a key={href} href={href} onClick={() => setMenu(false)}>
                                    {t(id, en)}
                                </a>
                            ))}
                            <a href="/peta">{t('Buka Peta', 'Open Map')}</a>
                        </nav>
                    </div>
                )}
            </div>
        </>
    );
}
