#!/bin/bash
# Yalıtılmış başsız gnome-shell içinde eklentiyi sürer. Kullanım: run.sh <çıktı-klasörü>
# Gerçek oturuma dokunmaz: geçici HOME, ayrı dbus oturumu, ayrı XDG_RUNTIME_DIR, bellek sınırı.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
EXT_SRC="$(cd "$HERE/../../sidekick-ai@tekinaltun" && pwd)"
OUT="${1:?çıktı klasörü ver}"
mkdir -p "$OUT" && OUT="$(cd "$OUT" && pwd)"

R=/run/user/$(id -u)/ska-test            # kısa olmalı: Wayland soket yolu sınırı 108 bayt
H="$OUT/home"
cleanup() { rm -rf "$R"; }
trap cleanup EXIT

rm -rf "$R" "$H" "$OUT/results.json" "$OUT/shell.log" "$OUT"/*.png
mkdir -p "$R" && chmod 700 "$R"
mkdir -p "$H/.local/share/gnome-shell/extensions" "$H/.config" "$H/.cache"
cp -r "$EXT_SRC" "$H/.local/share/gnome-shell/extensions/sidekick-ai@tekinaltun"
cp -r "$HERE/driver@test" "$H/.local/share/gnome-shell/extensions/driver@test"

export GN_TEST_OUT="$OUT"
systemd-run --user --scope -q -p MemoryMax=3G -p MemorySwapMax=0 -- \
  env -u WAYLAND_DISPLAY -u DISPLAY -u DBUS_SESSION_BUS_ADDRESS \
      HOME="$H" XDG_RUNTIME_DIR="$R" XDG_DATA_HOME="$H/.local/share" XDG_CONFIG_HOME="$H/.config" \
      XDG_CACHE_HOME="$H/.cache" GN_TEST_OUT="$OUT" \
  timeout 90 dbus-run-session -- bash -c '
    gsettings set org.gnome.desktop.interface color-scheme default
    # Sahte Çevrimiçi Hesaplar servisi: kabuktan ÖNCE adı almalı (yoksa D-Bus gerçek goa-daemon başlatır).
    export GN_GOA_CMD="$XDG_RUNTIME_DIR/goa-cmd"
    gjs -m "$HOME/.local/share/gnome-shell/extensions/driver@test/fake-goa.js" &
    goa=$!
    for i in $(seq 40); do
      gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus \
        --method org.freedesktop.DBus.NameHasOwner org.gnome.OnlineAccounts 2>/dev/null | grep -q true && break
      sleep 0.25
    done
    gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800 &
    shell=$!
    # Başsız kabuk açılışta kullanıcı eklentilerini kendiliğinden etkinleştirmiyor: hazır olunca D-Bus ile etkinleştir.
    for i in $(seq 60); do
      gdbus call --session --dest org.gnome.Shell.Extensions --object-path /org/gnome/Shell/Extensions \
        --method org.freedesktop.DBus.Properties.Get org.gnome.Shell.Extensions ShellVersion >/dev/null 2>&1 && break
      sleep 0.5
    done
    sleep 1
    gnome-extensions enable sidekick-ai@tekinaltun
    gnome-extensions enable driver@test
    wait $shell
    rc=$?
    kill $goa 2>/dev/null
    exit $rc
  ' > "$OUT/shell.log" 2>&1
rc=$?

python3 - "$OUT" "$rc" <<'PY'
import json, re, sys
out, rc = sys.argv[1], int(sys.argv[2])
fail = []
try:
    res = json.load(open(f"{out}/results.json"))
except Exception as e:
    print("results.json okunamadı:", e); sys.exit(1)
steps = res.get("steps", [])
for s in steps:
    print(("  geçti  " if s["pass"] else "  KALDI  ") + s["step"] + ("" if s["pass"] else "  -> " + str(s.get("detail"))))
    if not s["pass"]: fail.append(s["step"])
if not res.get("finished"): fail.append("sürücü sonuna ulaşmadı")
log = open(f"{out}/shell.log", errors="replace").read().splitlines()
# Eklentiden gelen JS hatası/istisna: "JS ERROR" ya da "Extension ... error" ve yığın izinde eklenti yolu.
bad = []
for i, line in enumerate(log):
    ctx = "\n".join(log[i:i+12])
    if re.search(r"JS ERROR|JS LOG: .*(Exception|Error)|Extension .*(error|Error)|Error in extension|sidekick-ai.*(rror|xception)", line) \
       and re.search(r"sidekick-ai@tekinaltun|driver@test", ctx):
        bad.append(line)
for b in bad[:10]: print("  LOG HATASI:", b)
if bad: fail.append("kabuk günlüğünde eklenti hatası")
n = len(steps); p = sum(1 for s in steps if s["pass"])
print(f"smoke: {p}/{n} adım geçti, çıkış kodu {rc}")
sys.exit(1 if fail else 0)
PY
