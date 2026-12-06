#!/bin/sh
# Dijalankan saat container menyala di Render (PORT diisi Render, bawaan 10000).
set -e
PORT="${PORT:-10000}"
sed -ri "s/Listen 80/Listen ${PORT}/" /etc/apache2/ports.conf
sed -ri "s/<VirtualHost \*:80>/<VirtualHost *:${PORT}>/" /etc/apache2/sites-available/000-default.conf
php artisan migrate --force
php artisan nalar:muat-data
php artisan optimize
exec apache2-foreground
