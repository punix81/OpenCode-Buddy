# Physical host handover — provisioning BUDDY-01/02/03 (native Windows)

Date: 2026-12-04. **Internal document for the Product Owner and the assistant running on the
native Windows PC.** The complete procedure runs on a **native physical Windows 10/11 x64**
machine. Never on a VM, never under VMware, never with USB-redirection, never with WSL USB
passthrough, never with VMware USB diagnostics or VMware campaigns of any kind.

Nothing in this document authorizes a flash by itself. Writing to a board requires the Product
Owner's explicit approval **for that board**, given in person or in a written message that the
assistant can read, only after the evidence in §6 has been presented.

---

## 1. What is transferred (Ensemble A and Ensemble B, never mixed)

**Ensemble A — user install (host package validation)**

- `opencode-buddy-0.3.0-win32-x64.zip` and `opencode-buddy-0.3.0-win32-x64.zip.sha256`
- `quickstart-fr.md`
- `windows-native-validation.md` (the 9-step native validation procedure)

**Ensemble B — private fabrication kit (Product Owner only)**

- `bootloader.bin` (`0x0000`, 13 200 B) · `partitions.bin` (`0x8000`, 3 072 B) ·
  `boot_app0.bin` (`0xe000`, 8 192 B) · `firmware.bin` (`0x10000`, 419 696 B)
- `manifest.json` (kit manifest) · `SHA256SUMS` · `BUILD-INFO.json`
- `provision-esp32.mjs` and `lib\provisioning.mjs` (the provisioning tool)
- `PROVISIONING.md` (fabrication instructions) · `privacy-report.md` ·
  `software-validation-report.md`

Do not add: any NVS image, any personal flash backup, any full dump, any provisioning record from
another board, any token, any `opencode.json`, any account credential.

## 2. Verify the transfer (no port is opened in this step)

On Windows PowerShell:

```powershell
# Ensemble A
Get-FileHash .\opencode-buddy-0.3.0-win32-x64.zip -Algorithm SHA256
# Must equal: b8e9f367d61e15170818510441e68658f0189bf120e461ceef2772966a83ccfa

# Ensemble B — every file listed in SHA256SUMS
Get-FileHash .\bootloader.bin   -Algorithm SHA256   # must equal: b800a76c…
Get-FileHash .\partitions.bin   -Algorithm SHA256   # must equal: 148b959c…
Get-FileHash .\boot_app0.bin    -Algorithm SHA256   # must equal: f94c5d78…
Get-FileHash .\firmware.bin     -Algorithm SHA256   # must equal: effd6bdd…
Get-FileHash .\manifest.json    -Algorithm SHA256   # must equal: 5c30b8eb7155bdb572c72ec3b47f711a818db2187ae7baec0c030c28a7049dc
```

Compare with the full `SHA256SUMS` (or `certutil -hashfile <file> SHA256`). If any mismatch: STOP,
transfer again, do not proceed.

## 3. Prerequisites on the Windows host

- Node.js **22 or newer**: `node --version` must print `v22.x` or newer. Use only approved
  package sources (e.g. the organization's Nexus mirror); never disable TLS.
- Python (only needed if esptool is not driven through PlatformIO): `python --version`.
- esptool, resolvable in one of these ways (pick ONE; the tool prints which it uses):
  1. `--esptool PATH` — explicit path to `esptool.py` or `esptool.exe` you trust (Python module).
  2. PlatformIO installed: bundled `%USERPROFILE%\.platformio\packages\tool-esptoolpy\esptool.py`,
     used together with `--python python` (default is `python3`; on Windows it is usually
     `python`). The tool falls back to this automatically when present.
  3. `esptool.py` in `PATH` (only if you installed it yourself, from an approved source).
  4. `python -m esptool` — pass `--python python` and ensure `python -m esptool version` works.
- A normal (non-admin) user account is enough; esptool does not need elevation.
- Nothing else. No driver, no VM, no USB tree change, no firmware, no NVS tool.

Quick check:

```powershell
node --version
python --version   # or py --version, only if used
esptool.py version  # only if option 3; otherwise rely on --esptool/--python or PlatformIO
```

## 4. Identify the connected boards — without writing anything

1. Open **Device Manager → Ports (COM & LPT)**.
2. Connect one board at a time with a USB **data** cable. An entry `USB Serial Device (COM<n>)`
   (VID `303a`, PID `1001`) appears. Note `COM<n>`.
3. Connect the remaining boards one at a time and note their ports.
4. Label the boards physically (e.g. stickers) **after** step 5, not before.

Read-only identification of each candidate port:

```powershell
cd .\B-fabrication-privee
node provision-esp32.mjs --kit . --board-id BUDDY-TEST --port COM3 --register --records .\records
```

This runs the tool in **register dry-run** mode: it reads chip/flash/MAC and prints a record, but
**writes nothing**. The board is reset by the tool during identification (esptool's `flash_id`
performs a reset — this does **not** write the flash; the display may blink briefly).

Possible outputs:

- `board chip=ESP32-C3 flash=4MB mac=<MAC>` → this board is a candidate for BUDDY-01/02/03.
- `board chip=ESP32-C3 flash=4MB mac=<MAC> PROTECTED_DEVELOPMENT_UNIT` → **this is the development
  unit**. Never flash it. Choosing a different board for BUDDY-01/02/03 is mandatory.
- `wrong chip`, `wrong flash size` → not a Super Mini; stop and report.

**Distinguishing BUDDY-01 from the development unit:** the tool prints
`PROTECTED_DEVELOPMENT_UNIT` for the protected development unit and **refuses** both registration
(`--apply-register`) and any flash. A board that does **not** print that label is a new board.
Never rely on physical resemblance; always rely on this identification.

## 5. Protect the development unit (mandatory, before anything else)

- The development unit is the one whose MAC matches the protected set built into the kit; its
  identity is intentionally **not** printed in this document or in the kit.
- The tool refuses to register or flash it (both `--register --apply-register` and `--apply` fail).
- **Double check before every step**: if the tool ever prints `PROTECTED_DEVELOPMENT_UNIT`, stop
  immediately, unplug the development unit, and do not connect another board to the same port until
  the situation is clear.
- Never pass `--allow-nonblank` for any board in this procedure.

## 6. Register BUDDY-01 (after approval of identification; no flash yet)

1. Present the identification evidence to the Product Owner (in person): the printed chip, flash
  size, MAC (the real MAC stays on this machine — it is not pasted into chat, documents or
  screenshots unless the Product Owner explicitly asks for it locally) and which port the board is
  on.
2. If the Product Owner approves registration of this exact board:

```powershell
node provision-esp32.mjs --kit . --board-id BUDDY-01 --port COM4 --register --apply-register --records .\records
```

This writes a fabrication **record** (not a flash): board id, MAC, chip, flash size, kit manifest
SHA-256, firmware SHA-256 and status `registered`. It refuses if this board was already registered
to a different MAC, or if this same MAC is registered under another board id.

3. Do **not** register BUDDY-02 or BUDDY-03 yet; each needs its own approval, in order.

## 7. Dry-run on the fresh board (nothing is written)

```powershell
node provision-esp32.mjs --kit . --board-id BUDDY-01 --port COM4 --dry-run --records .\records
```

Read and keep the output. It shows:

- the four regions to be written: `0x0000 bootloader` · `0x8000 partition-table` ·
  `0xe000 ota-data` · `0x10000 application`, with sizes and SHA-256;
- NVS `0x9000` is **never written**; app1, spiffs and coredump are never written;
- the current application region digest and whether it is blank;
- `registered=yes` (this board's registration matches the kit).

Note: a non-blank application region means this board is **not** a fresh board — stop, report, do
not proceed.

## 8. Verify the kit without opening any port (do this before §6 if unsure)

```powershell
node provision-esp32.mjs --kit . --verify-kit
```

Expected: four `OK` lines (bootloader, partition-table, ota-data, application) with sizes and
SHA-256 printed; exit code 0; **no port is opened, nothing is written**.

This check also re-verifies the binary partition table against the manifest, the ESP image headers
(DIO / 80 MHz / 4 MB), the sector alignment, the container sizes, the `neverWritten` coverage and
the application size against the app0 partition.

## 9. Present the evidence to the Product Owner — locally

Before any write, present to the Product Owner, in person (not via chat unless the Product Owner
explicitly approves it for that board):

- the four target regions: `0x0000` / `0x8000` / `0xe000` / `0x10000`, file names, sizes and
  SHA-256 (from `SHA256SUMS`);
- the real MAC address of BUDDY-01 (read during §4/§6);
- the manifest SHA-256: `5c30b8ebb7155bdb572c72ec3b47f711a818db2187ae7baec0c030c28a7049dc`
  (from `Get-FileHash .\manifest.json -Algorithm SHA256`);
- the fabrication record path under `.\records\BUDDY-01.json`;
- the fact that NVS will never be written;
- the note that the first flash writes **all four parts** (never only `firmware.bin`).

**Wait for the Product Owner's explicit, individual authorization for BUDDY-01 before doing
anything else. Silence is not approval.**

## 10. Provision BUDDY-01 (only after explicit authorization)

```powershell
node provision-esp32.mjs --kit . --board-id BUDDY-01 --port COM4 --apply \
  --confirm-board BUDDY-01 \
  --confirm-manifest 5c30b8ebb7155bdb572c72ec3b47f711a818db2187ae7baec0c030c28a7049dc \
  --expect-mac <MAC printed at §4/§6 for this board> \
  --records .\records
```

The tool will re-verify identity (chip, flash, MAC) before **every** write, before every read-back,
and once more at the final reset. Any mismatch aborts with `recovery-required` or `failed`, and the
record shows exactly what was written, verified or is uncertain. The full sequence writes
bootloader, partition table, OTA selector and application, reads every part back and compares
against the manifest. The final reset reboots the freshly provisioned board.

**The first flash writes the four kit components, never only the application.**

After success, complete the manufacturing checklist, then the Windows native validation
(Ensemble A). Document the result per board. Repeat §4–§10 for BUDDY-02 and BUDDY-03, one at a
time, each with its own identification and its own authorization.

## 11. What is out of scope

- Any VMware/VirtualBox/Hyper-V environment, any USB-redirection, any WSL USB passthrough:
  **stop immediately** in any of those cases.
- Any NVS write, any full/personal backup, any use of the development unit.
- Any "quick" flash of only the application onto a blank board.
- Any attempt to keep or bypass SmartScreen/Defender warnings, or to disable TLS, a proxy, or any
  security control to make a step pass.
- Any firmware rebuild, any version bump, any modification of this kit or Ensemble A.

## 12. Stop conditions (any of these → stop, unplug, report)

- A PROTECTED_DEVELOPMENT_UNIT label; a wrong chip or flash size; a non-blank application region;
  a MAC mismatch vs the record; a `verify-kit` failure; a checksum mismatch; an unexpected COM
  renumbering mid-procedure; an authorization phrase that does not exactly match the board id and
  manifest SHA-256 you were given; any VMware/USB-redirection clue; any request to skip steps.
