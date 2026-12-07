<?php

/**
 * Kelas dasar untuk semua tes Feature (tests/Feature/*). Mewarisi TestCase Laravel sehingga tes bisa
 * memanggil endpoint HTTP (getJson, postJson) dan memakai RefreshDatabase terhadap database
 * `nalarruang_test` (lihat phpunit.xml). Tes Unit murni memakai PHPUnit\Framework\TestCase langsung.
 */

namespace Tests;

use Illuminate\Foundation\Testing\TestCase as BaseTestCase;

/** Belum ada helper bersama; sengaja kosong. */
abstract class TestCase extends BaseTestCase
{
    //
}
