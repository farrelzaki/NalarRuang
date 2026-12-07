"""
Poligon bahaya banjir InaRISK (BNPB) untuk seluruh Jabodetabek -> data/geojson/demo/fitur/historis_risiko.geojson.

[DATA] [FR-03] Layer Historis & Risiko (banjir). Peran dalam sistem:
  - Keluaran dimuat DemoPetaSeeder (glob data/geojson/demo/fitur/*.geojson) ke tabel fitur_peta
    sebagai jenis 'banjir'; DataNyataSeeder::banjirTampil() lalu memindahkannya ke layer 'banjir_hitung'
    (tidak digambar). Kelasnya dibaca InspectController (WHERE jenis = 'banjir' AND ST_Contains) untuk
    fakta banjir di Detail Lokasi: peringatan di kalimat ringkasan Zen [FR-17] (PersonaScoring, kelas
    sedang/tinggi; bukan pengurang bintang dasar) dan subpreferensi 'bebas_banjir' [SUBPREF].
    DemoPetaSeeder::hitungMetrikWilayah() juga memakainya untuk porsi_banjir per kelurahan (dibaca pencarian).
  - Poligon yang DIGAMBAR di peta dibuat terpisah oleh banjir_tampilan.py (memakai cache petak skrip ini).

Sumber: ImageServer publik inarisk/INDEKS_BAHAYA_BANJIR (indeks 0..1, piksel ~100 m).
Kelas mengikuti InaRISK: rendah < 0,333 <= sedang < 0,666 <= tinggi.
Butuh: numpy, opencv-python, Pillow. Jalankan dari akar repo: python data/scripts/banjir_inarisk.py

[ALUR] raster -> poligon:
  1. ambil()  : unduh raster indeks per petak 0,15 derajat (di-cache .npy di storage/app/inarisk).
  2. main()   : tempel semua petak ke satu kanvas numpy seukuran Jabodetabek.
  3. Per kelas: buat topeng biner, bersihkan bercak (morfologi OPEN), cari kontur (OpenCV),
     sederhanakan (approxPolyDP), ubah piksel -> lon/lat, tulis Feature Polygon (dengan lubang).

Isi berkas: ambil(), main().
"""
import io
import json
import os
import time
import urllib.request

import cv2
import numpy as np
from PIL import Image

LAYANAN = 'https://gis.bnpb.go.id/server/rest/services/inarisk/INDEKS_BAHAYA_BANJIR/ImageServer/exportImage'
# Jabodetabek (lon/lat), dibagi petak agar tiap permintaan kecil.
BARAT, SELATAN, TIMUR, UTARA = 106.35, -6.80, 107.25, -5.95
PETAK = 0.15            # derajat per petak
RES = 0.0009            # derajat per piksel (~100 m)
AMBANG_MIN = 0.15       # di bawah ini dianggap tidak berbahaya (mengurangi bercak tipis)
LUAS_MIN_PX = 6         # buang poligon lebih kecil dari ini
# [RUMUS] Kelas bahaya: (nama, batas bawah inklusif, batas atas eksklusif). Batas atas 1.01 agar nilai 1,0 ikut 'tinggi'.
KELAS = [('rendah', AMBANG_MIN, 0.333), ('sedang', 0.333, 0.666), ('tinggi', 0.666, 1.01)]


# Cache petak mentah (.npy); dipakai ulang juga oleh banjir_tampilan.py. Hapus foldernya untuk menarik ulang.
CACHE = 'storage/app/inarisk'


def ambil(x0, y0, x1, y1):
    """[DATA] Unduh satu petak raster indeks bahaya banjir untuk kotak (x0,y0)-(x1,y1) dalam derajat (EPSG:4326).

    Nilai balik: array numpy float32 (baris = utara->selatan, kolom = barat->timur), satu piksel = RES derajat.
    Efek samping: menyimpan petak ke CACHE agar jalan ulang tidak mengunduh lagi.
    Dipakai oleh main() di sini dan kanvas_penuh() di banjir_tampilan.py.
    """
    os.makedirs(CACHE, exist_ok=True)
    berkas = f'{CACHE}/{x0:.2f}_{y0:.2f}.npy'
    if os.path.exists(berkas):
        return np.load(berkas)
    # Ukuran gambar (piksel) dihitung dari lebar kotak / resolusi, supaya satu piksel = RES derajat.
    w = round((x1 - x0) / RES)
    h = round((y1 - y0) / RES)
    # exportImage ArcGIS: TIFF float32 tanpa kompresi, nearest neighbour supaya nilai indeks asli tidak dirata-rata.
    url = (f'{LAYANAN}?bbox={x0},{y0},{x1},{y1}&bboxSR=4326&imageSR=4326&size={w},{h}'
           '&format=tiff&compression=None&pixelType=F32&interpolation=RSP_NearestNeighbor&f=image')
    req = urllib.request.Request(url, headers={'User-Agent': 'NalarRuang/0.1 (proyek mahasiswa IPB)'})
    # [CADANGAN] Server BNPB kadang lambat: coba 4 kali dengan jeda makin panjang (10, 20, 30, 40 detik).
    for coba in range(4):
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                a = np.array(Image.open(io.BytesIO(r.read())), dtype=np.float32)
                np.save(berkas, a)
                return a
        except Exception as e:
            print(f'  ulang ({coba + 1}): {e}', flush=True)
            time.sleep(10 * (coba + 1))
    raise RuntimeError(f'Gagal mengambil petak {x0},{y0}')


def main():
    """[ALUR] Rakit kanvas raster Jabodetabek, ubah tiap kelas bahaya jadi poligon, tulis historis_risiko.geojson."""
    # Kanvas penuh: (tinggi x lebar) piksel; baris 0 = UTARA, kolom 0 = BARAT.
    lebar = round((TIMUR - BARAT) / RES)
    tinggi = round((UTARA - SELATAN) / RES)
    kanvas = np.zeros((tinggi, lebar), dtype=np.float32)
    # Jelajah petak dari utara ke selatan, barat ke timur; petak di tepi dipotong agar tidak melewati kotak.
    y = UTARA
    while y > SELATAN + 1e-9:
        x = BARAT
        while x < TIMUR - 1e-9:
            x1, y0 = min(x + PETAK, TIMUR), max(y - PETAK, SELATAN)
            a = ambil(x, y0, x1, y)
            # Posisi petak di kanvas (baris r0, kolom c0); hh/ww memotong sisa pembulatan di tepi kanvas.
            r0, c0 = round((UTARA - y) / RES), round((x - BARAT) / RES)
            hh, ww = min(a.shape[0], tinggi - r0), min(a.shape[1], lebar - c0)
            kanvas[r0:r0 + hh, c0:c0 + ww] = a[:hh, :ww]
            print(f'petak {x:.2f},{y:.2f} ok', flush=True)
            x = x1
        y = y0
    # Bersihkan nodata: NaN, nilai negatif, atau nilai di luar rentang indeks (>1,5) dianggap 0 (tanpa bahaya).
    kanvas = np.nan_to_num(kanvas, nan=0.0)
    kanvas[(kanvas < 0) | (kanvas > 1.5)] = 0

    fitur = []
    for nama, lo, hi in KELAS:
        # [RUMUS] Topeng biner kelas ini, lalu MORPH_OPEN 2x2 membuang bercak 1 piksel / garis tipis.
        topeng = ((kanvas >= lo) & (kanvas < hi)).astype(np.uint8)
        topeng = cv2.morphologyEx(topeng, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
        # RETR_CCOMP: hierarki dua tingkat (tepi luar + lubang). hirarki[i] = [berikut, sebelum, anak_pertama, induk].
        kontur, hirarki = cv2.findContours(topeng, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
        if hirarki is None:
            continue
        hirarki = hirarki[0]
        # Piksel (kolom, baris) -> [lon, lat] di PUSAT piksel (+0,5), dibulatkan 6 desimal (~0,1 m).
        ke_lonlat = lambda c: [[round(BARAT + (p[0][0] + 0.5) * RES, 6), round(UTARA - (p[0][1] + 0.5) * RES, 6)] for p in c]
        for i, c in enumerate(kontur):
            # Hanya kontur luar (tanpa induk) yang jadi poligon; yang terlalu kecil dibuang.
            if hirarki[i][3] != -1 or cv2.contourArea(c) < LUAS_MIN_PX:
                continue
            # Sederhanakan garis tepi (toleransi 0,6 piksel) agar berkas tidak membengkak.
            c = cv2.approxPolyDP(c, 0.6, True)
            if len(c) < 3:
                continue
            cincin = [ke_lonlat(c)]
            # Telusuri semua anak (lubang) lewat rantai 'berikut' (hirarki[..][0]) -> cincin dalam GeoJSON.
            anak = hirarki[i][2]
            while anak != -1:
                h = cv2.approxPolyDP(kontur[anak], 0.6, True)
                if len(h) >= 3 and cv2.contourArea(kontur[anak]) >= LUAS_MIN_PX:
                    cincin.append(ke_lonlat(h))
                anak = hirarki[anak][0]
            # GeoJSON mewajibkan cincin tertutup (titik akhir = titik awal).
            for r in cincin:
                r.append(r[0])
            fitur.append({
                'type': 'Feature',
                'properties': {'layer_id': 'historis_risiko', 'jenis': 'banjir', 'nama': f'Bahaya banjir {nama}', 'sumber': 'InaRISK (BNPB)', 'atribut': {'kelas': nama}},
                'geometry': {'type': 'Polygon', 'coordinates': cincin},
            })
        print(nama, sum(1 for f in fitur if f['properties']['atribut']['kelas'] == nama))

    with open('data/geojson/demo/fitur/historis_risiko.geojson', 'w', encoding='utf8') as f:
        json.dump({'type': 'FeatureCollection', 'features': fitur}, f, separators=(',', ':'))
    print('total', len(fitur))


if __name__ == '__main__':
    main()
