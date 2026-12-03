#!/bin/sh
# Optional systemd --user unit. Without --apply it only prints the plan.
# With --apply it writes the unit and enables/starts it for the current user.
# No sudo, no system-wide unit, no firmware flash.
set -eu

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
root=$(CDPATH= cd -- "$here/.." && pwd)

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22 or newer is required to install the service." >&2
  exit 2
fi

apply=0
for argument in "$@"; do
  if [ "$argument" = "--apply" ]; then apply=1; fi
done

if [ "$apply" = 1 ]; then
  exec node "$root/install.mjs" --systemd-user --enable-service "$@"
fi
exec node "$root/install.mjs" --systemd-user "$@"
