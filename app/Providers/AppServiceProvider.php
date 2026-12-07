<?php

namespace App\Providers;

use Illuminate\Support\ServiceProvider;

/**
 * Service provider aplikasi (bawaan Laravel, didaftarkan di bootstrap/providers.php).
 * Masih kosong: service seperti PersonaScoring dan QueryParser tidak perlu didaftarkan manual karena
 * service container Laravel menyuntiknya otomatis lewat type-hint konstruktor controller.
 */
class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        //
    }
}
