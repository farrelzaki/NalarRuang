"""
PM2.5 tahunan dari satelit per kelurahan -> data/udara/pm25_satelit_<tahun>_kelurahan.csv

Sumber: SatPM V6.GL.03, Atmospheric Composition Analysis Group (ACAG), Washington University in St. Louis.
  PM2.5 permukaan hasil satelit yang dikalibrasi dengan stasiun darat, grid 0,01 derajat (+-1 km), 1998-2024.
  Unduh bebas dari bucket S3 publik `satpmdata` (tanpa akun), lisensi CC BY 4.0.
  https://sites.wustl.edu/acag/datasets/surface-pm2-5  ·  https://registry.opendata.aws/satpmdata/
  Sitasi: makalah yang tercantum di halaman SatPM V6.GL.03 (https://www.satpm.org).

Cara hitung: rata-rata semua sel grid yang pusatnya jatuh di dalam poligon kelurahan
(data/geojson/demo/wilayah.geojson, batas BIG). Kelurahan yang lebih kecil dari satu sel memakai sel terdekat
dari titik di dalam poligonnya. Kolom `jumlah_sel` menunjukkan berapa sel yang dirata-rata.

Catatan mutu: dibanding 5 stasiun ISPU DKI (2024-2025), nilai satelit 1-9 ug/m3 lebih tinggi dan urutan
antarstasiun tidak sama. Pakai untuk pola besar (Jakarta vs pinggiran), bukan untuk membedakan dua kelurahan
yang bersebelahan.

Butuh: Python 3 + numpy, netCDF4, shapely  (pip install numpy netCDF4 shapely)
Jalankan dari akar repo:  python data/scripts/udara_satelit.py [tahun]     (bawaan 2024)
Berkas Asia (+-93 MB) disimpan di storage/app/tarik/satpm/ sehingga jalan ulang tidak mengunduh lagi.

[DATA] [FR-03] Layer Kualitas Udara. Peran dalam sistem: DataNyataSeeder::udaraDanPenduduk() membaca
pm25_satelit_2024_kelurahan.csv (nama berkas tahun 2024 tertulis tetap di seeder), mencocokkan baris lewat
kode_kemendagri ke tabel wilayah, mengisi kolom kualitas_udara (kategori dari batasKelas/kategoriUdara) dan
atribut pm25. Jadi menjalankan skrip ini dengan tahun lain tidak otomatis dipakai aplikasi.

[ALUR] unduh() NetCDF SatPM -> potong() ke kotak Jabodetabek -> main() rata-rata sel per poligon kelurahan -> CSV.

Isi berkas: unduh(), potong(), main().
"""
import csv
import json
import os
import sys
import urllib.request

import numpy as np
from netCDF4 import Dataset
from shapely.geometry import Point, shape
from shapely.prepared import prep

UA = 'NalarRuang/0.1 (proyek mahasiswa IPB University)'
CACHE = 'storage/app/tarik/satpm'
WILAYAH = 'data/geojson/demo/wilayah.geojson'
KELUAR = 'data/udara'
KOTAK = (106.35, -6.85, 107.25, -5.95)   # minLon, minLat, maxLon, maxLat Jabodetabek + tepi
BAKU_MUTU = 15.0                          # PM2.5 tahunan, PP 22/2021 Lampiran VII (ug/m3)


def unduh(tahun):
    """[DATA] Pastikan berkas NetCDF PM2.5 tahunan wilayah Asia untuk `tahun` ada di CACHE; kembalikan path-nya."""
    os.makedirs(CACHE, exist_ok=True)
    nama = f'V6GL03.CNNPM25.AS.{tahun}01-{tahun}12.nc'
    berkas = f'{CACHE}/{nama}'
    if not os.path.exists(berkas):
        url = f'https://satpmdata.s3.amazonaws.com/V6GL03/CNNPM25/Annual/AS/{nama}'
        print('mengunduh', url)
        req = urllib.request.Request(url, headers={'User-Agent': UA})
        # Unduh per 1 MB ke berkas .part lalu ganti nama: unduhan yang terputus tidak meninggalkan cache rusak.
        with urllib.request.urlopen(req, timeout=900) as r, open(berkas + '.part', 'wb') as f:
            while chunk := r.read(1 << 20):
                f.write(chunk)
        os.replace(berkas + '.part', berkas)
    return berkas


def potong(berkas):
    """Ambil potongan grid PM2.5 di dalam KOTAK saja (bukan seluruh Asia).

    Nilai balik: (lat 1D, lon 1D, nilai 2D [baris=lat, kolom=lon]); sel tanpa data (masked) menjadi NaN.
    """
    with Dataset(berkas) as nc:
        lat, lon = nc['lat'][:], nc['lon'][:]
        # Indeks baris/kolom grid yang pusat selnya di dalam kotak; hanya irisan itu yang dibaca dari disk.
        iy = np.where((lat >= KOTAK[1]) & (lat <= KOTAK[3]))[0]
        ix = np.where((lon >= KOTAK[0]) & (lon <= KOTAK[2]))[0]
        nilai = nc['PM25'][iy.min():iy.max() + 1, ix.min():ix.max() + 1]
        return np.asarray(lat[iy]), np.asarray(lon[ix]), np.ma.filled(nilai.astype(float), np.nan)


def main():
    """[ALUR] Hitung rata-rata PM2.5 per kelurahan dan tulis pm25_satelit_<tahun>_kelurahan.csv."""
    tahun = int(sys.argv[1]) if len(sys.argv) > 1 else 2024
    lat, lon, v = potong(unduh(tahun))
    # LON/LAT 2D: koordinat pusat setiap sel grid, ukurannya sama dengan matriks nilai v.
    LON, LAT = np.meshgrid(lon, lat)
    with open(WILAYAH, encoding='utf-8') as f:
        wilayah = json.load(f)['features']

    baris = []
    for fitur in wilayah:
        g = shape(fitur['geometry'])
        # prep(): geometri yang dipersiapkan shapely, uji contains() berulang jadi jauh lebih cepat.
        p = prep(g)
        # Saring dulu sel di dalam kotak batas poligon (murah), baru uji titik-dalam-poligon (mahal).
        x0, y0, x1, y1 = g.bounds
        kandidat = np.argwhere((LON >= x0) & (LON <= x1) & (LAT >= y0) & (LAT <= y1))
        # [RUMUS] Sel dihitung bila PUSAT-nya di dalam poligon dan nilainya bukan NaN.
        isi = [v[i, j] for i, j in kandidat if p.contains(Point(LON[i, j], LAT[i, j])) and not np.isnan(v[i, j])]
        if not isi:  # kelurahan lebih kecil dari satu sel
            # [CADANGAN] Pakai sel terdekat dari titik yang dijamin di dalam poligon (representative_point).
            c = g.representative_point()
            isi = [v[np.abs(lat - c.y).argmin(), np.abs(lon - c.x).argmin()]]
        # [RUMUS] Rata-rata aritmetika sel; NaN diabaikan (nanmean). Bila sel cadangan pun NaN, hasilnya NaN.
        rata = float(np.nanmean(isi))
        pr = fitur['properties']
        baris.append({
            'kode_kemendagri': (pr.get('atribut') or {}).get('kode_kemendagri'), 'nama': pr.get('nama'),
            'kecamatan': pr.get('kecamatan'), 'kota': pr.get('kota'), f'pm25_{tahun}_ugm3': round(rata, 1),
            # [RUMUS] kali_baku_mutu = PM2.5 / 15 ug/m3 (baku mutu tahunan PP 22/2021); 2,0 berarti dua kali baku mutu.
            'jumlah_sel': len(isi), 'kali_baku_mutu': round(rata / BAKU_MUTU, 2),
        })

    os.makedirs(KELUAR, exist_ok=True)
    keluar = f'{KELUAR}/pm25_satelit_{tahun}_kelurahan.csv'
    with open(keluar, 'w', newline='', encoding='utf-8') as f:
        w = csv.DictWriter(f, fieldnames=list(baris[0]), lineterminator='\n')
        w.writeheader()
        w.writerows(baris)
    a = np.array([b[f'pm25_{tahun}_ugm3'] for b in baris])
    print(f'{keluar}: {len(baris)} kelurahan, {a.min():.1f}-{a.max():.1f} ug/m3 (median {np.median(a):.1f})')


if __name__ == '__main__':
    main()
