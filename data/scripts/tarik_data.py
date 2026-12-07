"""
Tarik data terbuka untuk seluruh Jabodetabek -> data/geojson/demo/ (dimuat oleh DemoPetaSeeder).

Sumber yang ditarik otomatis (keputusan kelompok, docs/RENCANA.md bagian 2a):
  - Batas desa/kelurahan: Badan Informasi Geospasial (geoservices.big.go.id, layanan ArcGIS REST BATAS_DESAKEL_AR)
  - POI, ruang hijau, fasilitas disabilitas, trotoar, rel, gerbang tol: OpenStreetMap (Overpass API)
  - Stasiun KRL/MRT/LRT dan halte TransJakarta untuk routing: Commute Data API (api.commute.shiorilabs.id, ODbL-1.0)
  - Semua halte TransJakarta dan halte ramah kursi roda: GTFS resmi TransJakarta (gtfs.transjakarta.co.id)
  - Halte Biskita Trans Pakuan: opentransum (JSON terbuka)
  - Ruas ganjil-genap DKI: webmap publik ArcGIS "Ruas Ganjil Genap DKI Jakarta" (poligon badan jalan),
    disaring ke 25 ruas Pergub DKI 88/2019 yang masih berlaku
Layer yang menurut keputusan kelompok diolah manual (Mesin Waktu, Legalitas) tidak disentuh.
Kualitas udara per kelurahan masih NILAI CONTOH sampai IQAir API (butuh kunci) dipasang.

Butuh: Python 3 (pustaka standar), psql PostgreSQL 17 + PostGIS di database `nalarruang`.
Jalankan dari akar repo:  python data/scripts/tarik_data.py
Hanya ruas ganjil-genap:  python data/scripts/tarik_data.py ganjil_genap
Hasil unduhan disimpan di storage/app/tarik/ sehingga jalan ulang tidak mengunduh lagi.

[DATA] Skrip data UTAMA. Keluaran dan perannya dalam sistem:
  - wilayah.geojson         -> DemoPetaSeeder ke tabel `wilayah` (poligon kelurahan, tipe_kawasan, kode Kemendagri).
                               Dipakai pencarian Top 3 [FR-05] [FR-06] dan penilaian wilayah [FR-09]. Catatan:
                               kualitas_udara CONTOH di sini kemudian DITIMPA DataNyataSeeder (PM2.5 satelit,
                               lihat udara_satelit.py), jadi kalimat "masih NILAI CONTOH" di atas sudah usang.
  - fitur/ekosistem.geojson     -> layer Ekosistem Mikro & Gaya Hidup [FR-03] (POI, RTH)
  - fitur/inklusivitas.geojson  -> layer Inklusivitas [FR-03] (titik ramah kursi roda, trotoar)
  - fitur/mobilitas.geojson     -> layer Mobilitas & Transit [FR-03] (rel, stasiun, halte, gerbang tol, rute BRT)
  - fitur/jaringan_tj.geojson   -> layer 'jaringan_tj' (bentuk rute TransJakarta) untuk graf transit
                                   CommuteController [FR-11]
  - fitur/ganjil_genap.geojson  -> ruas ganjil-genap DKI; dipakai CommuteController (hindari ganjil-genap) dan
                                   InspectController (fakta Detail Lokasi)

[ALUR] main():
  1. tarik_batas()        batas kelurahan BIG -> tabel staging PostGIS tarik.kel + tarik.jabodetabek (gabungan)
  2. tarik_ekosistem(), tarik_inklusivitas(), tarik_mobilitas()  -> daftar Feature Python (Overpass, API, GTFS)
  3. simpan_fitur()       muat ke staging PostGIS, buang yang di luar Jabodetabek (ST_Intersects), ekspor GeoJSON
  4. ganjil_genap()       Web Mercator -> lon/lat, gabung poligon per ruas di PostGIS
  5. ekspor_wilayah()     hitung atribut kelurahan (stasiun <= 1,2 km, RTH, POI) di PostGIS, tulis wilayah.geojson
  6. hapus skema staging `tarik`
PostGIS di sini hanya dipakai sebagai alat olah sementara (skema `tarik`), bukan tabel aplikasi.

Daftar bagian: [BAGIAN] Unduh & Overpass, [BAGIAN] Geometri Overpass, [BAGIAN] PostGIS staging,
[BAGIAN] Batas wilayah, [BAGIAN] Layer ekosistem/inklusivitas, [BAGIAN] Mobilitas & transit,
[BAGIAN] Ganjil-genap, [BAGIAN] Ekspor, [BAGIAN] main.
"""
import csv
import io
import json
import os
import subprocess
import sys
import time
import urllib.parse
import urllib.request
import zipfile

# psql dipanggil sebagai proses terpisah (subprocess), tanpa pustaka Python PostgreSQL. Kata sandi (bila ada)
# diambil psql dari PGPASSWORD / pgpass, tidak ditulis di skrip.
PSQL = os.environ.get('PSQL', r'C:\Program Files\PostgreSQL\17\bin\psql.exe')
DB = ['-h', '127.0.0.1', '-U', 'postgres', '-d', os.environ.get('DB_DATABASE', 'nalarruang')]
CACHE = 'storage/app/tarik'
KELUAR = 'data/geojson/demo'
UA = 'NalarRuang/0.1 (proyek mahasiswa IPB University)'
# [CADANGAN] Beberapa server Overpass dicoba berurutan oleh overpass() bila yang pertama gagal.
OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter']
COMMUTE = 'https://api.commute.shiorilabs.id'
BISKITA = 'https://cdn.opentransum.randspace0.com/transport-data/transpakuan.json'
GTFS_TJ = 'https://gtfs.transjakarta.co.id/files/file_gtfs.zip'
GANJIL_GENAP = 'https://www.arcgis.com/sharing/rest/content/items/8f3c0bd235e04479a829a76a9bfab548/data?f=json'
BIG_DESA = 'https://geoservices.big.go.id/rbi/rest/services/BATASWILAYAH/BATAS_DESAKEL_AR/MapServer/0/query'

# Nama kabupaten/kota di data BIG (WADMKK) -> nama kota yang dipakai aplikasi.
KOTA_BIG = {
    'Kota Administrasi Jakarta Pusat': 'Jakarta Pusat', 'Kota Administrasi Jakarta Utara': 'Jakarta Utara',
    'Kota Administrasi Jakarta Barat': 'Jakarta Barat', 'Kota Administrasi Jakarta Selatan': 'Jakarta Selatan',
    'Kota Administrasi Jakarta Timur': 'Jakarta Timur', 'Kota Bogor': 'Kota Bogor', 'Bogor': 'Kabupaten Bogor',
    'Kota Depok': 'Kota Depok', 'Kota Tangerang': 'Kota Tangerang', 'Tangerang': 'Kabupaten Tangerang',
    'Kota Tangerang Selatan': 'Kota Tangerang Selatan', 'Kota Bekasi': 'Kota Bekasi', 'Bekasi': 'Kabupaten Bekasi',
}

# Relasi OSM admin_level 5 di Jabodetabek -> nama kota yang dipakai aplikasi (QueryParser mengenali kata kuncinya).
WILAYAH = {
    7625977: 'Jakarta Pusat', 7626002: 'Jakarta Utara', 7626001: 'Jakarta Barat', 5802438: 'Jakarta Selatan', 5802441: 'Jakarta Timur',
    14745927: 'Kota Bogor', 14762112: 'Kabupaten Bogor', 14525364: 'Kota Depok',
    7641583: 'Kota Tangerang', 7641584: 'Kabupaten Tangerang', 7641582: 'Kota Tangerang Selatan',
    14509733: 'Kota Bekasi', 14765575: 'Kabupaten Bekasi',
}


# ---------------------------------------------------------------- unduh
# ===== [BAGIAN] Unduh & Overpass =====
def unduh(url, nama, data=None, timeout=300):
    """[DATA] Unduh `url` (POST bila `data` diisi) dan cache sebagai CACHE/`nama`; berkas cache tak kosong dipakai ulang.

    [CADANGAN] 4 percobaan dengan jeda 15, 30, 45, 60 detik; setelah itu RuntimeError. Nilai balik: bytes.
    """
    os.makedirs(CACHE, exist_ok=True)
    berkas = f'{CACHE}/{nama}'
    if os.path.exists(berkas) and os.path.getsize(berkas) > 0:
        return open(berkas, 'rb').read()
    for coba in range(4):
        try:
            req = urllib.request.Request(url, data=data, headers={'User-Agent': UA})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                isi = r.read()
            open(berkas, 'wb').write(isi)
            return isi
        except Exception as e:
            print(f'  ulang {nama} ({coba + 1}): {e}', flush=True)
            time.sleep(15 * (coba + 1))
    raise RuntimeError(f'Gagal mengunduh {nama}')


def overpass(q, nama):
    """Jalankan kueri Overpass QL `q`; kembalikan daftar elemen OSM. Hasil di-cache lewat unduh() sebagai `nama`.

    [CADANGAN] Bila satu server gagal, server berikutnya di OVERPASS dicoba.
    """
    kueri = f'[out:json][timeout:180];{q}'
    terakhir = None
    for ep in OVERPASS:
        try:
            isi = unduh(ep, nama, urllib.parse.urlencode({'data': kueri}).encode(), timeout=240)
            d = json.loads(isi)
            # Overpass bisa menjawab HTTP 200 tetapi berisi 'remark' error (mis. timeout); anggap gagal.
            if 'remark' in d and 'error' in d['remark'].lower():
                raise RuntimeError(d['remark'])
            return d['elements']
        except Exception as e:
            terakhir = e
            # Hapus cache yang rusak supaya server berikutnya benar-benar dikueri, bukan membaca cache lama.
            if os.path.exists(f'{CACHE}/{nama}'):
                os.remove(f'{CACHE}/{nama}')
            print(f'  {ep} gagal: {e}', flush=True)
    raise RuntimeError(f'Overpass gagal untuk {nama}: {terakhir}')


# Relasi yang "area"-nya belum dibuat di server Overpass (kueri area kosong/tidak lengkap): pakai kotak batas,
# lalu fitur di luar Jabodetabek dibuang di PostGIS.
TANPA_AREA = {14509733, 14765575, 7641584}


def kotak(rid):
    """Kotak batas relasi OSM `rid` sebagai teks 'selatan,barat,utara,timur' (format bbox Overpass)."""
    b = next(e for e in overpass(f'rel({rid});out geom;', f'batas_{rid}.json') if e['type'] == 'relation')['bounds']
    return f"{b['minlat']},{b['minlon']},{b['maxlat']},{b['maxlon']}"


def filter_wilayah(rid, q, var='j'):
    """Awalan kueri dan q yang dibatasi ke kabupaten/kota rid (area atau kotak batas).

    Nilai balik: (kueri, akhiran nama cache). Akhiran '_bbox' membedakan cache versi kotak dari versi area.
    """
    # [CADANGAN] Relasi tanpa area di server: ganti '(area.j)' dengan kotak batas relasi.
    if rid in TANPA_AREA:
        return q.replace(f'(area.{var})', f'({kotak(rid)})'), '_bbox'
    return f'rel({rid});map_to_area->.{var};' + q, ''


def per_wilayah(q, nama):
    """Jalankan kueri per kabupaten/kota agar tiap permintaan Overpass kecil; hasil digabung tanpa duplikat."""
    hasil, lihat = [], set()
    for rid in WILAYAH:
        kueri, akhiran = filter_wilayah(rid, q)
        for e in overpass(kueri, f'{nama}_{rid}{akhiran}.json'):
            k = (e['type'], e['id'])
            if k not in lihat:
                lihat.add(k)
                hasil.append(e)
    return hasil


def api(path):
    """[DATA] GET Commute Data API (COMMUTE + `path`), di-cache; kembalikan isi kunci 'data'."""
    nama = 'commute_' + path.strip('/').replace('/', '_') + '.json'
    return json.loads(unduh(COMMUTE + path, nama))['data']


# ---------------------------------------------------------------- geometri dari Overpass
# ===== [BAGIAN] Geometri Overpass =====
def garis_way(e):
    """Koordinat [[lon, lat], ...] way hasil `out geom` (dibulatkan 6 desimal)."""
    return [[round(p['lon'], 6), round(p['lat'], 6)] for p in e.get('geometry', [])]


def titik(e):
    """Titik [lon, lat] elemen: node langsung, way/relation dari 'center' (`out center`); None bila tak ada."""
    if e['type'] == 'node':
        return [round(e['lon'], 6), round(e['lat'], 6)]
    c = e.get('center')
    return [round(c['lon'], 6), round(c['lat'], 6)] if c else None


def fitur(geom, **prop):
    """Bungkus geometri + properti (layer_id, jenis, nama, sumber, atribut, ...) menjadi Feature GeoJSON.

    Bentuk properti ini sama dengan yang dibaca DemoPetaSeeder untuk kolom tabel fitur_peta.
    """
    return {'type': 'Feature', 'properties': prop, 'geometry': geom}


# ---------------------------------------------------------------- PostGIS
# ===== [BAGIAN] PostGIS staging (skema sementara `tarik`) =====
def psql(sql):
    """Jalankan teks SQL lewat psql (ON_ERROR_STOP: berhenti di galat pertama); kembalikan stdout tanpa format."""
    r = subprocess.run([PSQL, *DB, '-v', 'ON_ERROR_STOP=1', '-At', '-q'], input=sql, capture_output=True, text=True, encoding='utf8')
    if r.returncode != 0:
        raise RuntimeError(r.stderr)
    return r.stdout


def muat_tabel(tabel, baris):
    """Muat daftar dict ke tabel staging tarik.<tabel>(data jsonb) lewat \\copy."""
    berkas = os.path.abspath(f'{CACHE}/{tabel}.ndjson').replace(os.sep, '/')
    # Satu objek JSON per baris (NDJSON); satu baris = satu nilai jsonb.
    with open(berkas, 'w', encoding='utf8') as f:
        for b in baris:
            f.write(json.dumps(b, ensure_ascii=False) + '\n')
    # Trik \copy: FORMAT csv dengan QUOTE \x01 dan DELIMITER \x02 (karakter yang tak pernah muncul di JSON) supaya
    # tiap baris masuk utuh sebagai satu kolom tanpa perlu escape koma/kutip.
    psql(f"DROP TABLE IF EXISTS tarik.{tabel}; CREATE TABLE tarik.{tabel} (data jsonb);\n"
         f"\\copy tarik.{tabel}(data) FROM '{berkas}' WITH (FORMAT csv, QUOTE E'\\x01', DELIMITER E'\\x02')\n")


def ekspor(sql, keluar):
    """sql harus mengembalikan satu kolom: Feature GeoJSON (json) per baris.

    Efek samping: menulis FeatureCollection ke berkas `keluar` dan mencetak jumlah fitur + ukuran.
    """
    baris = [json.loads(l) for l in psql(sql).splitlines() if l.strip()]
    with open(keluar, 'w', encoding='utf8') as f:
        json.dump({'type': 'FeatureCollection', 'features': baris}, f, ensure_ascii=False, separators=(',', ':'))
    print(f'  {keluar}: {len(baris)} fitur, {os.path.getsize(keluar) // 1024} KB')


# ---------------------------------------------------------------- langkah
# ===== [BAGIAN] Batas wilayah =====
def tarik_batas():
    """Batas desa/kelurahan resmi BIG (kode Kemendagri), dikueri per kabupaten/kota lewat ArcGIS REST.

    Efek samping: membuat tabel staging tarik.kel (poligon kelurahan) dan tarik.jabodetabek (satu poligon gabungan)
    yang dipakai simpan_fitur() dan ekspor_wilayah().
    """
    print('Batas desa/kelurahan (BIG)...')
    baris = []
    for kk, kota in KOTA_BIG.items():
        mulai = 0
        # Paginasi ArcGIS 500 fitur per halaman; outSR=4326 = lon/lat WGS84; maxAllowableOffset menyederhanakan
        # tepi di server (0,00003 derajat ~3 m) agar berkas tidak terlalu besar.
        while True:
            q = urllib.parse.urlencode({
                'where': f"WADMKK = '{kk}' AND WADMPR IN ('Daerah Khusus Ibukota Jakarta', 'Jawa Barat', 'Banten')",
                'outFields': 'WADMKD,WADMKC,KDEPUM,TIPADM', 'outSR': 4326, 'maxAllowableOffset': 0.00003,
                'resultOffset': mulai, 'resultRecordCount': 500, 'orderByFields': 'OBJECTID', 'f': 'geojson',
            })
            d = json.loads(unduh(f'{BIG_DESA}?{q}', f'big_{kk.replace(" ", "_")}_{mulai}.json'))
            fitur_ = d.get('features', [])
            for f in fitur_:
                a_ = f['properties']
                if f.get('geometry'):
                    baris.append({'kode': a_.get('KDEPUM'), 'nama': a_.get('WADMKD'), 'kecamatan': a_.get('WADMKC'), 'kota': kota, 'g': f['geometry']})
            if len(fitur_) < 500:   # halaman tidak penuh = halaman terakhir
                break
            mulai += 500
        print(f'  {kota}: {sum(1 for x in baris if x["kota"] == kota)} desa/kelurahan', flush=True)
    muat_tabel('batas_mentah', baris)
    # [POSTGIS] Bangun poligon kelurahan EPSG:4326: ST_GeomFromGeoJSON + ST_SetSRID(4326), buang dimensi Z
    # (ST_Force2D), perbaiki geometri tak valid (ST_MakeValid), ambil bagian poligon saja (ST_CollectionExtract ..., 3)
    # dan jadikan MultiPolygon. Indeks GIST mempercepat ST_Intersects/ST_DWithin berikutnya.
    # tarik.jabodetabek = gabungan semua kelurahan, di-buffer 0,0005 derajat (~55 m) agar celah antarpoligon tertutup;
    # dipakai sebagai "pagar" Jabodetabek di simpan_fitur().
    psql("""
    DROP TABLE IF EXISTS tarik.kel;
    CREATE TABLE tarik.kel AS
      SELECT data->>'kode' AS kode, 'kelurahan' AS tingkat, data->>'nama' AS nama, data->>'kecamatan' AS kecamatan, data->>'kota' AS kota,
             ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(data->'g'), 4326))), 3)) AS geom
      FROM tarik.batas_mentah;
    DELETE FROM tarik.kel WHERE geom IS NULL OR ST_IsEmpty(geom);
    CREATE INDEX ON tarik.kel USING gist (geom);
    DROP TABLE IF EXISTS tarik.jabodetabek;
    CREATE TABLE tarik.jabodetabek AS SELECT ST_Union(ST_Buffer(geom, 0.0005)) AS geom FROM tarik.kel;
    """)
    print('  wilayah:', psql('SELECT count(*) FROM tarik.kel').strip())


def gtfs_tj():
    """(halte, akses) dari GTFS resmi TransJakarta: halte BRT induk + halte tanpa induk; akses = wheelchair_boarding 1."""
    z = zipfile.ZipFile(io.BytesIO(unduh(GTFS_TJ, 'gtfs_tj.zip')))
    stops = list(csv.DictReader(io.TextIOWrapper(z.open('stops.txt'), 'utf-8-sig')))
    halte, akses = [], []
    for s_ in stops:
        try:
            lon, lat = round(float(s_['stop_lon']), 6), round(float(s_['stop_lat']), 6)
        except ValueError:
            continue
        geom = {'type': 'Point', 'coordinates': [lon, lat]}
        # GTFS: location_type 1 = stasiun induk (halte BRT); 0/kosong tanpa parent_station = halte berdiri sendiri
        # (non-BRT). Peron anak (punya parent_station) tidak dijadikan halte agar tidak dobel.
        if s_.get('location_type') == '1' or (s_.get('location_type') in ('0', '') and not s_.get('parent_station')):
            halte.append(fitur(geom, layer_id='mobilitas', jenis='halte', nama=s_['stop_name'], sumber='GTFS TransJakarta',
                               atribut={'moda': 'transjakarta', 'gtfs': s_['stop_id'], 'brt': s_.get('location_type') == '1'}))
        # [FR-03] Inklusivitas: titik naik yang ramah kursi roda (wheelchair_boarding = 1), bukan stasiun induknya.
        if s_.get('wheelchair_boarding') == '1' and s_.get('location_type') != '1':
            akses.append(fitur(geom, layer_id='inklusivitas', jenis='akses', nama=f"Halte {s_['stop_name']}", sumber='GTFS TransJakarta',
                               atribut={'kategori': 'Halte ramah kursi roda'}))
    print(f'  GTFS TransJakarta: {len(halte)} halte, {len(akses)} titik ramah kursi roda', flush=True)
    return halte, akses


# ===== [BAGIAN] Layer ekosistem & inklusivitas =====
def tarik_ekosistem():
    """[FR-03] Layer Ekosistem Mikro & Gaya Hidup: POI (kafe, restoran, mal, perpustakaan) sebagai titik dan
    ruang terbuka hijau (RTH: taman, hutan, makam, dsb.) sebagai poligon, dari OSM per kabupaten/kota."""
    print('Ekosistem (OSM)...')
    poi = per_wilayah('(nwr(area.j)["amenity"~"^(cafe|restaurant|fast_food)$"];nwr(area.j)["shop"="mall"];);out center tags;', 'poi')
    poi += per_wilayah('nwr(area.j)["amenity"="library"];out center tags;', 'perpustakaan')
    rth = per_wilayah('(way(area.j)["leisure"~"^(park|garden|golf_course|recreation_ground)$"];way(area.j)["landuse"~"^(forest|cemetery|recreation_ground|village_green)$"];);out geom tags;', 'rth')
    kat = {'cafe': 'Kafe', 'restaurant': 'Restoran', 'fast_food': 'Makanan cepat saji', 'library': 'Perpustakaan'}
    hasil = []
    for e in poi:
        p = titik(e)
        if not p:
            continue
        t = e.get('tags', {})
        hasil.append(fitur({'type': 'Point', 'coordinates': p}, layer_id='ekosistem', jenis='poi', nama=t.get('name'), sumber='OSM',
                           atribut={'kategori': 'Mal' if t.get('shop') == 'mall' else kat.get(t.get('amenity'), 'Tempat makan')}))
    for e in rth:
        g = garis_way(e)
        # Hanya way tertutup (>= 4 titik, awal = akhir) yang sah sebagai cincin poligon; relasi multipolygon tidak diambil.
        if len(g) < 4 or g[0] != g[-1]:
            continue
        t = e.get('tags', {})
        hasil.append(fitur({'type': 'Polygon', 'coordinates': [g]}, layer_id='ekosistem', jenis='rth', nama=t.get('name'), sumber='OSM',
                           atribut={'kategori': t.get('leisure') or t.get('landuse')}))
    return hasil


def tarik_inklusivitas():
    """[FR-03] Layer Inklusivitas: tempat wheelchair=yes (titik), trotoar footway=sidewalk (garis) dari OSM,
    ditambah halte TransJakarta ramah kursi roda dari GTFS (gtfs_tj()[1])."""
    print('Inklusivitas (OSM)...')
    akses = per_wilayah('nwr(area.j)["wheelchair"="yes"];out center tags;', 'akses')
    trotoar = per_wilayah('way(area.j)["footway"="sidewalk"];out geom tags;', 'trotoar')
    hasil = []
    for e in akses:
        p = titik(e)
        if p:
            hasil.append(fitur({'type': 'Point', 'coordinates': p}, layer_id='inklusivitas', jenis='akses', nama=e.get('tags', {}).get('name'), sumber='OSM', atribut={}))
    for e in trotoar:
        g = garis_way(e)
        if len(g) >= 2:
            hasil.append(fitur({'type': 'LineString', 'coordinates': g}, layer_id='inklusivitas', jenis='trotoar', nama=e.get('tags', {}).get('name'), sumber='OSM', atribut={}))
    return hasil + gtfs_tj()[1]


# ===== [BAGIAN] Mobilitas & transit =====
def lin_krl(nama):
    """Kode lin KRL dari nama relasi rute OSM (cocok kata kunci pertama di daftar); 'lain' bila tak dikenali.

    Kode lin dipakai untuk warna garis per lintas di peta.
    """
    n = nama.lower()
    for kunci, lin in [('rangkas', 'rangkas'), ('bogor', 'bogor'), ('nambo', 'bogor'), ('cikarang', 'cikarang'), ('bekasi', 'cikarang'),
                       ('tangerang', 'tangerang'), ('priok', 'priok'), ('priuk', 'priok'), ('soekarno', 'bandara'), ('bandara', 'bandara')]:
        if kunci in n:
            return lin
    return 'lain'


# Lin KRL Rangkasbitung melewati batas Jabodetabek (Maja-Citeras-Rangkasbitung di Kab. Lebak): diambil utuh.
KOTAK_RANGKAS = '-6.45,106.20,-6.25,106.43'
UJUNG_MRT_LAT = -6.2900  # selatan stasiun Lebak Bulus = rel depo, tidak digambar


def lin_lrt(nama):
    """LRT Jakarta, LRT Jabodebek (Bekasi/Cibubur), Kalayang: warna berbeda di peta (T-030)."""
    n = nama.lower()
    if 'kalayang' in n or 'skytrain' in n:
        return 'kalayang'
    if 'bekasi' in n or 'jatimulya' in n:
        return 'lrt-bekasi'
    if 'cibubur' in n or 'harjamukti' in n:
        return 'lrt-cibubur'
    return 'lrt-jakarta'


def rute_brt():
    """Satu bentuk rute (terpanjang) per koridor BRT TransJakarta dari GTFS, dengan warna resmi koridor (T-030)."""
    terpanjang = {}
    for f in jaringan_tj():
        a = f['properties']['atribut']
        if a.get('kategori') != 'BRT':
            continue
        # "Terpanjang" diukur dari jumlah titik bentuk, bukan panjang meter: pendekatan cepat untuk varian rute terlengkap.
        n = len(f['geometry']['coordinates'])
        if n > terpanjang.get(a['koridor'], (0, None))[0]:
            terpanjang[a['koridor']] = (n, f)
    hasil = []
    for koridor, (_, f) in sorted(terpanjang.items()):
        hasil.append(fitur(f['geometry'], layer_id='mobilitas', jenis='brt', nama=f['properties']['nama'], sumber='GTFS TransJakarta',
                           atribut={'koridor': koridor, 'warna': f['properties']['atribut']['warna'].lower()}))
    print(f'  rute BRT TransJakarta: {len(hasil)} koridor', flush=True)
    return hasil


def tarik_mobilitas():
    """[FR-03] Layer Mobilitas & Transit. Isi: garis rel KRL/MRT/LRT (OSM, lin dari relasi rute), stasiun dan halte
    TransJakarta (Commute Data API), halte TransJakarta lain (GTFS), halte Biskita, gerbang tol (OSM), rute BRT (GTFS).
    Stasiun/halte/rel ini juga dipakai skor persona Commuter/Driver [FR-09] dan graf transit [FR-11]."""
    print('Mobilitas (OSM + Commute Data API + Biskita)...')
    rute = per_wilayah('rel(area.j)["route"~"^(train|subway|light_rail|monorail)$"];out body;', 'rel_rute')
    rel_ways = per_wilayah('way(area.j)["railway"~"^(rail|subway|light_rail|monorail)$"];out geom tags;', 'rel_ways')
    tol = per_wilayah('node(area.j)["barrier"="toll_booth"];out;', 'tol')

    # Way -> jenis/lin dari relasi rute KRL, MRT, LRT (rel jarak jauh/barang tidak diambil).
    info = {}
    for r in rute:
        t = r.get('tags', {})
        teks = ' '.join(str(t.get(k, '')) for k in ('name', 'network', 'operator', 'ref')).lower()
        if any(k in teks for k in ('walahar', 'jatiluhur', 'purwakarta')):
            continue  # kereta lokal Cikarang-Purwakarta, bukan KRL Jabodetabek
        if t.get('route') == 'subway' or 'mrt' in teks:
            jenis, lin = 'mrt', 'mrt'
        elif t.get('route') in ('light_rail', 'monorail') or 'lrt' in teks:
            jenis, lin = 'lrt', lin_lrt(t.get('name', '') + ' ' + t.get('network', ''))
        elif any(k in teks for k in ('commuter', 'krl', 'kci', 'commuterline')):
            jenis, lin = 'krl', lin_krl(t.get('name', ''))
        else:
            continue
        for m in r.get('members', []):
            if m['type'] == 'way':
                lama = info.get(m['ref'])
                # Ruas bersama: utamakan lin bernama dibanding "lain".
                if not lama or (lama[1] == 'lain' and lin != 'lain'):
                    info[m['ref']] = (jenis, lin, t.get('name'))
    hasil = []
    for e in rel_ways:
        if e['id'] not in info or e.get('tags', {}).get('railway') in ('platform', 'station', 'halt', 'stop'):
            continue
        jenis, lin, nama = info[e['id']]
        g = garis_way(e)
        if jenis == 'mrt':
            # Buang titik rel MRT di selatan Lebak Bulus (lintang < UJUNG_MRT_LAT = rel ke depo).
            g = [c for c in g if c[1] >= UJUNG_MRT_LAT]
        if len(g) >= 2:
            hasil.append(fitur({'type': 'LineString', 'coordinates': g}, layer_id='mobilitas', jenis=jenis, nama=nama, sumber='OSM',
                               **({'luar_jabodetabek': True} if lin == 'rangkas' else {}), atribut={'lin': lin}))
    sudah = {e['id'] for e in rel_ways}
    # Ruas lin Rangkasbitung di luar Jabodetabek diambil dari kotak KOTAK_RANGKAS; ditandai luar_jabodetabek agar
    # tidak dibuang oleh saringan ST_Intersects di simpan_fitur().
    rangkas = overpass(f'rel["route"="train"]["name"~"Rangkasbitung"]["name"~"Tanah Abang"]({KOTAK_RANGKAS});way(r)({KOTAK_RANGKAS});out geom tags;', 'rel_rangkas2.json')
    for e in rangkas:
        if e['id'] in sudah or e.get('tags', {}).get('railway') != 'rail':
            continue
        g = garis_way(e)
        if len(g) >= 2:
            hasil.append(fitur({'type': 'LineString', 'coordinates': g}, layer_id='mobilitas', jenis='krl', nama='Lin Rangkasbitung',
                               sumber='OSM', luar_jabodetabek=True, atribut={'lin': 'rangkas'}))

    # Stasiun dan halte resmi dari Commute Data API.
    lin_nama = {}
    for op in api('/operators'):
        for l in op.get('lines', []):
            lin_nama[f"{op['code']}:{l['lineCode']}"] = l['name']
    moda = {'KCI': 'krl', 'MRTJ': 'mrt', 'LRTJ': 'lrt', 'LRTJBDB': 'lrt'}
    for s in api('/stations'):
        if s.get('latitude') is None:
            continue
        geom = {'type': 'Point', 'coordinates': [s['longitude'], s['latitude']]}
        atr = {'kode': s['id'], 'operator': s['operator'], 'lin': [lin_nama.get(x, x) for x in s.get('lines', [])]}
        luar = s['operator'] == 'KCI' and s['name'] in ('Cikoya', 'Maja', 'Citeras', 'Rangkasbitung')
        if s['operator'] in moda:
            hasil.append(fitur(geom, layer_id='mobilitas', jenis='stasiun', **({'luar_jabodetabek': True} if luar else {}), nama=s['name'], sumber='Commute Data Platform (ODbL)', atribut={**atr, 'moda': moda[s['operator']]}))
        elif s['operator'] == 'TJ':
            hasil.append(fitur(geom, layer_id='mobilitas', jenis='halte', nama=s['name'], sumber='Commute Data Platform (ODbL)', atribut={**atr, 'moda': 'transjakarta', 'brt': True}))

    # Halte TransJakarta lain dari GTFS; lewati yang < 80 m dari halte Commute Data API agar tidak dobel.
    # [RUMUS] Uji "dekat" memakai kotak +-0,0008 derajat per sumbu (~89 m lintang, ~88 m bujur di lintang Jakarta),
    # bukan jarak sebenarnya; cukup untuk membuang halte ganda.
    resmi = [f['geometry']['coordinates'] for f in hasil if f['properties']['jenis'] == 'halte']
    dekat = lambda p: any(abs(p[0] - q[0]) < 0.0008 and abs(p[1] - q[1]) < 0.0008 for q in resmi)
    hasil += [h for h in gtfs_tj()[0] if not dekat(h['geometry']['coordinates'])]

    # Halte Biskita Trans Pakuan (Bogor).
    # [CADANGAN] Bila sumber opentransum gagal, halte Biskita dilewati tanpa menggagalkan seluruh tarikan.
    try:
        bk = json.loads(unduh(BISKITA, 'biskita.json'))
        hasil += halte_biskita(bk)
    except Exception as e:
        print('  Biskita dilewati:', e)

    for e in tol:
        hasil.append(fitur({'type': 'Point', 'coordinates': titik(e)}, layer_id='mobilitas', jenis='tol', nama=e.get('tags', {}).get('name'), sumber='OSM', atribut={}))
    hasil += rute_brt()
    return hasil


def halte_biskita(d):
    """Format JSON opentransum belum terdokumentasi: cari objek berkoordinat secara rekursif."""
    hasil, lihat = [], set()

    def jelajah(o, rute=None):
        """Telusuri dict/list bersarang; setiap dict yang punya lat, lon, dan nama dianggap satu halte."""
        if isinstance(o, dict):
            lat = o.get('lat', o.get('latitude'))
            lon = o.get('lng', o.get('lon', o.get('longitude')))
            nama = o.get('name') or o.get('nama') or o.get('stop_name')
            if isinstance(lat, (int, float)) and isinstance(lon, (int, float)) and nama:
                # Dedup per koordinat (5 desimal ~1 m); kotak lintang/bujur membatasi ke sekitar Bogor.
                kunci = (round(lat, 5), round(lon, 5))
                if kunci not in lihat and -6.8 < lat < -6.4 and 106.6 < lon < 107.0:
                    lihat.add(kunci)
                    hasil.append(fitur({'type': 'Point', 'coordinates': [round(lon, 6), round(lat, 6)]}, layer_id='mobilitas', jenis='halte', nama=nama,
                                       sumber='opentransum (Biskita Trans Pakuan)', atribut={'moda': 'biskita'}))
            for v in o.values():
                jelajah(v)
        elif isinstance(o, list):
            for v in o:
                jelajah(v)

    jelajah(d)
    print(f'  halte Biskita: {len(hasil)}')
    return hasil


def jaringan_tj():
    """Bentuk rute GTFS TransJakarta per koridor (route_short_name = kode lin Commute Data API, mis. 13B).

    Nilai balik: daftar Feature LineString layer 'jaringan_tj' (satu per shape_id). Dipakai rute_brt() dan main().
    """
    z = zipfile.ZipFile(io.BytesIO(unduh(GTFS_TJ, 'gtfs_tj.zip')))
    baca = lambda f: csv.DictReader(io.TextIOWrapper(z.open(f), 'utf-8-sig'))
    # Rantai GTFS: shapes.txt (titik) --shape_id--> trips.txt --route_id--> routes.txt (nama, kode koridor, warna).
    rute = {r['route_id']: r for r in baca('routes.txt')}
    bentuk_rute = {t['shape_id']: rute.get(t['route_id']) for t in baca('trips.txt')}
    titik = {}
    for r in baca('shapes.txt'):
        titik.setdefault(r['shape_id'], []).append((int(r['shape_pt_sequence']), float(r['shape_pt_lon']), float(r['shape_pt_lat'])))
    hasil = []
    for sid, pts in titik.items():
        r = bentuk_rute.get(sid)
        if not r or len(pts) < 2:
            continue
        pts.sort()   # urutkan menurut shape_pt_sequence (elemen pertama tuple)
        hasil.append(fitur({'type': 'LineString', 'coordinates': [[round(x, 6), round(y, 6)] for _, x, y in pts]},
                           layer_id='jaringan_tj', jenis='rute_tj', nama=r['route_long_name'], sumber='GTFS TransJakarta',
                           atribut={'koridor': r['route_short_name'], 'kategori': r['route_desc'], 'warna': '#' + (r.get('route_color') or '0f1b3d')}))
    print(f'  jaringan TransJakarta: {len(hasil)} bentuk rute', flush=True)
    return hasil


# ===== [BAGIAN] Ganjil-genap =====
# Nama ruas di webmap (tak seragam) -> nama baku. Ruas yang tidak ada di sini (mis. Matraman Raya) tidak lagi berlaku.
RUAS_GG = {
    'FATMAWATI': 'Jl. RS Fatmawati', 'GAJAH MADA': 'Jl. Gajah Mada', 'GATOT SUB': 'Jl. Jend. Gatot Subroto',
    'GUNUNG SAHARI': 'Jl. Gunung Sahari', 'RASUNA SAID': 'Jl. HR Rasuna Said', 'HAYAM WURUK': 'Jl. Hayam Wuruk',
    'AHMAD YANI': 'Jl. Jend. Ahmad Yani', 'PANJAITAN': 'Jl. DI Panjaitan', 'PANDJAITAN': 'Jl. DI Panjaitan',
    'SUDIRMAN': 'Jl. Jend. Sudirman', 'KRAMAT RAYA': 'Jl. Kramat Raya', 'KYAI CARINGIN': 'Jl. Kyai Caringin',
    'PARMAN': 'Jl. Letjen S. Parman', 'HARYONO': 'Jl. MT Haryono', 'MAJAPAHIT': 'Jl. Majapahit',
    'MEDAN MERDEKA BARAT': 'Jl. Medan Merdeka Barat', 'THAMRIN': 'Jl. MH Thamrin', 'PANGLIMA POLIM': 'Jl. Panglima Polim',
    'SENEN': 'Jl. Senen Raya', 'PRAMUKA': 'Jl. Pramuka', 'SALEMBA': 'Jl. Salemba Raya',
    'SISINGAMANGARAJA': 'Jl. Sisingamangaraja', 'SURYO PRANOTO': 'Jl. Suryopranoto', 'TOMANG RAYA': 'Jl. Tomang Raya',
}


def ganjil_genap():
    """Poligon badan jalan ganjil-genap (Web Mercator di webmap) -> satu MultiPolygon per ruas, layer mobilitas."""
    import math
    d = json.loads(unduh(GANJIL_GENAP, 'ganjil_genap.json'))
    lapis = d['operationalLayers'][0]['featureCollection']['layers'][0]
    # [RUMUS] Web Mercator (EPSG:3857, meter) -> lon/lat (EPSG:4326, derajat), R = jari-jari bumi 6.378.137 m:
    #   lon = x / R x 180/pi ;  lat = (2 x atan(exp(y / R)) - pi/2) x 180/pi
    r = 6378137
    ll = lambda x, y: [round(x / r * 180 / math.pi, 7), round((2 * math.atan(math.exp(y / r)) - math.pi / 2) * 180 / math.pi, 7)]
    baris = []
    for f in lapis['featureSet']['features']:
        # Pakai nama baku pertama yang kata kuncinya muncul di atribut NAMA; ruas tak dikenal (sudah tidak berlaku) dibuang.
        nama = next((v for k, v in RUAS_GG.items() if k in (f['attributes'].get('NAMA') or '').upper()), None)
        if nama:
            baris.append({'nama': nama, 'geometry': {'type': 'Polygon', 'coordinates': [[ll(*p) for p in c] for c in f['geometry']['rings']]}})
    muat_tabel('gg', baris)
    # [POSTGIS] Per nama ruas: perbaiki tiap poligon (ST_MakeValid), satukan (ST_Union, GROUP BY nama), sederhanakan
    # dengan toleransi 0,00001 derajat (~1 m, ST_Simplify), jadikan MultiPolygon, keluarkan GeoJSON 6 desimal.
    ekspor("""
      SELECT json_build_object('type','Feature','properties', json_build_object('layer_id','mobilitas','jenis','ganjil_genap','nama', nama,
               'sumber','Dishub DKI (webmap ArcGIS Ruas Ganjil Genap)','atribut', json_build_object('aturan','Pergub DKI 88/2019')),
             'geometry', ST_AsGeoJSON(ST_Multi(ST_Simplify(ST_Union(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(data->'geometry'), 4326))), 0.00001)), 6)::json)
      FROM (SELECT data->>'nama' AS nama, data FROM tarik.gg) x GROUP BY nama ORDER BY nama;
    """, f'{KELUAR}/fitur/ganjil_genap.geojson')


# ===== [BAGIAN] Ekspor =====
def simpan_fitur(nama, daftar, sederhana=None):
    """Muat ke staging, buang yang di luar Jabodetabek, lalu ekspor.

    `sederhana`: toleransi ST_Simplify dalam derajat (None = tanpa penyederhanaan). Keluaran: fitur/<nama>.geojson.
    Tabel staging tarik.f_<nama> juga dibaca ulang oleh ekspor_wilayah().
    """
    muat_tabel(f'f_{nama}', daftar)
    # [POSTGIS] Fitur dipertahankan bila geometrinya valid DAN beririsan dengan poligon Jabodetabek (ST_Intersects,
    # EPSG:4326), atau bila ditandai luar_jabodetabek (mis. lin Rangkasbitung).
    ekspor(f"""
      SELECT json_build_object('type','Feature','properties', f.data->'properties','geometry', ST_AsGeoJSON({f'ST_Simplify(g.geom, {sederhana})' if sederhana else 'g.geom'}, 6)::json)
      FROM tarik.f_{nama} f
      CROSS JOIN LATERAL (SELECT ST_SetSRID(ST_GeomFromGeoJSON(f.data->'geometry'), 4326) AS geom) g
      WHERE ST_IsValid(g.geom) AND (ST_Intersects(g.geom, (SELECT geom FROM tarik.jabodetabek))
                                    OR (f.data->'properties'->>'luar_jabodetabek')::boolean IS TRUE);
    """, f'{KELUAR}/fitur/{nama}.geojson')


def ekspor_wilayah():
    """Kelurahan + atribut turunan. kualitas_udara = CONTOH (deterministik, menunggu IQAir)."""
    print('Wilayah...')
    # [POSTGIS] Tabel geometri siap-kueri dari staging ekosistem & mobilitas: ST_MakeValid lalu ST_CollectionExtract
    # sesuai tipe (1 titik, 2 garis, 3 poligon), plus indeks GIST untuk ST_DWithin / ST_Intersects di bawah.
    for t in ('ekosistem', 'mobilitas'):
        psql(f"""DROP TABLE IF EXISTS tarik.g_{t}; CREATE TABLE tarik.g_{t} AS
                 SELECT data->'properties'->>'jenis' AS jenis, data->'properties'->'atribut'->>'moda' AS moda,
                        ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(data->'geometry'), 4326)), CASE data->'geometry'->>'type' WHEN 'Point' THEN 1 WHEN 'LineString' THEN 2 ELSE 3 END) AS geom
                 FROM tarik.f_{t};
                 CREATE INDEX ON tarik.g_{t} USING gist (geom);""")
    # [POSTGIS] Atribut per kelurahan k:
    #   stasiun     = jumlah stasiun <= 1200 m dari poligon (ST_DWithin pada geography -> satuan METER)
    #   rth, poi    = jumlah RTH/POI yang beririsan dengan poligon (ST_Intersects, geometry 4326)
    #   porsi_hijau = luas irisan RTH / luas kelurahan (ST_Area pada derajat^2; satuannya saling meniadakan -> rasio)
    # [RUMUS] tipe_kawasan (urutan prioritas): ada stasiun -> 'Permukiman dekat stasiun'; porsi_hijau > 8% ->
    #   'Kawasan hijau'; poi >= 15 -> 'Pusat aktivitas'; selain itu 'Permukiman'.
    # [RUMUS] kualitas_udara CONTOH: skor = (md5(nama||kota) mod 100) + 25 bila Jakarta - porsi_hijau x 150;
    #   < 30 sehat, < 80 kurang_sehat, < 118 tidak_sehat, selain itu berbahaya. Deterministik tetapi BUKAN data nyata;
    #   ditimpa PM2.5 satelit oleh DataNyataSeeder.
    ekspor("""
      WITH h AS (
        SELECT k.*,
          (SELECT count(*) FROM tarik.g_mobilitas m WHERE m.jenis = 'stasiun' AND ST_DWithin(m.geom::geography, k.geom::geography, 1200)) AS stasiun,
          (SELECT count(*) FROM tarik.g_ekosistem e WHERE e.jenis = 'rth' AND ST_Intersects(e.geom, k.geom)) AS rth,
          (SELECT count(*) FROM tarik.g_ekosistem e WHERE e.jenis = 'poi' AND ST_Intersects(e.geom, k.geom)) AS poi,
          (SELECT coalesce(sum(ST_Area(ST_Intersection(e.geom, k.geom))), 0) FROM tarik.g_ekosistem e WHERE e.jenis = 'rth' AND ST_Intersects(e.geom, k.geom)) / nullif(ST_Area(k.geom), 0) AS porsi_hijau
        FROM tarik.kel k
      )
      SELECT json_build_object('type','Feature','properties', json_build_object(
          'nama', nama, 'kecamatan', kecamatan, 'kota', kota,
          'tipe_kawasan', CASE WHEN stasiun > 0 THEN 'Permukiman dekat stasiun' WHEN porsi_hijau > 0.08 THEN 'Kawasan hijau' WHEN poi >= 15 THEN 'Pusat aktivitas' ELSE 'Permukiman' END,
          'kualitas_udara', CASE
              WHEN (('x' || substr(md5(nama || kota), 1, 4))::bit(16)::int % 100) + (CASE WHEN kota LIKE 'Jakarta%' THEN 25 ELSE 0 END) - (porsi_hijau * 150)::int < 30 THEN 'sehat'
              WHEN (('x' || substr(md5(nama || kota), 1, 4))::bit(16)::int % 100) + (CASE WHEN kota LIKE 'Jakarta%' THEN 25 ELSE 0 END) - (porsi_hijau * 150)::int < 80 THEN 'kurang_sehat'
              WHEN (('x' || substr(md5(nama || kota), 1, 4))::bit(16)::int % 100) + (CASE WHEN kota LIKE 'Jakarta%' THEN 25 ELSE 0 END) - (porsi_hijau * 150)::int < 118 THEN 'tidak_sehat'
              ELSE 'berbahaya' END,
          'atribut', json_build_object('sumber_batas', 'BIG', 'kode_kemendagri', kode, 'tingkat', tingkat, 'kualitas_udara', 'contoh', 'stasiun', stasiun, 'rth', rth, 'poi', poi)),
        'geometry', ST_AsGeoJSON(geom, 6)::json)
      FROM h ORDER BY kota, kecamatan, nama;
    """, f'{KELUAR}/wilayah.geojson')


# ===== [BAGIAN] main =====
def main():
    """[ALUR] Urutan lengkap tarikan (lihat kepala berkas). Urutan penting: tarik_batas() harus pertama karena
    simpan_fitur() butuh tarik.jabodetabek, dan ekspor_wilayah() butuh tarik.f_ekosistem/f_mobilitas."""
    os.makedirs(CACHE, exist_ok=True)
    psql('CREATE SCHEMA IF NOT EXISTS tarik;')
    tarik_batas()
    ekosistem = tarik_ekosistem()
    inklusivitas = tarik_inklusivitas()
    mobilitas = tarik_mobilitas()
    simpan_fitur('ekosistem', ekosistem)
    simpan_fitur('inklusivitas', inklusivitas)
    simpan_fitur('mobilitas', mobilitas)
    simpan_fitur('jaringan_tj', jaringan_tj(), sederhana=0.00002)
    ganjil_genap()
    ekspor_wilayah()
    psql('DROP SCHEMA tarik CASCADE;')
    print('Selesai. Muat ke basis data: php artisan db:seed --class=DemoPetaSeeder --force')


if __name__ == '__main__':
    # Mode cepat: hanya membangun ulang ganjil_genap.geojson (tidak butuh batas wilayah).
    if sys.argv[1:] == ['ganjil_genap']:
        os.makedirs(CACHE, exist_ok=True)
        psql('CREATE SCHEMA IF NOT EXISTS tarik;')
        ganjil_genap()
        sys.exit(0)
    sys.exit(main())
