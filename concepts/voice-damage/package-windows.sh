#!/usr/bin/env bash
# Builds one Windows folder and its zip: package-windows.sh <empty output folder>
# Needs curl, unzip, zip and pip. The speech recognizer itself downloads on first start.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
version=$(git -C "$here" log -1 --format=%cs-%h -- .)
node "$here/check-talk.cjs"
# A stale folder must never be packed again.
[ -z "$(ls -A "$1" 2>/dev/null)" ] || { echo "$1 is not empty" >&2; exit 1; }
out=$(mkdir -p "$1" && cd "$1" && pwd)
python=3.12.10
folder="$out/Voice damage test"
mkdir -p "$out/dl" "$folder/app" "$folder/runtime"
curl -sfL -o "$out/dl/python.zip" "https://api.nuget.org/v3-flatcontainer/python/$python/python.$python.nupkg"
unzip -qo "$out/dl/python.zip" 'tools/*' -d "$out/dl/python"
cp -r "$out/dl/python/tools/." "$folder/runtime/"
rm -rf "$folder/runtime/"{include,libs,Lib/ensurepip,Lib/idlelib,Lib/tkinter,Lib/venv,Lib/lib2to3}
site="$folder/runtime/Lib/site-packages"
mkdir -p "$site"
pip download -q --no-deps --only-binary=:all: --platform win_amd64 --python-version 3.12 -d "$out/dl" \
  sherpa-onnx==2.0.4 sherpa-onnx-core==2.0.4 numpy==2.0.2
for wheel in "$out"/dl/*.whl; do unzip -qo "$wheel" -x '*.data/*' '*/tests/*' -d "$site"; done
cp "$here"/{app.py,listener.py,index.html,page.js,table-talk.js,microphone.js} "$folder/app/"
sed -i "s/@VERSION@/$version/" "$folder/app/index.html"
printf '%s\r\n' '@echo off' 'title Voice damage test' 'cd /d "%~dp0"' \
  '"runtime\python.exe" -s -E "app\app.py"' 'if errorlevel 1 pause' > "$folder/Start voice test.bat"
sed 's/$/\r/' "$here/READ ME.txt" > "$folder/READ ME.txt"
(cd "$folder" && zip -qr "$out/Voice damage test update.zip" app)
(cd "$out" && zip -qr "Voice damage test.zip" "Voice damage test")
du -sh "$folder" "$out/Voice damage test.zip"
