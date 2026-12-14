#!/bin/bash
# Entegrasyon testleri (düz gjs, kabuk yok, internet yok): gerçek sağlayıcılar yerel sahte sunuculara karşı.
cd "$(dirname "$0")" || exit 2
fail=0
for f in mail cal claude chat drive; do
    echo "== $f"
    out=$(systemd-run --user --scope -q -p MemoryMax=3G -p MemorySwapMax=0 -- timeout 120 gjs -m "test-$f.js" 2>&1)
    rc=$?
    echo "$out"
    [ $rc -ne 0 ] && fail=1
done
if [ $fail -ne 0 ]; then echo "SONUÇ: BAŞARISIZ"; exit 1; fi
echo "SONUÇ: hepsi geçti"
