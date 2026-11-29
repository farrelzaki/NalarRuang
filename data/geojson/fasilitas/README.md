# Fasilitas harian (OSM)

`fasilitas.geojson.gz`: 42.194 titik fasilitas di kotak Jabodetabek untuk persona Family dan Wellness serta SPBU
untuk Driver (fase 6, 29–30 Nov 2026). Properti: `kategori`, `nama`, `osm`. Jumlah per kategori di `ringkasan.json`.

- Sumber: OpenStreetMap lewat Overpass API, lisensi ODbL, atribusi "(c) OpenStreetMap contributors".
- Ditarik dengan `python data/scripts/tarik_fasilitas.py` (hasil per kotak di-cache di `storage/app/tarik/fasilitas/`).
- Dimuat `DataNyataSeeder::fasilitas()` ke `fitur_peta` dengan `layer_id = 'fasilitas'`, `jenis` = kategori.
- Keterbatasan: kelengkapan OSM tidak merata (pinggiran Bodetabek lebih jarang); sekolah tanpa nama jenjang
  masuk kategori `sekolah` dan tidak dihitung per jenjang.
