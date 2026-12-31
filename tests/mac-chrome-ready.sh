#!/bin/bash
# Get Chrome past its first start on a new build machine, before a test expects it to open a page.
# A Chrome that has never run there can take over a minute to show anything; later starts take seconds.
# Usage: tests/mac-chrome-ready.sh
# It closes Chrome, so run it only on a build machine.
set -euo pipefail
[ "${CI:-}" = "true" ] || { echo "This closes Chrome. Run it only on a build machine."; exit 1; }
# Nobody has opened Chrome on this machine, so macOS would first ask whether to trust it.
sudo xattr -dr com.apple.quarantine "/Applications/Google Chrome.app"

seen="$(mktemp)"
python3 -u -m http.server 8123 --bind 127.0.0.1 --directory "$(mktemp -d)" >"$seen" 2>&1 &
server=$!
trap 'kill "$server"' EXIT

# Opens a page in a closed Chrome and prints how many seconds it took to load.
start_chrome() {
    open -b com.google.Chrome "http://127.0.0.1:8123/start-$1"
    for second in $(seq 90); do
        if grep -q "/start-$1 " "$seen"; then echo "$second"; return; fi
        sleep 1
    done
    echo 90
}
close_chrome() {
    pkill -x "Google Chrome" || true
    for _ in $(seq 20); do pgrep -x "Google Chrome" >/dev/null || return 0; sleep 0.5; done
    pkill -9 -x "Google Chrome" || true
    sleep 1
}

for try in 1 2 3 4 5; do
    seconds="$(start_chrome "$try")"
    echo "Chrome start $try: $seconds s"
    sleep 2
    close_chrome
    if [ "$seconds" -le 10 ]; then echo "Chrome is ready"; exit 0; fi
done
echo "Chrome never started quickly"
exit 1
