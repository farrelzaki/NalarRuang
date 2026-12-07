<?php

/*
 * Controller — kelas induk semua controller (bawaan Laravel 13).
 * Sengaja kosong: tidak ada middleware auth atau helper bersama karena NalarRuang tanpa akun/login.
 * Semua controller API ada di app/Http/Controllers/Api/ dan dipetakan di routes/api.php [FR-12].
 */

namespace App\Http\Controllers;

abstract class Controller
{
    //
}
