#!/bin/bash
# Yalıtılmış başsız gnome-shell içinde eklentiyi sürer. Kullanım: run.sh <çıktı-klasörü>
# Gerçek oturuma dokunmaz: geçici HOME, ayrı dbus oturumu, ayrı XDG_RUNTIME_DIR, bellek sınırı.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
EXT_SRC="$ROOT/sidekick-ai@tekinaltun"
OUT="${1:?çıktı klasörü ver}"
mkdir -p "$OUT" && OUT="$(cd "$OUT" && pwd)"

R=/run/user/$(id -u)/ska-test            # kısa olmalı: Wayland soket yolu sınırı 108 bayt
H="$OUT/home"
H2="$OUT/home2"
cleanup() { rm -rf "$R"; }
trap cleanup EXIT

rm -rf "$OUT/results.json" "$OUT/results2.json" "$OUT/shell.log" "$OUT/shell2.log" "$OUT"/*.png "$OUT/rclone-up" "$H" "$H2"

# Yalıtılmış başsız kabuk koşusu: shell_run <ev> <günlük> <sürücü-uuid>
shell_run() {
  local HOME_="$1" LOGF="$2" DRV="$3"
  rm -rf "$R"; mkdir -p "$R" && chmod 700 "$R"
  systemd-run --user --scope -q -p MemoryMax=3G -p MemorySwapMax=0 -- \
    env -u WAYLAND_DISPLAY -u DISPLAY -u DBUS_SESSION_BUS_ADDRESS \
        HOME="$HOME_" XDG_RUNTIME_DIR="$R" XDG_DATA_HOME="$HOME_/.local/share" XDG_CONFIG_HOME="$HOME_/.config" \
        XDG_CACHE_HOME="$HOME_/.cache" GN_TEST_OUT="$OUT" GN_FAKE_CLAUDE="$HOME_/fake-claude" GN_DRIVER="$DRV" \
        SKA_SRC="$HOME_/src" \
        SIDEKICK_AI_RCLONE="$HOME_/fake-rclone" FAKE_RCLONE_DIR="$OUT/rclone-up" FAKE_RCLONE_SCENARIO=ok \
    timeout 420 dbus-run-session -- bash -c '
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
      gnome-extensions enable "$GN_DRIVER"
      wait $shell
      rc=$?
      kill $goa 2>/dev/null
      exit $rc
    ' > "$LOGF" 2>&1
}

# ---- koşu 1: düz (geliştirme) düzen ----
mkdir -p "$H/.local/share/gnome-shell/extensions" "$H/.config" "$H/.cache"
cp -r "$EXT_SRC" "$H/.local/share/gnome-shell/extensions/sidekick-ai@tekinaltun"
cp -r "$HERE/driver@test" "$H/.local/share/gnome-shell/extensions/driver@test"
cp "$HERE/../fake/claude" "$H/fake-claude"
cp "$HERE/../fake/rclone" "$H/fake-rclone"
shell_run "$H" "$OUT/shell.log" driver@test
rc=$?

# ---- koşu 2: kurulu (sürümlü) düzen, ayrı kabuk ----
# Kaynağın kopyası $H2/src: sürücü orada işaret değiştirip kur.sh'ı yeniden çalıştırır. kur.sh yalnızca $HOME (= $H2) altına yazar.
mkdir -p "$H2/.local/share/gnome-shell/extensions" "$H2/.config" "$H2/.cache" "$H2/src"
cp "$ROOT/kur.sh" "$ROOT/com.tekinaltun.SidekickAi.desktop.in" "$H2/src/"
cp -r "$EXT_SRC" "$H2/src/sidekick-ai@tekinaltun"
cp -r "$HERE/driver2@test" "$H2/.local/share/gnome-shell/extensions/driver2@test"
cp "$HERE/../fake/claude" "$H2/fake-claude"
cp "$HERE/../fake/rclone" "$H2/fake-rclone"
HOME="$H2" SIDEKICK_AI_VERSION_ID=v1 bash "$H2/src/kur.sh" > "$OUT/kur-v1.log" 2>&1 || { echo "kur.sh v1 başarısız"; cat "$OUT/kur-v1.log"; }
# sürücü uzantısı kur.sh'ı çalıştırabilsin diye src içine konur
shell_run "$H2" "$OUT/shell2.log" driver2@test
rc2=$?

check() { # check <başlık> <sonuç.json> <günlük> <çıkış-kodu> <izinli-günlük-kalıbı>
python3 - "$OUT" "$1" "$2" "$3" "$4" "$5" <<'PY'
import json, re, sys
out, title, resf, logf, rc, allow = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], int(sys.argv[5]), sys.argv[6]
fail = []
try:
    res = json.load(open(f"{out}/{resf}"))
except Exception as e:
    print(f"{resf} okunamadı:", e); sys.exit(1)
steps = res.get("steps", [])
for s in steps:
    print(("  geçti  " if s["pass"] else "  KALDI  ") + s["step"] + ("" if s["pass"] else "  -> " + str(s.get("detail"))))
    if not s["pass"]: fail.append(s["step"])
if not res.get("finished"): fail.append("sürücü sonuna ulaşmadı")
log = open(f"{out}/{logf}", errors="replace").read().splitlines()
# Eklentiden gelen JS hatası/istisna: "JS ERROR" ya da "Extension ... error" ve yığın izinde eklenti yolu.
bad = []
for i, line in enumerate(log):
    ctx = "\n".join(log[i:i+12])
    if re.search(r"JS ERROR|JS LOG: .*(Exception|Error)|Extension .*(error|Error)|Error in extension|sidekick-ai.*(rror|xception)|already registered|Gjs-CRITICAL|Gjs-WARNING.*(registered|GType)", line) \
       and re.search(r"sidekick-ai@tekinaltun|driver2?@test|already registered|GType", ctx):
        if allow and re.search(allow, line):
            continue
        bad.append(line)
for b in bad[:10]: print("  LOG HATASI:", b)
if bad: fail.append("kabuk günlüğünde eklenti hatası")
n = len(steps); p = sum(1 for s in steps if s["pass"])
print(f"{title}: {p}/{n} adım geçti, çıkış kodu {rc}")
sys.exit(1 if fail else 0)
PY
}

check "smoke (düz düzen)" results.json shell.log "$rc" ""
r1=$?
# Beklenen bozuk sürüm günlüğü (v4 sözdizimi hatası, v5 kurucu hatası): "could not be loaded" satırları.
check "smoke (kurulu düzen, sürümlü yenileme)" results2.json shell2.log "$rc2" "version v[0-9]+ could not be loaded"
r2=$?
[ $r1 -eq 0 ] && [ $r2 -eq 0 ]
