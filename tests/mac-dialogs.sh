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
# The first question is a list: 1 hosts as the DM, 2 plans fights, 3 opens a character, 4 starts a practice fight.
role() {
    local window='window 1 of (first process whose name is "osascript")'
    for _ in $(seq 40); do
        if osascript -e "tell application \"System Events\" to select row $1 of table 1 of scroll area 1 of $window" >/dev/null 2>&1; then
            press "OK" "$2"
            return
        fi
        sleep 0.5
    done
    screencapture -x "$shots/$2-missing.png" || true
    echo "No list for $2"
    ps -axo pid,ppid,etime,command | grep -i "aurora-party\|osascript" | grep -v grep || true
    return 1
}
# The launcher waits for its service and the browser. Stopping the service before the launcher has left makes it
# show an error window, and opening the app would only bring that launcher forward.
left() {
    for _ in $(seq 40); do pgrep -f "aurora-party player$" >/dev/null || return 0; sleep 0.5; done
    echo "The launcher still runs"
    return 1
}
pid() { head -1 "$data/dm-service.pid" 2>/dev/null; }

open "$app"
role 1 1-role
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
role 1 4-role-again
press "Stop hosting" 5-running
for _ in $(seq 20); do kill -0 "$room" 2>/dev/null || break; sleep 0.5; done
if kill -0 "$room" 2>/dev/null; then echo "The room still runs"; exit 1; fi

open "$app"
role 1 6-role
for _ in $(seq 40); do [ -s "$data/dm-service.pid" ] && break; sleep 0.5; done
left
kill "$(pid)"

# Planning asks nothing more, and starting a session ends it.
open "$app"
role 2 7-plan
for _ in $(seq 40); do [ -s "$data/plan-service.pid" ] && break; sleep 0.5; done
plan="$(head -1 "$data/plan-service.pid")"
left
kill -0 "$plan"
rm -f "$data/dm-service.pid"
open "$app"
role 1 7-session
for _ in $(seq 40); do [ -s "$data/dm-service.pid" ] && break; sleep 0.5; done
left
if kill -0 "$plan" 2>/dev/null; then echo "The plan still runs beside the session"; exit 1; fi
kill "$(pid)"

# Neither does a practice fight.
open "$app"
role 4 8-practice
for _ in $(seq 40); do [ -s "$data/practice-service.pid" ] && break; sleep 0.5; done
practice="$(head -1 "$data/practice-service.pid")"
left
kill -0 "$practice"
kill "$practice"

# A character without a file: the form's own service starts and its page answers.
open "$app"
role 3 9-role
press "Type it in" 10-character
for _ in $(seq 40); do pgrep -f "player --form-service" >/dev/null && break; sleep 0.5; done
form="$(pgrep -f "player --form-service" | head -1)" || { echo "The character form did not start"; exit 1; }
left
kill "$form"
echo "Mac windows: ok"
