# Native panel orientation — flash evidence (2026-12-04)

Environment: Ubuntu development host (VMware), branch `feature/pilot-distribution`, commit
`ca92d6c` (`fix(firmware): display the panel at native orientation`). No GitHub operation.
Authorization: explicit Product Owner instruction in this session — the device showed a
misoriented image with `kDisplayRotation = 1`; set to `0` (native) and flash application-only.
Classification: **VERIFIED** = produced in this session; **NOT VERIFIED** = no measurement.

## 1. Scope and limits

- One-line change in `firmware/include/Config.h` (`kDisplayRotation` 1 → 0). The canvas is square
  and centred; the layout is identical in every rotation. Touch is a single digital input
  (GPIO6), so no coordinate mapping is involved.
- This is a **development flash for visual evaluation**, not a release. The Phase 7 kit image
  `e7149e62…` is unchanged and remains the shipped firmware; RC1 `dd7d1d57…` and all backups are
  untouched.
- **Visual orientation of the panel is NOT VERIFIED** — it can only be confirmed by looking at
  the device. If the image is still wrong, set rotation 2 or 3 and rebuild/reflash.

## 2. Preconditions (VERIFIED)

| Control | Value |
| --- | --- |
| Device | ESP32-C3 rev v0.4, 4 MB XMC, MAC `44:bd:8d:4e:27:a4` (same unit as the Phase 6 campaign) |
| Port held by | `opencode-buddy.service` (user unit, 0.3.0 install, LIVE bridge) — stopped with Product Owner authorization before the flash, restarted after |
| Pre-flash app @ `0x10000` | `e7149e622e92dd6fc19c39af72bc6c8b868c34d6381fddb818da3129a0d9fcac` — byte-identical to the validated multi-session image `e7149e62…` |
| Restore path (agreed) | app-only restore at `0x10000` from `.backups/phase6-multisession-2026-11-29/firmware-multisession.bin` (`e7149e62…`); full 4 MiB backup `.backups/phase6-multisession-2026-11-29/full-before-flash.bin` (`27c15969…`) |

## 3. Build and host tests (VERIFIED)

| Step | Result |
| --- | --- |
| `pio run -d firmware -e supermini` | SUCCESS — RAM 22 828 B, flash 384 614 B; image **419 696 B**, sha256 `955e1a85b200877771d378d462946b44271478351321f7af97f235e4316afcb6` |
| Firmware host tests (`firmware/test/host/run.sh`) | PASS — protocol, localization, gestures, TX, fuzz 10 000 cases, number formatting |

The image size matches `e7149e62…` exactly; only the code bytes (rotation constant + embedded
ELF SHA) differ.

## 4. Flash and independent read-back (VERIFIED)

| Control | Value |
| --- | --- |
| esptool | v4.5.1 (PlatformIO bundle `~/.platformio/packages/tool-esptoolpy/esptool.py`), `--no-stub`; previous campaigns used v5.7.0 — same `--no-stub`, application-only discipline |
| Command | `esptool.py --chip esp32c3 --port /dev/ttyACM0 --no-stub write_flash 0x10000 <image>` — no `erase-flash`, no bootloader/partitions/NVS write |
| Bytes written | 419 840 B (image padded to the write boundary), esptool internal hash verified |
| **Independent read-back** | `read_flash 0x10000 0x66770` → sha256 `955e1a85b200877771d378d462946b44271478351321f7af97f235e4316afcb6` — exact match |
| Restore artifacts | pre-flash app image saved in this session (`app-before-rotation.bin`, sha256 `e7149e62…`, in `/tmp/opencode/rotation-flash/`); identical to the existing backup |

## 5. Post-flash state (VERIFIED)

`opencode-buddy.service` restarted; bridge reached `status=ready` ~5 s after start. One
`WARN message before handshake type=heartbeat` (known transient after a reset), recovered to
`ready` 1 s later. LIVE `state` frames flow normally (`thinking` → `working`, sessions=1).

## 6. Open items

1. **Visual check on the device** — confirm the image is upright and the safe-area layout is
   intact; this is the only way orientation can be validated.
2. If this rotation is to ship, decide whether the Phase 7 kit must be rebuilt from a
   path-clean rebuild of this source and re-validated; until then `e7149e62…` stays the shipped
   firmware and this image is **not** a release artifact.
