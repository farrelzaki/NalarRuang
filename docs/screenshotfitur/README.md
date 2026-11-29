# Screenshot Fitur NalarRuang

Diambil 29 Nov 2026 dari server lokal (`php artisan serve`, branch `fitur/hapus-legalitas`), Chrome 1440×900,
persona Commuter + Zen. Data peta sama dengan basis data lokal; demo Heroku bisa berbeda sampai di-deploy ulang.

| Berkas | Fitur |
| --- | --- |
| 01–05 | Beranda: hero, halaman penuh, FAQ, versi Inggris, menu |
| 06–07 | Dialog pilih persona (FR persona, disimpan di sesi saja) |
| 08 | Panduan interaktif (langkah 1–2; langkah berikutnya terkunci sampai tugasnya dikerjakan) |
| 09 | Peta utama (MapLibre + OpenFreeMap) |
| 10–13 | Menu: ubah persona, legenda, tentang; panel profil persona |
| 14–15 | Cari lokasi, lalu detail lokasi + jangkauan jalan kaki 10 menit |
| 16–17 | Panel layer dan tiap layer: Historis & Risiko, Ekosistem Mikro, Kualitas Udara, Inklusivitas, Mobilitas & Transit, Mesin Waktu (2026 dan 2045) |
| 18–20 | Filter kota & persona, rekomendasi Top 3, detail kawasan rekomendasi |
| 21–23 | Point Inspector (skor bintang per persona, kesimpulan), jangkauan mobil 15 menit |
| 24–25 | Mode Area: gambar poligon, hasil penilaian area |
| 26–29 | Simulator Rute: transit, mobil (tol, ganjil-genap, biaya BBM), motor |
| 30–34 | Uji Lahan (FR-23): kotak lahan, kapasitas, aturan & kecocokan, tipe kos, 3D di peta |
| 35–36 | Mode peta Miring dan 3D (gedung + medan) |
| 37 | Peta dalam bahasa Inggris |
| 38 | Peta cadangan Leaflet (`/peta?mesin=leaflet`) |
| 39–40 | Demo Listing Properti (FR-24, `/demo-perumahan`): peta dan form tambah listing |

Layer Legalitas Lahan dihapus atas keputusan PM (29 Nov 2026); screenshot 01–17 dan 21–22 diambil ulang
setelah penghapusan itu.
