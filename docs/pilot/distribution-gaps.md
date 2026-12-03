# Known distribution gaps — Pilot Edition 0.3.0

Date: 2026-12-03. These are recorded gaps, not hidden limitations. The pilot can proceed with them
only if the Product Owner accepts them for the three devices.

## 1. No enclosure model is available — BLOCKER for a printed shell

`hardware/enclosure/` contains only `README.md`. There is **no STL, STEP, 3MF, dimensions sheet,
print profile, assembly note or assembled photo**. The three pilots therefore cannot be distributed
with a printable enclosure from this repository.

Consequences:

- A colleague who wants a shell must design or source one independently.
- Do not present an unofficial model as the project's enclosure.
- If a model is produced later, it must keep the USB-C connector usable without disassembly, expose
  the TTP223 pad and fit the 1.28" round panel. Add the model under `hardware/enclosure/` with its
  license and print settings before calling it distributable.

This is a distribution gap, not a firmware or software failure. The devices can be handed over
without a shell if that is acceptable.

## 2. Windows native validation is pending — NOT VERIFIED

The 0.3.0 Windows x64 archive is **cross-built from Linux x64** (`BUILD-INFO.json`:
`nativeBuild:false`, `nativeValidation:false`). The named-pipe host is compiled on first install with
the in-box .NET Framework compiler.

A Linux mock is not Windows validation. Before claiming Windows support, record a native Windows
10/11 install, named-pipe/token/ACL test, COM discovery with the real board, plugin install into a
real JSON/JSONC configuration, startup-after-login, single-instance and clean shutdown.

## 3. Blank-board provisioning is not hardware-executed — NOT VERIFIED

The kit, manifest, hashes, dry-run and read-back logic are verified on the host. **No new board has
been flashed in this phase.** The three cards have not been provisioned. Each flash needs explicit
Product Owner approval for that board, its MAC and the kit manifest digest.

## 4. Firmware identity — accepted limitation

The pilot uses the validated **experimental multi-session** application `e7149e62…` (419 696 B,
firmware version 0.2.0). RC1 `dd7d1d57…` remains frozen and is not used. The USB handshake/RX blocker
is **not** declared resolved; the VMware environment is not the reference. No firmware source was
changed for 0.3.0.

## 5. Node.js is a prerequisite, not bundled

The host packages require Node.js 22+. The installers detect it and print instructions; they never
install it silently. A future package could bundle the Node runtime, but that would add its MIT and
third-party notices and a larger archive.

## 6. Unsigned archives

The ZIP/tar.gz are unsigned. SmartScreen, Defender and script-policy warnings must be documented and
never bypassed. No code-signing certificate is configured.

## 7. Phase 6 gates remain open

Cold boots, USB reconnections, soak, endurance, six-screen panel measurements and performance
validation remain Phase 6 gates on a native physical host. The manufacturing checklist is a short
functional check, not that acceptance. No VMware USB campaign is part of this pilot.

## 8. The preserved firmware binary embeds build paths — BLOCKER for handing over the kit

The validated `firmware.bin` (`e7149e62…`) contains absolute source paths from the Arduino core
build, including the build operator's home directory (for example
`/home/<operator>/.platformio/packages/framework-arduinoespressif32/...`). They are diagnostic
strings compiled into the image. There is no token, key, prompt or OpenCode data in them, but the
account name is personal data under this project's rules.

- The Linux and Windows host packages are clean; the audit passes them. They contain no firmware
  binary, no firmware manifest and no provisioning script. The kit is a separate internal artifact
  and is not part of the colleague packages.
- The provisioning kit is affected. See [the firmware privacy note](firmware-privacy.md) for the
  exact strings and the residual risk on the devices. A binary patch would change the validated
  image without validation, so it is forbidden.
- Options for the Product Owner:
  1. Accept the closed-pilot risk: the kit stays with the Product Owner, and the three boards are
     handed to colleagues. The strings remain in the device flash.
  2. Authorize a path-clean rebuild with `-ffile-prefix-map` at build time, record its new SHA-256
     and validate it on one board. The original `e7149e62…` stays preserved; the new image is not
     claimed to be the validated one.
  3. Keep the kit internal until one of the above is chosen.
- Do not flash a board from this kit until that decision is recorded. No flash is authorized by this
  document.

## 9. Device-specific data is deliberately absent

The packages contain no board MAC, provisioning record, NVS image, full flash dump, personal token,
API key, model, MCP configuration or OpenCode data. Each colleague installs their own configuration.
Provisioning records stay in the local `release/provisioning-records/` directory and are never
published in an archive.
