# CI workflows

Current workflows:

| File | Purpose | Verified |
| --- | --- | --- |
| `validate-json.yml` | Parse every protocol schema/example and `config.example.json` on change. | Locally syntax-checked; remote execution still handled by the Product Owner. |
| `qa.yml` | Bridge typecheck/lint/tests/plugin/scripts/protocol, firmware host tests + fuzz, firmware release build + hash, preview build + tick check + 12 graphics tests. | Locally validated on 2026-12-02 (clean preview build); **not yet executed remotely**. The `npm ci` step needs a lockfile whose resolved URLs are reachable from the runner (see `docs/dependencies.md`). |

All workflows use `actions/checkout@v7`, `actions/setup-node@v7` and `actions/setup-python@v7`
(Node 24-compatible actions). The preview job installs PlatformIO, Pillow and the `supermini`
library dependencies itself; it never relies on the `firmware-host` job's environment. The bridge
job's Node version is 24, deliberately independent from the actions' runtime.

Planned, added with the code they test:

- Phase 1: firmware build (PlatformIO cache, pinned platform).
- Phase 2: bridge lint, typecheck, unit and integration tests; protocol schema tests.
- Phase 3: plugin typecheck against a pinned `@opencode/plugin` version.
- Phase 5: privacy capture test, fuzz smoke run, dependency audit, SBOM generation.
- Phase 6: release packaging with checksums.

CI must never require secrets for the core test suite, and must never run against a real device.
