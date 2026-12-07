"""
Tarik fasilitas harian dari OpenStreetMap -> data/geojson/fasilitas/fasilitas.geojson.gz

Untuk persona Family, Wellness, dan subpreferensi persona lama (SPBU untuk Driver). Disepakati Farrel 29 Nov 2026
(evaluasi tim, fase 6). Satu titik per fasilitas (way/relation diwakili titik tengahnya), dengan `kategori`:

  Family   paud, sd, smp, sma, sekolah (jenjang tak diketahui), pesantren, kampus, bimbel,
           masjid, gereja, pura, vihara, klenteng, pasar, supermarket, minimarket, atm, pos, bermain
  Wellness rs, klinik (termasuk puskesmas), apotek, gym, olahraga, kolam_renang
  Driver   spbu

Sumber: Overpass API (overpass-api.de), lisensi ODbL, atribusi "(c) OpenStreetMap contributors".
Area dipecah 6x6 kotak agar tiap kueri tidak timeout; hasil per kotak disimpan sehingga tarikan bisa dilanjutkan. Tanpa dependensi selain pustaka standar Python.
Jalankan dari akar repo:  python data/scripts/tarik_fasilitas.py

[DATA] [FR-09] [SUBPREF] Peran dalam sistem: DataNyataSeeder::fasilitas() memuat berkas ini ke fitur_peta
(layer 'fasilitas', tidak digambar sebagai layer peta) dengan `jenis` = kategori di bawah. PersonaScoring::SUB
menyaring jenis itu (mis. "jenis = 'spbu'", "jenis = 'paud'") untuk mencari fasilitas terdekat per subpreferensi;
jarak terdekatnya lalu diubah menjadi bintang 0-3.

[ALUR] main() bagi kotak Jabodetabek 6x6 -> kueri() per kotak (cache) -> kueri_bagian() per kelompok tag ke
Overpass -> kategori() petakan tag OSM ke kategori -> tulis fasilitas.geojson.gz + ringkasan.json.

Isi berkas: jenjang(), kategori(), kueri(), kueri_bagian(), main().
"""
import datetime
import gzip
import json
import os
import re
import time
import urllib.parse
import urllib.request

UA = 'NalarRuang/0.1 (proyek mahasiswa IPB University)'
OVERPASS = ['https://overpass-api.de/api/interpreter']   # mirror kumi/private.coffee mati saat ditarik (29 Nov 2026)
CACHE = 'storage/app/tarik/fasilitas'   # hasil per kotak; hapus foldernya untuk menarik ulang
KELUAR = 'data/geojson/fasilitas'
BBOX = (106.35, -6.85, 107.25, -5.95)   # barat, selatan, timur, utara (sama dengan tarik_osm_tambahan.py)
BAGI = 6   # kotak dibagi BAGI x BAGI = 36 petak (~0,15 derajat per sisi)

# Dipecah per kelompok tag agar tiap kueri ringan (server publik sering 502 untuk kueri gabungan yang berat).
BAGIAN = [
    'nwr["amenity"~"^(kindergarten|childcare|school|university|college|prep_school|place_of_worship)$"]({s},{w},{n},{e});',
    'nwr["amenity"~"^(marketplace|atm|bank|post_office|hospital|clinic|doctors|pharmacy|fuel)$"]({s},{w},{n},{e});'
    ' nwr["healthcare"~"^(centre|clinic|hospital|pharmacy)$"]({s},{w},{n},{e});',
    'nwr["shop"~"^(supermarket|convenience|chemist)$"]({s},{w},{n},{e});'
    ' nwr["leisure"~"^(playground|fitness_centre|sports_centre|stadium|swimming_pool|pitch)$"]({s},{w},{n},{e});',
]
# Bahasa Overpass QL: `nwr` = node, way, relation; `out center` memberi titik tengah untuk way/relation
# sehingga semua fasilitas bisa disimpan sebagai titik.
KUERI = '[out:json][timeout:180];({isi});out center tags qt;'


# Tag religion OSM -> kategori tempat ibadah. Agama lain/tanpa tag menghasilkan None (tidak disimpan).
AGAMA = {'muslim': 'masjid', 'christian': 'gereja', 'hindu': 'pura', 'buddhist': 'vihara', 'confucian': 'klenteng', 'taoist': 'klenteng'}


def jenjang(nama: str, t: dict) -> str:
    """Jenjang sekolah dari tag isced:level atau awalan nama (SDN, MTs, SMK, ...).

    Urutan pengecekan penting: pesantren dulu, lalu paud -> sd -> smp -> sma; yang pertama cocok yang dipakai.
    Pola memakai \\b (batas kata) supaya mis. "MA" tidak cocok di tengah kata lain.
    """
    n = nama.upper()
    if re.search(r'PESANTREN|PONPES|PONDOK PESANTREN', n):
        return 'pesantren'
    lv = t.get('isced:level', '')
    if re.search(r'\b(TK|PAUD|RA|KB|TPA)\b', n) or lv.startswith('0'):
        return 'paud'
    if re.search(r'\b(SD|SDN|SDS|SDIT|MI|MIN|MIS|SEKOLAH DASAR)\b', n) or lv == '1':
        return 'sd'
    if re.search(r'\b(SMP|SMPN|SMPIT|MTS|MTSN|SLTP)\b', n) or lv == '2':
        return 'smp'
    if re.search(r'\b(SMA|SMAN|SMK|SMKN|SMAIT|MA|MAN|SLTA|STM|SMEA)\b', n) or lv == '3':
        return 'sma'
    return 'sekolah'


def kategori(t: dict):
    """Petakan tag OSM satu elemen ke kategori fasilitas NalarRuang (lihat daftar di kepala berkas).

    Nilai balik: string kategori, atau None bila elemen tidak relevan / tertutup untuk umum (tidak disimpan).
    Urutan if menentukan prioritas bila satu elemen punya beberapa tag.
    """
    # Fasilitas berakses privat (mis. sekolah/kolam milik kompleks) tidak dihitung.
    if t.get('access') in ('private', 'no'):
        return None
    a, s, l, h = t.get('amenity'), t.get('shop'), t.get('leisure'), t.get('healthcare')
    nama = t.get('name', '')
    if a in ('kindergarten', 'childcare'):
        return 'paud'
    if a == 'school':
        return jenjang(nama, t)
    if a in ('university', 'college'):
        return 'kampus'
    if a == 'prep_school':
        return 'bimbel'
    if a == 'place_of_worship':
        return AGAMA.get(t.get('religion', ''))
    if a == 'marketplace':
        return 'pasar'
    if a in ('atm', 'bank'):
        return 'atm'
    if a == 'post_office':
        return 'pos'
    if a == 'hospital' or h == 'hospital':
        return 'rs'
    if a in ('clinic', 'doctors') or h in ('centre', 'clinic'):
        return 'klinik'
    if a == 'pharmacy' or h == 'pharmacy' or s == 'chemist':
        return 'apotek'
    if a == 'fuel':
        return 'spbu'
    if s == 'supermarket':
        return 'supermarket'
    if s == 'convenience':
        return 'minimarket'
    if l == 'playground':
        return 'bermain'
    if l == 'fitness_centre':
        return 'gym'
    if l in ('sports_centre', 'stadium', 'pitch'):
        return 'olahraga'
    if l == 'swimming_pool':
        # Kolam di halaman rumah/hotel umumnya tanpa nama dan tanpa tag akses; hanya yang jelas terbuka yang dihitung.
        return 'kolam_renang' if nama or t.get('access') in ('yes', 'public', 'customers') else None
    return None


def kueri(s, w, n, e):
    """Semua elemen OSM di kotak (selatan, barat, utara, timur): pakai cache tarikan gabungan lama bila ada,
    selain itu gabungkan hasil kueri_bagian() untuk tiap kelompok tag di BAGIAN."""
    lama = os.path.join(CACHE, f'{s}_{w}_{n}_{e}.json')   # tarikan gabungan sebelumnya
    if os.path.exists(lama):
        with open(lama, encoding='utf8') as f:
            return json.load(f)
    semua = []
    for k, isi in enumerate(BAGIAN):
        semua += kueri_bagian(s, w, n, e, k, isi)
    return semua


def kueri_bagian(s, w, n, e, k, isi):
    """[DATA] Jalankan satu kueri Overpass (kelompok tag ke-k) untuk satu kotak; hasil di-cache per kotak+bagian.

    Efek samping: menulis berkas cache. Melempar RuntimeError bila 12 percobaan gagal.
    """
    berkas = os.path.join(CACHE, f'{s}_{w}_{n}_{e}_{k}.json')
    if os.path.exists(berkas):
        with open(berkas, encoding='utf8') as f:
            return json.load(f)
    data = urllib.parse.urlencode({'data': KUERI.format(isi=isi.format(s=s, w=w, n=n, e=e))}).encode()
    # [CADANGAN] Coba sampai 12 kali, bergiliran antar-server di OVERPASS, jeda 20, 40, ... maks 120 detik.
    for coba in range(12):
        url = OVERPASS[coba % len(OVERPASS)]
        try:
            req = urllib.request.Request(url, data=data, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=240) as r:
                el = json.load(r)['elements']
            os.makedirs(CACHE, exist_ok=True)
            with open(berkas, 'w', encoding='utf8') as f:
                json.dump(el, f)
            return el
        except Exception as ex:  # noqa: BLE001 - server publik sering sibuk; tunggu lalu coba lagi
            print(f'  gagal bagian {k} ({ex}), coba lagi {coba + 1}/12', flush=True)
            time.sleep(min(120, 20 * (coba + 1)))
    raise RuntimeError(f'Overpass gagal untuk kotak {s},{w},{n},{e} bagian {k}')


def main():
    """[ALUR] Tarik semua petak, ubah elemen OSM jadi titik berkategori, tulis fasilitas.geojson.gz dan ringkasan.json."""
    os.makedirs(KELUAR, exist_ok=True)
    barat, selatan, timur, utara = BBOX
    dx, dy = (timur - barat) / BAGI, (utara - selatan) / BAGI
    # terlihat: id OSM yang sudah diproses; elemen di perbatasan dua petak bisa muncul dua kali.
    fitur, terlihat = [], set()
    for i in range(BAGI):
        for j in range(BAGI):
            w, s = barat + i * dx, selatan + j * dy
            # Koordinat dibulatkan 4 desimal agar nama berkas cache stabil antar-jalan.
            el = kueri(round(s, 4), round(w, 4), round(s + dy, 4), round(w + dx, 4))
            print(f'kotak {i},{j}: {len(el)} elemen')
            for x in el:
                kunci = f"{x['type']}/{x['id']}"
                if kunci in terlihat:
                    continue
                terlihat.add(kunci)
                k = kategori(x.get('tags', {}))
                # Node punya lon/lat sendiri; way/relation memakai 'center' dari `out center`.
                lon, lat = (x.get('lon'), x.get('lat')) if x['type'] == 'node' else (x.get('center', {}).get('lon'), x.get('center', {}).get('lat'))
                if not k or lon is None:
                    continue
                fitur.append({'type': 'Feature', 'geometry': {'type': 'Point', 'coordinates': [round(lon, 6), round(lat, 6)]},
                              'properties': {'kategori': k, 'nama': x['tags'].get('name'), 'osm': kunci}})
            time.sleep(2)   # jeda antarpetak agar tidak membebani server Overpass publik

    with gzip.open(os.path.join(KELUAR, 'fasilitas.geojson.gz'), 'wt', encoding='utf8') as f:
        json.dump({'type': 'FeatureCollection', 'features': fitur}, f, ensure_ascii=False, separators=(',', ':'))
    hitung = {}
    for x in fitur:
        hitung[x['properties']['kategori']] = hitung.get(x['properties']['kategori'], 0) + 1
    ringkas = {'sumber': 'OpenStreetMap lewat Overpass API (ODbL)', 'bbox': list(BBOX), 'ditarik': datetime.date.today().isoformat(),
               'jumlah': len(fitur), 'per_kategori': dict(sorted(hitung.items()))}
    with open(os.path.join(KELUAR, 'ringkasan.json'), 'w', encoding='utf8') as f:
        json.dump(ringkas, f, ensure_ascii=False, indent=1)
    print(json.dumps(ringkas, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
