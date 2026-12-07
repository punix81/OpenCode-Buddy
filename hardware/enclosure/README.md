# 3D-printable OpenCode Buddy enclosure

![Red and gold OpenCode Buddy with its round display showing Thinking](opencode-buddy-red-gold.png)

*Studio retouch based on a photo of the assembled enclosure. The image illustrates the build, not firmware validation.*

The project owner printed and fitted this enclosure on their Buddy. The original STL exports are provided below. This is the reference build with the ESP32-C3 Super Mini, round 1.28-inch GC9A01 display and TTP223 touch input. Fit on other module variants is not verified.

| File | Contents |
| --- | --- |
| [Body.stl](Body.stl) | Body |
| [EXO.stl](EXO.stl) | EXO model |
| [parts1.stl](parts1.stl) | Parts set 1 |
| [parts2.stl](parts2.stl) | Parts set 2 |
| [parts3.stl](parts3.stl) | Parts set 3 |
| [esp32-c3-enclosure.stl](esp32-c3-enclosure.stl) | ESP32-C3 enclosure |

Download the STL files and open them in your slicer. Use millimetres at 100% scale as a starting point and check the model dimensions against your modules before printing. The supplied exports are STL meshes, not editable CAD sources; print settings and orientations are not specified.

Keep the USB-C data port accessible and leave the touch pad usable through the shell. See the [wiring guide](../wiring.md) and [parts list](../bom.md). The STL files are separate from the Windows/Linux installers and do not contain firmware.
