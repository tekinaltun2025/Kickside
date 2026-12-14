#!/bin/sh
# Sidekick AI penceresini açar (uygulama menüsü kısayolu).
UUID="sidekick-ai@tekinaltun"
PATH_="/com/tekinaltun/SidekickAi"
IFACE="com.tekinaltun.SidekickAi"

call() {
    gdbus call --session --dest org.gnome.Shell --object-path "$PATH_" --method "$IFACE.Open" >/dev/null 2>&1
}

call && exit 0
gnome-extensions enable "$UUID" >/dev/null 2>&1
i=0
while [ "$i" -lt 10 ]; do
    sleep 0.3
    call && exit 0
    i=$((i + 1))
done
if command -v notify-send >/dev/null 2>&1; then
    notify-send "Sidekick AI" "Could not open. Log out and back in, then try again."
fi
exit 1
