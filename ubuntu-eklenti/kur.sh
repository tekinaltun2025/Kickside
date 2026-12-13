#!/bin/bash
# Sidekick eklentisini kullanıcı klasörüne kopyalar. Etkinleştirmez, kabuğu yeniden başlatmaz.
set -euo pipefail

UUID="gorev-not@tekinaltun"
BURASI="$(cd "$(dirname "$0")" && pwd)"
KAYNAK="$BURASI/$UUID"
HEDEF="$HOME/.local/share/gnome-shell/extensions/$UUID"

if [ ! -f "$KAYNAK/metadata.json" ]; then
    echo "Hata: $KAYNAK içinde metadata.json yok." >&2
    exit 1
fi

mkdir -p "$(dirname "$HEDEF")"
rm -rf "$HEDEF"
cp -r "$KAYNAK" "$HEDEF"

echo "Sidekick kopyalandı: $HEDEF"
echo
echo "Sıradaki adımlar:"
echo "  1. Oturumu kapatıp yeniden aç (Wayland'de kabuk oturum içinde yeniden başlatılamaz)."
echo "  2. Bir terminalde şunu çalıştır:"
echo "       gnome-extensions enable $UUID"
echo "  3. Saatin yanında onay simgesi görünür. Simgeye basınca liste açılır."
echo
echo "Verilerin ~/.local/share/gorev-not/data.json dosyasında durur. Eklentiyi kaldırsan da silinmez."
