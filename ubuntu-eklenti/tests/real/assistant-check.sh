#!/bin/bash
# GERÇEK Claude Code ile iki turlu sohbet (kullanıcının aboneliğini kullanır). Yalnızca sayıları/sınıfları yazdırır;
# istem, yanıt ve bağlam asla yazdırılmaz. Yalnızca ~/.local/share/sidekick-ai/assistant/ klasörü oluşturulabilir.
cd "$(dirname "$0")" || exit 2
systemd-run --user --scope -q -p MemoryMax=3G -p MemorySwapMax=0 -- timeout 150 gjs -m assistant-check.js 2>&1 \
  | grep -E '^(available|turn[12]|same session)'
