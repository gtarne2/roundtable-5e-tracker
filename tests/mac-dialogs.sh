#!/bin/bash
# Click through the Mac app's own windows: host as the DM, find the room running, stop it.
# Usage: tests/mac-dialogs.sh "<Roundtable 5e Tracker.app>" <screenshot folder>
# Uses the current user's app folder, so run it only on a build machine. The terminal needs Accessibility access.
set -euo pipefail
[ "${CI:-}" = "true" ] || { echo "This uses your own Roundtable data. Run it only on a build machine."; exit 1; }
app="$1"
shots="$2"
data="$HOME/Library/Application Support/Aurora Combat Tracker"
mkdir -p "$shots"

# Looks for a button in the windows of every osascript process, and clicks it when asked to. The
# script that looks is an osascript process too, so "the first one" is not always the app's dialog.
button() {
    osascript - "$1" "$2" <<'SCRIPT'
on run {wanted, act}
    tell application "System Events"
        repeat with candidate in (every process whose name is "osascript")
            try
                set found to first button of window 1 of candidate whose name is wanted
                if act is "click" then click found
                return true
            end try
        end repeat
    end tell
    return false
end run
SCRIPT
}

# Waits for a window with this button, takes a picture of it, and clicks the button.
press() {
    local name="$1" picture="$2"
    for _ in $(seq 60); do
        if button "$name" look 2>/dev/null | grep -q true; then
            screencapture -x "$shots/$picture.png" || true
            button "$name" click >/dev/null
            return
        fi
        sleep 0.5
    done
    screencapture -x "$shots/$picture-missing.png" || true
    echo "No window with the button $name"
    osascript -e 'tell application "System Events" to get name of every process' || true
    ps -axo pid,ppid,etime,command | grep -i "aurora-party\|osascript\|caffeinate" | grep -v grep || true
    lsappinfo list | grep -i -A6 "roundtable\|aurora" || true
    tail -n 20 "$data"/*.log "$data"/*.pid || true
    return 1
}
pid() { head -1 "$data/dm-service.pid" 2>/dev/null; }

open "$app"
press "Host as DM" 1-role
press "Host" 2-name
for _ in $(seq 40); do [ -s "$data/dm-service.pid" ] && break; sleep 0.5; done
room="$(pid)"
kill -0 "$room"
pgrep -f "caffeinate -i -w $room" >/dev/null || { echo "Nothing keeps the Mac awake"; exit 1; }
# The launcher stops waiting for a slow browser after 5 seconds, so the app can be opened again.
sleep 8
if pgrep -f "aurora-party player$" >/dev/null; then echo "The launcher still runs"; exit 1; fi
# macOS does not list Chrome's windows to scripts, so look for its connection to the room instead:
# the dashboard only makes one once it is open and running.
page="$(sed -n 2p "$data/dm-service.pid")"
port="$(grep -o 'data-party-url="http://127.0.0.1:[0-9]*' "$page" | head -1 | grep -o '[0-9]*$')"
shown=""
for _ in $(seq 60); do
    shown="$(lsof -nP -iTCP:"$port" -sTCP:ESTABLISHED 2>/dev/null | grep -i "^google" | head -1 || true)"
    [ -n "$shown" ] && break
    sleep 1
done
screencapture -x "$shots/3-dashboard.png" || true
if [ -z "$shown" ]; then
    echo "Chrome did not open the dashboard"
    lsof -nP -iTCP:"$port" || true
    exit 1
fi
echo "Chrome runs the dashboard: $shown"

open "$app"
press "Host as DM" 4-role-again
press "Stop hosting" 5-running
for _ in $(seq 20); do kill -0 "$room" 2>/dev/null || break; sleep 0.5; done
if kill -0 "$room" 2>/dev/null; then echo "The room still runs"; exit 1; fi

open "$app"
press "Host as DM" 6-role
press "Resume last room" 7-resume
for _ in $(seq 40); do [ -s "$data/dm-service.pid" ] && break; sleep 0.5; done
kill "$(pid)"
echo "Mac windows: ok"
