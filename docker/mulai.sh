#!/bin/sh
# Dijalankan saat container menyala di Render (PORT diisi Render, bawaan 10000).
# Apache dinyalakan dulu supaya Render melihat port terbuka; migrasi dan muat data
# jalan di latar belakang. Selama itu halaman statis sudah bisa dibuka.
PORT="${PORT:-10000}"
sed -ri "s/Listen 80/Listen ${PORT}/" /etc/apache2/ports.conf
sed -ri "s/<VirtualHost \*:80>/<VirtualHost *:${PORT}>/" /etc/apache2/sites-available/000-default.conf

apache2-foreground &
APACHE_PID=$!

(
  set -e
  php artisan migrate --force
  php artisan nalar:muat-data
  php artisan optimize
  echo "NalarRuang: data siap."
) || echo "NalarRuang: migrasi atau muat data GAGAL, lihat log di atas."

wait $APACHE_PID
