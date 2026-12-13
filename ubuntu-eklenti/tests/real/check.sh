#!/bin/bash
# GERÇEK GOA hesabı + Gmail IMAP + Google Takvim ile salt-okunur denetim (gerçek oturum veri yolu).
# Yalnızca sayıları yazdırır; belirteç/adres/gönderen/konu/etkinlik başlığı/yer asla yazdırılmaz ya da saklanmaz.
cd "$(dirname "$0")" || exit 2
systemd-run --user --scope -q -p MemoryMax=3G -p MemorySwapMax=0 -- timeout 120 gjs -m check.js 2>&1 \
  | grep -E '^(account|mail|calendar):'
