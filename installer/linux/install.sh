#!/bin/sh
# User-scoped Linux installer wrapper. No sudo, no service by default.
# Dry-run unless --apply is passed; see docs/quickstart-en.md.
set -eu

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
root=$(CDPATH= cd -- "$here/.." && pwd)

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22 or newer is required and was not found in PATH." >&2
  echo "Install it from https://nodejs.org or your distribution packages, then re-run." >&2
  echo "Nothing was installed." >&2
  exit 2
fi

major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$major" -lt 22 ]; then
  echo "Node.js 22 or newer is required; found $(node -p 'process.versions.node')." >&2
  echo "Nothing was installed." >&2
  exit 2
fi

if ! command -v opencode >/dev/null 2>&1; then
  echo "WARN OpenCode CLI not found in PATH; install OpenCode v2 before using LIVE mode." >&2
fi

exec node "$root/install.mjs" "$@"
