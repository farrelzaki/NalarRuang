"""
Poligon TAMPILAN bahaya banjir InaRISK -> data/geojson/banjir_tampilan/inarisk_tampil.geojson.gz

Terpisah dari poligon perhitungan (kelas resmi InaRISK di historis_risiko.geojson, dipakai skor).
Peta hanya menggambar indeks >= 0,50 dalam tiga tingkat kepekatan (keputusan tim 30 Okt 2026):
  1 = 0,50-0,60 (merah cerah), 2 = 0,61-0,80 (merah medium), 3 = 0,81-1,00 (merah pekat).
Indeks InaRISK adalah skor bahaya relatif dari bentuk lahan (Geomorphic Flood Index), bukan peluang
atau kedalaman genangan.

Tepi poligon dihaluskan dengan Chaikin (evaluasi tim 29 Nov 2026: bentuk kotak-kotak hasil raster terlihat kaku).

Jalankan dari akar repo: python data/scripts/banjir_tampilan.py  (memakai cache petak banjir_inarisk.py)
Hanya menghaluskan berkas yang sudah ada (tanpa cache petak): python data/scripts/banjir_tampilan.py --haluskan

[DATA] [FR-03] Peran dalam sistem: keluaran dimuat DataNyataSeeder::banjirTampil() ke fitur_peta sebagai
layer 'historis_risiko', jenis 'banjir_tampil' (atribut tingkat 1-3). Poligon inilah yang digambar peta dan
dibaca InspectController / LahanController (Uji Lahan [FR-23]) lewat ST_Contains / ST_Intersects.

Isi berkas: chaikin() (penghalus tepi), haluskan_berkas() (mode --haluskan), kanvas_penuh() (rakit raster dari
cache petak banjir_inarisk.py), main() (raster -> poligon per tingkat).
"""
import gzip
import json
import os
import sys

BERKAS = 'data/geojson/banjir_tampilan/inarisk_tampil.geojson.gz'
PUTARAN_HALUS = 2   # tiap putaran menggandakan jumlah titik; 2 putaran = 4x titik, cukup halus tanpa berkas raksasa


def chaikin(cincin, putaran=PUTARAN_HALUS):
    """Pemotongan sudut Chaikin pada cincin tertutup ([[lng, lat], ..., titik awal]); hasil tetap tertutup.

    [RUMUS] Tiap sisi a->b diganti dua titik: 3/4 a + 1/4 b dan 1/4 a + 3/4 b. Sudut tajam (tangga piksel)
    terpotong sehingga tepi tampak membulat. Dipakai main() dan haluskan_berkas().
    """
    titik = cincin[:-1]   # buang titik penutup; ditambahkan lagi di akhir
    for _ in range(putaran):
        baru = []
        for i, a in enumerate(titik):
            b = titik[(i + 1) % len(titik)]   # modulo: sisi terakhir menyambung kembali ke titik pertama
            baru.append([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]])
            baru.append([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]])
        titik = baru
    titik = [[round(x, 6), round(y, 6)] for x, y in titik]
    return titik + [titik[0]]


def haluskan_berkas():
    """Mode --haluskan: haluskan ulang semua cincin di BERKAS yang sudah ada, tanpa perlu cache raster.

    Catatan: tidak idempoten; menjalankannya dua kali akan menghaluskan dua kali (titik makin banyak).
    """
    with gzip.open(BERKAS, 'rt', encoding='utf8') as f:
        fc = json.load(f)
    for ft in fc['features']:
        ft['geometry']['coordinates'] = [chaikin(r) for r in ft['geometry']['coordinates']]
    with gzip.open(BERKAS, 'wt', encoding='utf8') as f:
        json.dump(fc, f, separators=(',', ':'))
    print('dihaluskan', len(fc['features']), 'poligon')


# Mode --haluskan dijalankan SEBELUM impor cv2/numpy, supaya bisa jalan di mesin tanpa OpenCV.
if __name__ == '__main__' and '--haluskan' in sys.argv:
    haluskan_berkas()
    sys.exit(0)

import cv2  # noqa: E402
import numpy as np  # noqa: E402

# Pakai ulang konstanta kotak/resolusi dan pengunduh petak (beserta cache-nya) dari banjir_inarisk.py.
sys.path.insert(0, os.path.dirname(__file__))
from banjir_inarisk import BARAT, LUAS_MIN_PX, PETAK, RES, SELATAN, TIMUR, UTARA, ambil  # noqa: E402

# [RUMUS] Tingkat kepekatan tampilan: (tingkat, indeks min inklusif, indeks maks eksklusif). Indeks < 0,50 tidak digambar.
TINGKAT = [(1, 0.50, 0.61), (2, 0.61, 0.81), (3, 0.81, 1.01)]


def kanvas_penuh():
    """Rakit raster indeks banjir seluruh Jabodetabek dari petak (sama persis dengan langkah awal banjir_inarisk.main)."""
    lebar = round((TIMUR - BARAT) / RES)
    tinggi = round((UTARA - SELATAN) / RES)
    k = np.zeros((tinggi, lebar), dtype=np.float32)
    y = UTARA
    while y > SELATAN + 1e-9:
        x = BARAT
        while x < TIMUR - 1e-9:
            x1, y0 = min(x + PETAK, TIMUR), max(y - PETAK, SELATAN)
            a = ambil(x, y0, x1, y)
            r0, c0 = round((UTARA - y) / RES), round((x - BARAT) / RES)
            hh, ww = min(a.shape[0], tinggi - r0), min(a.shape[1], lebar - c0)
            k[r0:r0 + hh, c0:c0 + ww] = a[:hh, :ww]
            x = x1
        y = y0
    k = np.nan_to_num(k, nan=0.0)
    k[(k < 0) | (k > 1.5)] = 0
    return k


def main():
    """[ALUR] Raster -> topeng per tingkat -> kontur OpenCV (dengan lubang) -> haluskan Chaikin -> inarisk_tampil.geojson.gz.

    Langkah konturnya sama dengan banjir_inarisk.main(); bedanya ambang memakai TINGKAT dan tepi dihaluskan.
    """
    k = kanvas_penuh()
    ke_lonlat = lambda c: [[round(BARAT + (p[0][0] + 0.5) * RES, 6), round(UTARA - (p[0][1] + 0.5) * RES, 6)] for p in c]
    fitur = []
    for tingkat, lo, hi in TINGKAT:
        topeng = ((k >= lo) & (k < hi)).astype(np.uint8)
        topeng = cv2.morphologyEx(topeng, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
        kontur, hirarki = cv2.findContours(topeng, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
        if hirarki is None:
            continue
        hirarki = hirarki[0]
        n = 0
        for i, c in enumerate(kontur):
            if hirarki[i][3] != -1 or cv2.contourArea(c) < LUAS_MIN_PX:
                continue
            c = cv2.approxPolyDP(c, 0.6, True)
            if len(c) < 3:
                continue
            cincin = [ke_lonlat(c)]
            anak = hirarki[i][2]
            while anak != -1:
                h = cv2.approxPolyDP(kontur[anak], 0.6, True)
                if len(h) >= 3 and cv2.contourArea(kontur[anak]) >= LUAS_MIN_PX:
                    cincin.append(ke_lonlat(h))
                anak = hirarki[anak][0]
            for r in cincin:
                r.append(r[0])
            # Haluskan tepi luar dan lubang (evaluasi tim 29 Nov 2026).
            cincin = [chaikin(r) for r in cincin]
            fitur.append({'type': 'Feature', 'properties': {'tingkat': tingkat, 'indeks_min': lo, 'indeks_maks': min(hi, 1.0)},
                          'geometry': {'type': 'Polygon', 'coordinates': cincin}})
            n += 1
        print('tingkat', tingkat, n, 'poligon', flush=True)
    with gzip.open(BERKAS, 'wt', encoding='utf8') as f:
        json.dump({'type': 'FeatureCollection', 'features': fitur}, f, separators=(',', ':'))
    print('total', len(fitur))


if __name__ == '__main__':
    main()
