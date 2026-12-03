#!/bin/sh
# Removes only the OpenCode Buddy app, launchers, plugin entry and owned unit.
# OpenCode, other plugins, MCP servers, user configuration and settings stay.
# Dry-run unless --apply is passed.
set -eu

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
root=$(CDPATH= cd -- "$here/.." && pwd)

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22 or newer is required to run the uninstaller." >&2
  exit 2
fi

exec node "$root/install.mjs" --uninstall "$@"
