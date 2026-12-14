#!/bin/bash
# Saf modül testlerini gjs ile çalıştırır (bellek sınırı altında). Biri başarısızsa 1 döner.
cd "$(dirname "$0")" || exit 2
fail=0
total=0
for f in parse markdown model store settings size feeds assistant context mime imap cal chats chatstore drive-backup; do
    echo "== $f"
    out=$(systemd-run --user --scope -q -p MemoryMax=3G -p MemorySwapMax=0 -- gjs -m "test-$f.js" 2>&1)
    rc=$?
    echo "$out"
    [ $rc -ne 0 ] && fail=1
done
if [ $fail -ne 0 ]; then echo "SONUÇ: BAŞARISIZ"; exit 1; fi
echo "SONUÇ: hepsi geçti"
