#!/bin/bash
# Sidekick AI eklentisini kullanıcı klasörüne kopyalar. Etkinleştirmez, kabuğu yeniden başlatmaz.
set -euo pipefail

UUID="sidekick-ai@tekinaltun"
BURASI="$(cd "$(dirname "$0")" && pwd)"
KAYNAK="$BURASI/$UUID"
HEDEF="$HOME/.local/share/gnome-shell/extensions/$UUID"

if [ ! -f "$KAYNAK/metadata.json" ]; then
    echo "Hata: $KAYNAK içinde metadata.json yok." >&2
    exit 1
fi

SURUM="${SIDEKICK_AI_VERSION_ID:-$(date +%Y%m%d-%H%M%S)}"
case "$SURUM" in
    ''|*[!A-Za-z0-9._-]*) echo "Hata: geçersiz sürüm kimliği: $SURUM" >&2; exit 1 ;;
esac

# Hedef klasör silinmez: çalışan yükleyicinin izlediği dosya ve çalışan sürüm klasörü yerinde kalır.
mkdir -p "$HEDEF/versions/$SURUM"
for f in ui lib icons stylesheet.css; do
    rm -rf "$HEDEF/versions/$SURUM/$f"
    cp -r "$KAYNAK/$f" "$HEDEF/versions/$SURUM/$f"
done

# Kök dosyalar: yükleyici ve kısayolun kullandıkları.
cp "$KAYNAK/metadata.json" "$HEDEF/metadata.json"
cp "$KAYNAK/extension.js" "$HEDEF/extension.js"
cp "$KAYNAK/open.sh" "$HEDEF/open.sh"
chmod +x "$HEDEF/open.sh"
mkdir -p "$HEDEF/icons"
cp -r "$KAYNAK/icons/." "$HEDEF/icons/"
# Eski düz düzenden kalanlar (kabuk kökteki stylesheet.css'i kendiliğinden yükler; çift stil olmasın).
rm -rf "$HEDEF/ui" "$HEDEF/lib" "$HEDEF/stylesheet.css"

ESKI="$(cat "$HEDEF/current" 2>/dev/null || true)"

# Etkin sürüm EN SON, atomik olarak değişir.
echo "$SURUM" > "$HEDEF/current.tmp"
mv -f "$HEDEF/current.tmp" "$HEDEF/current"

# En yeni 3 sürüm dışındakiler silinir (current'taki ve bir önceki asla).
ONCEKI_SAYI=0
for d in $(ls -1 "$HEDEF/versions" | sort -r); do
    ONCEKI_SAYI=$((ONCEKI_SAYI + 1))
    if [ "$ONCEKI_SAYI" -gt 3 ] && [ "$d" != "$SURUM" ] && [ "$d" != "$ESKI" ]; then
        rm -rf "$HEDEF/versions/$d"
    fi
done

# Uygulamalar menüsü kısayolu: şablondaki @DIR@ kurulu eklenti klasörüyle değişir.
KISAYOL="$HOME/.local/share/applications/com.tekinaltun.SidekickAi.desktop"
mkdir -p "$(dirname "$KISAYOL")"
sed "s|@DIR@|$HEDEF|g" "$BURASI/com.tekinaltun.SidekickAi.desktop.in" > "$KISAYOL"

echo "Sidekick AI kopyalandı: $HEDEF"
echo "Uygulama kısayolu yazıldı: $KISAYOL"
echo "Kurulan sürüm: $SURUM"
echo
echo "Sıradaki adımlar:"
echo "  1. Oturumu kapatıp yeniden aç (Wayland'de kabuk oturum içinde yeniden başlatılamaz)."
echo "  2. Bir terminalde şunu çalıştır:"
echo "       gnome-extensions enable $UUID"
echo "  3. Saatin yanında onay simgesi görünür. Simgeye basınca liste açılır."
echo
echo "Verilerin ~/.local/share/sidekick-ai/data.json dosyasında durur. Eklentiyi kaldırsan da silinmez."
