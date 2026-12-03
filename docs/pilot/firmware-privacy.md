# Firmware privacy note — validated image `e7149e62…`

Date: 2026-12-03. **Internal document.** It is not included in the Linux/Windows colleague packages.

## 1. Scope

The pilot keeps the validated application image:

- file `firmware.bin`
- SHA-256 `e7149e622e92dd6fc19c39af72bc6c8b868c34d6381fddb818da3129a0d9fcac`
- size 419 696 B
- firmware version 0.2.0, protocol major 1

No firmware was rebuilt, patched or flashed for this correction. The provisioning kit remains an
internal manufacturing artifact; it is not published and is not part of the colleague packages.

## 2. What is embedded

The binary contains absolute source paths from the Arduino core build, compiled into diagnostic
strings by `__FILE__` in assert/log macros. They include the build operator's home directory, for
example:

```text
/home/<operator>/.platformio/packages/framework-arduinoespressif32/cores/esp32/esp32-hal-cpu.c
/home/<operator>/.platformio/packages/framework-arduinoespressif32/cores/esp32/esp32-hal-gpio.c
/home/<operator>/.platformio/packages/framework-arduinoespressif32/libraries/SPI/src/SPI.cpp
/home/<operator>/.platformio/packages/framework-arduinoespressif32/libraries/Wire/src/Wire.cpp
/home/<operator>/.platformio/packages/framework-arduinoespressif32/libraries/Preferences/src/Preferences.cpp
```

The exact account name is deliberately not reproduced in this repository. The audit derives the
operator's home and user from the current environment and scans the raw bytes of every file, so the
finding is reproducible without hard-coding the path.

The bootloader, partition table and `boot_app0.bin` do **not** contain this path. Only the
application image is affected.

## 3. What is not embedded

No token, API key, IPC secret, prompt, response, tool argument, shell command, file content, model
name, MCP configuration, OpenCode session ID, request ID, NVS image, Wi-Fi credential or personal
settings are in the binary. The strings are build-environment paths only.

## 4. Exposure and residual risk

- The strings are in flash. They are **not** sent over USB, not shown on the panel and not exposed by
  the bridge or plugin.
- Reading them requires physical access to the device and a flash-read tool.
- The residual risk is disclosure of the build account name and the build environment layout. It is
  low severity but conflicts with the project rule that forbids absolute home directories.
- Any device provisioned with this binary carries the same strings, including the three future
  BUDDY-01/02/03 units if they are provisioned with the kit. The host packages do not contain the
  binary.

## 5. Decision and options

Current decision: **keep `e7149e62…`, keep the kit internal, do not publish it, do not rebuild.**
The development unit is protected against writes by the provisioning script (SHA-256 of its
normalized MAC; no plain MAC in the repository).

If the residual risk is not acceptable for the distributed devices:

1. Authorize a path-clean rebuild with `-ffile-prefix-map` (for the framework and project paths).
   This produces a **different** image and SHA-256, which must be validated on one board before the
   other two.
2. Do not patch the existing binary in place: that would create an unvalidated image while claiming
   the validated hash.

If the closed-pilot risk is accepted, record the decision in the manufacturing checklist for each
board. The host packages remain unchanged either way.

## 6. Verification

Local-only check (it prints the operator path; do not paste the output into a report or commit):

```sh
grep -a -o '/home/[^ ]*' firmware/.pio/build/supermini/firmware.bin | head
```

Distribution audit:

```sh
node scripts/audit-distribution.mjs --release release
# host packages: PASS
# kit: firmware.bin home-path finding; use --acknowledge-kit-firmware-paths only for a
# controlled review, never as an approval.
```
