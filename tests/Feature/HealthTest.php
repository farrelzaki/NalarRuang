<?php

/**
 * Tes asap (smoke test) sistem: endpoint kesehatan dan dua halaman Inertia utama.
 * Menguji: HealthController (GET /api/health), rute web '/' (Landing, [FR-22]) dan '/peta' ([FR-01]).
 * [API] GET /api/health
 */

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class HealthTest extends TestCase
{
    use RefreshDatabase;

    /** [API] GET /api/health: harus 200 dengan status 'ok', driver 'pgsql', dan kunci 'postgis' (versi PostGIS). */
    public function test_health_melaporkan_postgis_aktif(): void
    {
        $this->getJson('/api/health')
            ->assertOk()
            ->assertJsonPath('status', 'ok')
            ->assertJsonPath('database', 'pgsql')
            ->assertJsonStructure(['status', 'database', 'postgis']);
    }

    /** Halaman Landing (/) dan Peta (/peta) harus tampil 200 (Vite dimatikan agar tak butuh aset build). */
    public function test_halaman_landing_dan_peta_tampil(): void
    {
        $this->withoutVite();

        $this->get('/')->assertOk();
        $this->get('/peta')->assertOk();
    }
}
