<?php

use App\Http\Middleware\HandleInertiaRequests;
use App\Http\Middleware\KompresiGzip;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;

/*
 * bootstrap/app.php — konfigurasi inti aplikasi Laravel 13 (pengganti Kernel lama).
 *   withRouting   : rute halaman (web.php), rute API berawalan /api (api.php), perintah Artisan (console.php),
 *                   dan health check bawaan Laravel di /up.
 *   withMiddleware: HandleInertiaRequests untuk halaman; KompresiGzip untuk API; trustProxies untuk Heroku/tunnel.
 *   withExceptions: galat di /api/* selalu dibalas JSON (bukan halaman HTML) agar klien bisa membaca `message`.
 */

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->web(append: [
            HandleInertiaRequests::class,
        ]);
        $middleware->api(append: [
            KompresiGzip::class,
        ]);
        // Di balik tunnel/reverse proxy HTTPS, pakai skema dan host dari header X-Forwarded-*.
        $middleware->trustProxies(at: '*');
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );
    })->create();
