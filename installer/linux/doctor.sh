#!/bin/sh
# Read-only doctor: Node, configuration, OpenCode, IPC runtime, USB enumeration
# and serial permissions. It never opens the port, writes a file or uses the
# network.
set -eu

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
root=$(CDPATH= cd -- "$here/.." && pwd)

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22 or newer is required to run the doctor." >&2
  exit 2
fi

exec node "$root/install.mjs" --diagnose "$@"
