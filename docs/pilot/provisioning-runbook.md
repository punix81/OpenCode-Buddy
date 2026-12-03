# Provisioning runbook — BUDDY-01, BUDDY-02, BUDDY-03

Date: 2026-12-03. **Internal document.** No card is flashed by this document; each board needs the
Product Owner's explicit approval for that board and that dry-run.

The kit is reserved for internal manufacturing. It is not published and is not part of the Linux or
Windows colleague packages. The validated application `e7149e62…` is kept; see
[firmware privacy](firmware-privacy.md).

## 0. Protection of the development unit

The development unit is protected by the SHA-256 of its normalized MAC in
`scripts/lib/provisioning.mjs` (`PROTECTED_MAC_HASHES`). The plain MAC is not stored in the
repository. `provision-esp32.mjs`:

- prints `PROTECTED_DEVELOPMENT_UNIT` when it identifies that MAC;
- refuses `--register --apply-register` and `--apply` on it;
- still permits read-only identification and a dry-run for inspection.

If the identification names the protected unit, stop: use the other board/port. There is no override
in the pilot kit.

## 1. Board log

Fill one row per board. Do not copy a record or a MAC from another board.

| Board | MAC (from `--register`) | Port | Record | Provisioned | Manufacturing checklist |
| --- | --- | --- | --- | --- | --- |
| BUDDY-01 | | | `provisioning-records/BUDDY-01.json` | [ ] | [ ] |
| BUDDY-02 | | | `provisioning-records/BUDDY-02.json` | [ ] | [ ] |
| BUDDY-03 | | | `provisioning-records/BUDDY-03.json` | [ ] | [ ] |

## 2. Preconditions (once)

```sh
cd release/opencode-buddy-provisioning-kit-0.3.0
node provision-esp32.mjs --kit . --verify-kit
# Record the printed manifest_sha256. It is unique to this kit.
test "$(sha256sum firmware.bin | cut -d' ' -f1)" = \
  "e7149e622e92dd6fc19c39af72bc6c8b868c34d6381fddb818da3129a0d9fcac"
```

Expected application: 419 696 B, `e7149e62…`. The kit's four parts and their hashes are in
`manifest.json`; do not type them from memory.

## 3. One board at a time

Connect exactly **one new board**. Leave the development unit and its LIVE bridge alone. Do not stop
or restart the bridge, do not open its port, and do not run a USB campaign.

### 3.1 Identify the port

Linux:

```sh
lsusb | grep -i '303a'
ls -l /dev/ttyACM*
# Use the new ttyACMx, never the port owned by the live bridge.
fuser -v /dev/ttyACMx
```

Windows (PowerShell):

```powershell
Get-PnpDevice -PresentOnly | Where-Object { $_.InstanceId -like '*USB\VID_303A&PID_1001*' }
# Or: Device Manager -> Ports (COM & LPT)
```

The device must be `303a:1001`. A charge-only cable or an unknown device is a stop condition.

### 3.2 Register the board (read-only + record)

```sh
BOARD=BUDDY-01
PORT=/dev/ttyACMx        # replace with the new board's port
node provision-esp32.mjs --kit . --board-id "$BOARD" --port "$PORT" \
  --register --apply-register
```

This records the MAC, chip and flash in `provisioning-records/$BOARD.json` and writes **nothing to
flash**. The script checks ESP32-C3 and 4 MB flash. If it prints `PROTECTED_DEVELOPMENT_UNIT`, stop
and disconnect: that is not a new board.

### 3.3 Dry-run and approval

```sh
node provision-esp32.mjs --kit . --board-id "$BOARD" --port "$PORT" --dry-run
```

Record from the output:

- `manifest_sha256=…` (the exact kit digest);
- `mac=…` (must equal the registration record);
- `blank=true` for the application region.

A non-blank application region requires a reviewed `--allow-nonblank`; never use it to overwrite a
personal device. The dry-run opens no write path.

**Approval gate.** The Product Owner approves this board and this dry-run explicitly. Record the
approval in the manufacturing checklist. Do not continue without it.

### 3.4 Provision (when approved)

```sh
MANIFEST_SHA=<manifest_sha256 printed above>
MAC=<mac printed above>

node provision-esp32.mjs --kit . --board-id "$BOARD" --port "$PORT" --apply \
  --confirm-board "$BOARD" \
  --confirm-manifest "$MANIFEST_SHA" \
  --expect-mac "$MAC"
```

The script writes, then reads back every part and records `status: verified` only if all four
SHA-256 match. It writes only `0x0`, `0x8000`, `0xe000` and `0x10000`; NVS, app1, SPIFFS and
coredump are never written. It never erases the whole flash.

### 3.5 Independent read-back

After a USB disconnect/reconnect, read the four regions with esptool directly (not with the
provisioning script) and compare the files. Substitute the esptool executable used by the kit.

```sh
PORT=/dev/ttyACMx
TMP="$(mktemp -d)"
python3 "<path-to-esptool.py>" --chip esp32c3 --port "$PORT" --no-stub \
  read_flash 0x0 13200 "$TMP/bootloader.bin"
python3 "<path-to-esptool.py>" --chip esp32c3 --port "$PORT" --no-stub \
  read_flash 0x8000 3072 "$TMP/partitions.bin"
python3 "<path-to-esptool.py>" --chip esp32c3 --port "$PORT" --no-stub \
  read_flash 0xe000 8192 "$TMP/boot_app0.bin"
python3 "<path-to-esptool.py>" --chip esp32c3 --port "$PORT" --no-stub \
  read_flash 0x10000 419696 "$TMP/firmware.bin"
sha256sum "$TMP"/*.bin
```

Expected:

| File | SHA-256 |
| --- | --- |
| `bootloader.bin` | `b800a76c85c19db0bf5e40331d11736feae2c783d70d36f4d2b6fd8bda0ec32e` |
| `partitions.bin` | `148b959cbff1c38aa8e1d5c0ba9d612c54997b945e56a63f41223eef650653a1` |
| `boot_app0.bin` | `f94c5d786a7a8fab06ac5d10e33bf37711a6697636dc037559ea19cc410a17f0` |
| `firmware.bin` | `e7149e622e92dd6fc19c39af72bc6c8b868c34d6381fddb818da3129a0d9fcac` |

A mismatch is a failed board; do not ship it. Do not patch the image to make a hash match.

### 3.6 Functional check

Disconnect/reconnect, start the host package and bridge, and complete
[the manufacturing checklist](manufacturing-checklist.md) for this board:

- boot, screen, seven dashboards, five gestures, AUTO/MANUAL, two sessions, LIVE data;
- one disconnect/reconnect cycle, not a USB campaign;
- no diagnostic image installed; firmware reports 0.2.0.

Label the board `BUDDY-01`, `BUDDY-02` or `BUDDY-03` and store its record and checklist.

## 4. Repeat for BUDDY-02 and BUDDY-03

Use the same commands with:

```sh
BOARD=BUDDY-02
PORT=/dev/ttyACMy
```

and then `BUDDY-03`. One board, one record, one checklist. Never reuse a record, a MAC or an NVS
image. Do not flash a board whose MAC is the protected development unit.

## 5. Stop conditions

- The identified MAC is the protected development unit.
- The chip is not ESP32-C3 or the flash is not 4 MB.
- The kit manifest or a part hash does not match.
- The application region is non-blank and no reviewed `--allow-nonblank` exists.
- The port is owned by another process (the live bridge, a diagnostic, another tool).
- Any read-back hash mismatch.
- The board fails the functional checklist.

No firmware is flashed by this runbook until the Product Owner authorizes each board.
