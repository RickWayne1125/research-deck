#!/bin/sh
# macOS, Command Line Tools, Python 3.11+ and a local Node binary. No packages or service needed.
set -eu
cd "$(dirname "$0")/../.."
suite="$PWD/tests/roadmap-ui"
node="${NODE:-$(command -v node)}"
python="${PYTHON:-$(command -v python3)}"
output=$(mktemp -d /private/tmp/roadmap-webkit.XXXXXXXX)
mkdir "$output/home" "$output/temp" "$output/screens"
printf 'WebKit artifacts %s\n' "$output"
isolated() {
  /usr/bin/env -i HOME="$output/home" TMPDIR="$output/temp/" PATH=/usr/bin:/bin \
    /usr/bin/sandbox-exec -p '(version 1)(allow default)(deny network*)' "$@"
}
/usr/bin/env -i HOME="$output/home" TMPDIR="$output/temp/" PATH=/usr/bin:/bin \
  /usr/bin/clang -fobjc-arc -fmodules-cache-path="$output/temp/clang" -framework Cocoa -framework WebKit \
  "$suite/render.m" -o "$output/render"
isolated "$python" -IB "$suite/ledger.py" "$output/ledger.json"
isolated "$node" "$suite/pages.cjs" "$output" "${1:-}"
cd "$output"
isolated "$output/render"
