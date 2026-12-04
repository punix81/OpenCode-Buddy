# Blank ESP32-C3 provisioning kit (Pilot Edition 0.3.0)

This kit installs OpenCode Buddy on a **new, unused ESP32-C3 Super Mini**. It is not an
application-only update: a blank board has no compatible bootloader, partition table or OTA selector.

**No flash is authorized by this document or by the scripts.** Each board needs the Product Owner's
explicit approval for that board, after the dry-run has been reviewed.

## 1. What the kit writes

All values come from `firmware/platformio.ini` (`espressif32@6.5.0`,
`esp32-c3-devkitm-1`, Arduino), the real build outputs in
`firmware/.pio/build/supermini/`, and the Arduino framework partition defaults.

| Part | File | Offset | Size | SHA-256 |
| --- | --- | --- | --- | --- |
| Second-stage bootloader | `bootloader.bin` | `0x0` | 13 200 B | `b800a76c85c19db0bf5e40331d11736feae2c783d70d36f4d2b6fd8bda0ec32e` |
| Partition table | `partitions.bin` | `0x8000` | 3 072 B | `148b959cbff1c38aa8e1d5c0ba9d612c54997b945e56a63f41223eef650653a1` |
| OTA selector (`otadata` content) | `boot_app0.bin` | `0xe000` | 8 192 B | `f94c5d786a7a8fab06ac5d10e33bf37711a6697636dc037559ea19cc410a17f0` |
| Application | `firmware.bin` | `0x10000` | 419 696 B | `e7149e622e92dd6fc19c39af72bc6c8b868c34d6381fddb818da3129a0d9fcac` |

Flash settings (as built and as written): `dio`, `80m`, `4MB`, `115200` baud for provisioning. The
Arduino builder maps the board's `qio` configuration to `dio`, and the preserved images carry
`dio` in their headers; the kit passes these values to `--flash_mode`/`--flash_freq`/`--flash_size`
so the written bytes match the verified files exactly. The write uses `--no-stub`
and `--no-compress`, matching the validated application-only procedure; a higher baud can be
requested explicitly but is not the default.

> **Note for the frozen 0.3.0 kit.** The 0.3.0 kit archive keeps the manifest that declared `qio`;
> it is blocked for handover and must be regenerated from this manifest before any handover.

The application is the **validated multi-session image** `e7149e62…` that already runs on the
development unit. It is preserved byte-for-byte. RC1 `dd7d1d57…` remains untouched and is not used
here. The firmware reports version `0.2.0`; `0.3.0` is the host distribution version.

### Partition layout (4 MB)

| Name | Type | Subtype | Offset | Size |
| --- | --- | --- | --- | --- |
| `nvs` | data | nvs | `0x9000` | `0x5000` |
| `otadata` | data | ota | `0xe000` | `0x2000` |
| `app0` | app | ota_0 | `0x10000` | `0x140000` |
| `app1` | app | ota_1 | `0x150000` | `0x140000` |
| `spiffs` | data | spiffs | `0x290000` | `0x160000` |
| `coredump` | data | coredump | `0x3f0000` | `0x10000` |

### What is never written

- `nvs` at `0x9000` — language, quiet mode, last screen. Each board keeps its own identity.
- `app1`, `spiffs`, `coredump` — unused and left factory-erased.
- No full 4 MiB dump, no personal backup, no personal configuration is ever read or cloned.

## 2. Prerequisites

- A new ESP32-C3 Super Mini with 4 MB flash, wired exactly as `hardware/wiring.md`.
- A USB-C **data** cable. A charge-only cable produces no `303a:1001` device.
- Node.js 22+ for the scripts (the kit scripts do not need npm packages).
- esptool. The repository venv carries PlatformIO's esptool 4.5.1; a newer esptool (5.x) is also
  acceptable if its command syntax is verified. The script prints the exact tool it will use.
- On Linux, the operator must be able to open the serial port (`dialout` group). No sudo is needed
  by the script itself; esptool does not require root for `/dev/ttyACM*`.

## 3. Build and verify the kit

```sh
node scripts/build-firmware-kit.mjs
# -> release/opencode-buddy-provisioning-kit-0.3.0/
#    manifest.json, the four .bin files, provision-esp32.mjs, README.md, LICENSE,
#    THIRD_PARTY_NOTICES.md, SHA256SUMS and .tar.gz/.zip archives with .sha256
```

The builder refuses to stage anything if a source file does not match the manifest size and
SHA-256. It re-verifies the staged copy from disk. It never flashes.

The kit's `SHA256SUMS` covers every staged file except itself. Verify it before copying the kit to a
workshop computer:

```sh
cd opencode-buddy-provisioning-kit-0.3.0
sha256sum -c SHA256SUMS
```

## 4. Identify the board (read-only)

Connect exactly one new board. Start with a read-only identification; nothing is written:

```sh
node provision-esp32.mjs --kit . --board-id BUDDY-PILOT-01 \
  --port /dev/ttyACM0 --register --apply-register
```

- `--register` reads the chip, flash size and MAC with esptool and writes
  `provisioning-records/BUDDY-PILOT-01.json` outside the kit by default (`release/provisioning-records`).
- It refuses a chip other than ESP32-C3 or a flash size other than 4 MB.
- It refuses to overwrite a record with a different MAC. A board id belongs to exactly one MAC.
- The record is the board's manufacturing identity; it is not copied into another board.

On Windows the port is `COMx`; the rest of the command is identical.

## 5. Dry-run the exact plan

```sh
node provision-esp32.mjs --kit . --board-id BUDDY-PILOT-01 \
  --port /dev/ttyACM0 --dry-run
```

The dry-run verifies the kit, identifies the board, reads the current application region, and prints
the manifest SHA-256 and the exact esptool commands. It writes nothing to flash. A non-blank
application region is reported; provisioning it requires `--allow-nonblank` and a reviewed reason.

## 6. Authorized write (one board at a time)

Only after the Product Owner has approved **this** board and **this** dry-run:

```sh
node provision-esp32.mjs --kit . --board-id BUDDY-PILOT-01 \
  --port /dev/ttyACM0 --apply \
  --confirm-board BUDDY-PILOT-01 \
  --confirm-manifest <manifest SHA-256 printed by the dry-run> \
  --expect-mac <MAC printed by the dry-run>
```

The command writes the four parts with `--no-compress`, reads each region back independently,
compares the SHA-256, then resets the board and confirms the chip identity again. It writes
`provisioning-records/BUDDY-PILOT-01.json` with `status: verified` only when every read-back matches.
A mismatch is a failure, never a warning.

The script refuses to run when:

- the kit or the manifest digest does not match;
- the board record, `--confirm-board`, `--confirm-manifest` or `--expect-mac` does not match;
- the chip is not ESP32-C3 or the flash is not 4 MB;
- a process already owns the serial port (Linux `fuser` check);
- the application region is non-blank without `--allow-nonblank`.

## 7. After the write

1. Disconnect and reconnect the board (normal USB enumeration).
2. Confirm the board appears as `303a:1001`.
3. Install the host package and start the bridge; the device must reach `READY` and show LIVE
   OpenCode data.
4. Complete the per-board checklist in `docs/pilot/manufacturing-checklist.md`.
5. Store the provisioning record with the board's serial number in the manufacturing log. The
   record is evidence for that board; do not merge records.

## 8. Failure handling

- A write failure leaves a partially provisioned board. Do not erase the whole flash: re-run the
  same authorized write and verify the read-back. NVS is still untouched.
- A read-back mismatch is a hard failure. Re-run the write once; if it fails again, stop and record
  the board as failed. Do not ship it.
- A board that does not enumerate may be in download mode or have a charge-only cable. Check the
  cable and `lsusb` / Device Manager first; do not rewire.
- Never use the full personal dump from the development unit as a recovery image for a new board.

## 9. Why the application-only procedure is not enough

The Phase 4.1/RC1 application-only procedure writes `0x10000` and nothing else. It assumes a
compatible bootloader at `0x0`, the partition table at `0x8000` and a valid OTA selector at `0xe000`.
A blank board has none of them, so an application-only write would not boot. This kit writes those
three parts plus the same application.

## 10. Status and limitations

- **VERIFIED (host)**: manifest, hashes, sizes, partition layout, kit staging and dry-run logic are
  derived from the real build outputs and checked by automated tests.
- **NOT VERIFIED (hardware)**: no new board has been provisioned in this phase. A flash requires
  explicit approval per board.
- **NOT VERIFIED (native Windows)**: the scripts are cross-platform but were exercised on Linux only.
  A native Windows provisioning run remains a manufacturing step to record.
- No Wi-Fi, Bluetooth, telemetry or remote update is installed by this kit.
