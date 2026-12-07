<?php

namespace App\Services;

/**
 * Pengurai encoded polyline (format Google; Valhalla memakai presisi 6).
 * Logika murni, bisa dites tanpa HTTP.
 *
 * [FR-11] Peran dalam sistem: Valhalla mengembalikan bentuk rute sebagai teks terkompresi (`shape`).
 * CommuteController::dariTripValhalla dan ::palangGanjilGenap memanggil Polyline::decode untuk mengubahnya
 * jadi daftar koordinat [lng, lat]. Di dariTripValhalla hasilnya dikirim ke frontend sebagai GeoJSON LineString
 * (garis rute di peta); di palangGanjilGenap dipakai untuk mencari titik tengah tiap ruas jalan.
 * Dites di tests/Unit/PolylineTest.php.
 */
class Polyline
{
    /**
     * Ubah teks polyline terkodekan menjadi daftar titik.
     *
     * Cara kerja format Google polyline: tiap titik disimpan sebagai SELISIH (delta) lat dan lng terhadap titik
     * sebelumnya, dikali 10^presisi lalu dipecah per 5 bit; tiap potongan 5 bit ditambah 63 agar jadi karakter ASCII
     * yang bisa dicetak. Bit 0x20 menandai "masih ada potongan berikutnya".
     *
     * @param  string  $teks  polyline terkodekan (mis. leg.shape dari Valhalla)
     * @param  int  $presisi  jumlah digit desimal: 6 untuk Valhalla, 5 untuk format Google asli
     * @return list<array{0: float, 1: float}> koordinat [lng, lat] siap GeoJSON
     */
    public static function decode(string $teks, int $presisi = 6): array
    {
        // [RUMUS] Nilai bulat dibagi faktor ini untuk kembali ke derajat (presisi 6 -> 1e6).
        $faktor = 10 ** $presisi;
        $hasil = [];
        $i = 0;
        $panjang = strlen($teks);
        // Akumulator: karena yang disimpan delta, lat/lng berjalan dijumlahkan terus.
        $lat = 0;
        $lng = 0;

        while ($i < $panjang) {
            // Urutan di format polyline: lat dulu, baru lng.
            foreach (['lat', 'lng'] as $sumbu) {
                $geser = 0;
                $nilai = 0;
                // Baca potongan 5 bit sampai bit lanjutan (0x20) mati.
                do {
                    $b = ord($teks[$i++]) - 63;
                    $nilai |= ($b & 0x1F) << $geser;
                    $geser += 5;
                } while ($b >= 0x20 && $i < $panjang);
                // Bit terendah = tanda: 1 berarti negatif (zig-zag encoding), lalu dibalik dengan ~.
                $delta = ($nilai & 1) ? ~($nilai >> 1) : ($nilai >> 1);
                // Variabel variabel: $$sumbu menunjuk ke $lat atau $lng sesuai putaran.
                $$sumbu += $delta;
            }
            // Dibalik jadi [lng, lat] karena GeoJSON memakai urutan x (bujur), y (lintang).
            $hasil[] = [round($lng / $faktor, $presisi), round($lat / $faktor, $presisi)];
        }

        return $hasil;
    }
}
