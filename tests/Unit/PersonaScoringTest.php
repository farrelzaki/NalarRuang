<?php

namespace Tests\Unit;

use App\Services\PersonaScoring;
use PHPUnit\Framework\TestCase;

class PersonaScoringTest extends TestCase
{
    private PersonaScoring $skor;

    protected function setUp(): void
    {
        $this->skor = new PersonaScoring();
    }

    public function test_bintang_dari_jarak_mengikuti_ambang_15_minute_city(): void
    {
        $this->assertSame(3, $this->skor->bintangJarak(1000));
        $this->assertSame(3, $this->skor->bintangJarak(1200));
        $this->assertSame(2, $this->skor->bintangJarak(2000));
        $this->assertSame(1, $this->skor->bintangJarak(4000));
        $this->assertSame(0, $this->skor->bintangJarak(6000));
        $this->assertNull($this->skor->bintangJarak(null));
    }

    public function test_zen_dari_kualitas_udara_dikurangi_jarak_rth(): void
    {
        $this->assertSame(3, $this->skor->bintangZen('sehat', 800));
        $this->assertSame(1, $this->skor->bintangZen('kurang_sehat', 3000));
        $this->assertSame(1, $this->skor->bintangZen('sehat', null));
        $this->assertSame(0, $this->skor->bintangZen('tidak_sehat', 6000));
        $this->assertNull($this->skor->bintangZen(null, 500));
    }

    public function test_wilayah_cocok_bila_ada_fasilitas_utama(): void
    {
        $this->assertTrue($this->skor->cocokWilayah('commuter', 0), 'Fasilitas di dalam wilayah.');
        $this->assertTrue($this->skor->cocokWilayah('driver', 2500), 'Tepat 2,5 km dari batas masih cocok.');
        $this->assertFalse($this->skor->cocokWilayah('driver', 2501));
        $this->assertFalse($this->skor->cocokWilayah('social_vibe', null));
        $this->assertTrue($this->skor->cocokWilayah('zen', 800, 'kurang_sehat'));
        $this->assertFalse($this->skor->cocokWilayah('zen', 0, 'tidak_sehat'));
    }

    public function test_kalimat_kesimpulan(): void
    {
        $this->assertSame('Buat gaya hidup Commuter: Sangat mendukung aktivitasmu!', $this->skor->kesimpulanTitik('commuter', 3));
        $this->assertSame('Belum cocok untuk gaya hidup Zen.', $this->skor->kesimpulanWilayah('zen', false));
        $this->assertSame(
            'Buat gaya hidup Commuter: Cukup mendukung aktivitasmu karena terdapat Stasiun Tanjung Barat yang berjarak 2,0 km dari lokasi.',
            $this->skor->kesimpulanTitik('commuter', 2, ['nama' => 'Tanjung Barat', 'meter' => 2000]),
        );
        $this->assertSame(
            'Buat gaya hidup Driver: Mungkin kurang optimal karena gerbang tol terdekat (Cibubur) berjarak 4,2 km dari lokasi. Pertimbangkan lokasi lain.',
            $this->skor->kesimpulanTitik('driver', 1, ['nama' => 'Cibubur', 'meter' => 4210]),
        );
        $this->assertStringContainsString('area bahaya banjir kelas tinggi',
            $this->skor->kesimpulanTitik('zen', 2, ['nama' => '', 'meter' => 300, 'kualitas_udara' => 'sehat', 'banjir' => 'tinggi']));
    }

    public function test_subpreferensi_bawaan_dan_pilihan(): void
    {
        $sub = PersonaScoring::subTerpilih(['family.sd', 'family.masjid', 'family.tidak_ada', 'zen.taman', 'hantu.x']);
        $this->assertSame(['sd', 'masjid'], $sub['family']);
        $this->assertSame(['taman'], $sub['zen']);
        $this->assertSame(PersonaScoring::SUB_BAWAAN['commuter'], $sub['commuter'], 'Persona tanpa sub[] memakai bawaan.');
        $this->assertTrue(PersonaScoring::caraLama('commuter', $sub['commuter']));
        $this->assertFalse(PersonaScoring::caraLama('zen', $sub['zen']), 'Subpreferensi berbeda dari bawaan dihitung ulang.');
        $this->assertFalse(PersonaScoring::caraLama('family', PersonaScoring::SUB_BAWAAN['family']), 'Persona baru selalu dihitung dengan subpreferensi.');
    }

    public function test_banjir_bukan_subpreferensi_zen(): void
    {
        // Keputusan PM 6 Des 2026: banjir hanya risiko, tidak ikut skor Zen. Kunci lama dari sesi/tautan lama diabaikan.
        $this->assertArrayNotHasKey('bebas_banjir', PersonaScoring::SUB['zen']);
        $sub = PersonaScoring::subTerpilih(['zen.bebas_banjir']);
        $this->assertSame(PersonaScoring::SUB_BAWAAN['zen'], $sub['zen']);
    }

    public function test_item_satu_grup_digabung_dan_item_khusus_tidak_jadi_jarak(): void
    {
        $grup = PersonaScoring::grupJarak('family', ['sd', 'masjid', 'gereja'], 'f.');
        $this->assertSame(['sd', 'ibadah'], array_keys($grup));
        $this->assertSame("((f.jenis = 'masjid') OR (f.jenis = 'gereja'))", $grup['ibadah']);
        $this->assertSame(['taman'], array_keys(PersonaScoring::grupJarak('zen', ['taman', 'udara'])));
        $this->assertSame('tempat ibadah', PersonaScoring::labelGrup('family', 'ibadah', ['masjid', 'gereja']));
        $this->assertSame('masjid', PersonaScoring::labelGrup('family', 'ibadah', ['masjid']));
    }

    public function test_bintang_gabungan_rata_rata_dan_penalti(): void
    {
        // SD 800 m (3), masjid 2 km (2), pasar tidak ada (0): rata-rata 1,67 -> 2.
        $this->assertSame(2, $this->skor->bintangGabungan(['sd' => 800, 'ibadah' => 2000, 'pasar' => null]));
        $this->assertSame(1, $this->skor->bintangGabungan(['sd' => 800, 'ibadah' => 2000, 'pasar' => null], [], 1));
        $this->assertSame(2, $this->skor->bintangGabungan(['proyek' => 6000], [3, null, 3]), 'Komponen khusus tanpa data diabaikan.');
        $this->assertNull($this->skor->bintangGabungan([], [null]));
    }

    public function test_investor_zona_dan_klb(): void
    {
        $this->assertSame(3, $this->skor->bintangZona('Zona Perumahan'));
        $this->assertSame(0, $this->skor->bintangZona('Zona Ruang Terbuka Hijau'));
        $this->assertNull($this->skor->bintangZona(null));
        $this->assertSame(3, $this->skor->bintangKlb(4.0));
        $this->assertSame(1, $this->skor->bintangKlb(1.2));
        $this->assertNull($this->skor->bintangKlb(null));
    }

    public function test_kalimat_rincian_persona_baru(): void
    {
        $this->assertSame(
            'Buat gaya hidup Family: Cukup mendukung aktivitasmu karena SD terdekat (SDN 01) 450 m, tempat ibadah terdekat 1,2 km dan belum ada pasar dalam jangkauan.',
            $this->skor->kesimpulanRincian('family', 2, [
                ['label' => 'SD', 'nama' => 'SDN 01', 'meter' => 450],
                ['label' => 'tempat ibadah', 'nama' => null, 'meter' => 1200],
                ['label' => 'pasar', 'meter' => null],
            ]),
        );
    }

    public function test_skor_cari_sub_memakai_metrik_wilayah(): void
    {
        $d = ['family.sd' => 0, 'family.masjid' => 2500, 'family.gereja' => 500];
        // SD 0 m -> 1; ibadah = terdekat (gereja 500 m) -> 0,9.
        $this->assertEqualsWithDelta(0.95, $this->skor->skorCariSub('family', ['sd', 'masjid', 'gereja'], $d), 0.001);
        $this->assertEqualsWithDelta(2 / 3, $this->skor->skorCariSub('investor', ['zona', 'kdb_klb'], [], null, 'Zona Perumahan', 1.0), 0.001);
    }
}
