# OpenCode Buddy — Schnellstart (Deutsch)

**Pilot Edition 0.3.0.** OpenCode Buddy ist ein kleiner runder Bildschirm, der zeigt, was Ihr
OpenCode-Agent gerade tut: denken, Werkzeuge aufrufen, auf eine Freigabe warten, fehlschlagen,
komprimieren oder fertig werden. Er ist eine Anzeige und eine Anfragefläche. Er erteilt niemals
selbst eine Freigabe.

Ihr Buddy ist bereits zusammengebaut und provisioniert. **Flashen Sie ihn nicht.** Die Firmware ist
das validierte Image `e7149e62…` (Firmware-Version 0.2.0, Protokoll v1). Die Host-Distribution ist
0.3.0.

## 1. Im Lieferumfang

- Ein zusammengebauter OpenCode Buddy (ESP32-C3 Super Mini, rundes 1,28"-Display, Touch-Pad).
- Ein USB-C-**Datenkabel**. Ein reines Ladekabel funktioniert nicht.
- Diese Kurzanleitung und die Gestenkarte.

WLAN und Bluetooth sind deaktiviert. USB überträgt Strom und Daten. Das Gerät sendet nichts ins
Netzwerk.

## 2. Voraussetzungen

| Element | Anforderung |
| --- | --- |
| Computer | Linux x64 oder Windows 10/11 x64 |
| Node.js | **22 oder neuer**, vor der Installation einrichten |
| OpenCode | Version 2 (geprüft mit 2.4.1; die Windows-Basis verwendete 2.4.2) |
| USB | ein freier USB-Anschluss und ein Datenkabel |
| Rechte | ein normales Benutzerkonto; **keine Administrator- oder Root-Rechte** |

Node.js prüfen:

```sh
node --version    # v22.x oder neuer
```

Falls Node.js fehlt:

- Windows: LTS-Version von <https://nodejs.org> installieren oder
  `winget install OpenJS.NodeJS.LTS` ausführen, dann PowerShell neu öffnen.
- Linux: Distributionspakete oder das offizielle Node.js-LTS-Archiv verwenden. Deaktivieren Sie
  weder TLS-Prüfung noch Unternehmens-Proxy, um Node.js zu installieren.

Ohne das OpenCode-Plugin bleibt das Display OFFLINE. OpenCode funktioniert weiter, wenn der Buddy
fehlt.

## 3. Anschließen

1. Verbinden Sie den Buddy mit dem USB-C-Datenkabel.
2. Das Display zeigt das Buddy-Gesicht und eine Quellenzeile.
3. In den ersten Sekunden kann `OFFLINE` oder `STALE` erscheinen, bis Bridge und Plugin laufen.

Unter Linux muss Ihr Benutzer den seriellen Port öffnen dürfen. Üblich ist:

```sh
sudo usermod -aG dialout "$USER"
# danach abmelden und wieder anmelden
```

Starten Sie die Bridge niemals als root. Unter Windows erscheint die Karte als COM-Port; für das
native USB-CDC-Gerät ist normalerweise kein Treiber nötig.

## 4. Host-Software installieren

Archive zuerst entpacken und die SHA-256 gegen den veröffentlichten Wert prüfen. Der Installer ist
standardmäßig ein **Probelauf**: Er zeigt die Änderungen und schreibt nichts, bis Sie `--apply`
(Linux) oder `-Apply` (Windows) hinzufügen.

### Linux (Benutzerbereich, ohne sudo)

```sh
tar -xzf opencode-buddy-0.3.0-linux-x64.tar.gz
cd opencode-buddy-0.3.0-linux-x64

# 1. Probelauf
./linux/install.sh --plugin-project /pfad/zu/ihrem/projekt

# 2. Anwenden
./linux/install.sh --plugin-project /pfad/zu/ihrem/projekt --apply

# 3. Bridge starten
~/.local/share/opencode-buddy/bin/opencode-buddy
```

- Standardpräfix: `~/.local/share/opencode-buddy`.
- Der Plugin-Eintrag wird in `opencode.json` oder `opencode.jsonc` dieses Projekts eingetragen.
  Andere Plugins, Provider, MCP-Server, Skills und Agents bleiben erhalten; vorher wird eine
  zeitgestempelte Sicherung geschrieben.
- Verwenden Sie `--plugin-global` statt `--plugin-project` nur, wenn das Plugin für alle Projekte
  gelten soll. Das ändert die OpenCode-Benutzerkonfiguration; lesen Sie zuerst den Probelauf.
- Optionaler systemd-**Benutzerdienst** (ohne sudo):

  ```sh
  ./linux/install-service.sh --apply
  systemctl --user status opencode-buddy.service
  ```

  Ohne `--apply` wird nur der Plan angezeigt. Zum Entfernen den Deinstaller verwenden.

### Windows (Benutzerbereich, ohne Administrator)

```powershell
Expand-Archive .\opencode-buddy-0.3.0-win32-x64.zip -DestinationPath .
cd .\opencode-buddy-0.3.0-win32-x64

# 1. Probelauf
powershell -ExecutionPolicy Bypass -File .\windows\install.ps1 `
  -PluginProject C:\pfad\zu\ihrem\projekt

# 2. Anwenden
powershell -ExecutionPolicy Bypass -File .\windows\install.ps1 `
  -PluginProject C:\pfad\zu\ihrem\projekt -Apply

# 3. Bridge starten
& "$env:LOCALAPPDATA\opencode-buddy\bin\opencode-buddy.cmd"
```

- Standardpräfix: `%LOCALAPPDATA%\opencode-buddy`.
- Das erste `-Apply` kompiliert den Named-Pipe-Host für den aktuellen Benutzer mit dem in Windows
  enthaltenen .NET-Framework-Compiler. Dafür sind keine Administratorrechte und kein Download nötig.
- `-AutoStart` legt zusätzlich einen versteckten Benutzer-Autostart-Eintrag an. Das erstellt keinen
  Dienst und erfordert keine Erhöhung.
- Das ZIP ist nicht signiert. Befolgen Sie die üblichen SmartScreen- und Skriptrichtlinien Ihrer
  Organisation. Deaktivieren Sie weder Defender noch SmartScreen oder die TLS-Prüfung.

Das Windows-Paket ist für den Piloten vorbereitet und plattformübergreifend gebaut; **die native
Validierung genau dieses 0.3.0-Archivs steht noch aus**. Wenn Windows ein Problem meldet, brechen Sie
ab und senden Sie die Diagnoseausgabe.

## 5. OpenCode konfigurieren

Der Installer ändert nur das Array `plugins` (oder das ältere `plugin`) und legt eine Sicherung an.
Für eine manuelle Änderung den installierten Plugin-Ordner eintragen:

```json
{
  "plugins": [
    "C:/Users/<sie>/AppData/Local/opencode-buddy/app/plugin/opencode-buddy"
  ]
}
```

Der Pfad muss ein **Ordner** sein, keine Datei. Starten Sie OpenCode nach der Änderung neu, damit der
Server das Plugin lädt. Führen Sie `opencode service restart` nicht aus, während eine Agent-Sitzung
läuft: Das beendet diese Sitzung.

Das Plugin läuft im OpenCode-Server und leitet nur normalisierte, gefilterte Zustände an die lokale
Bridge weiter. Es sendet weder Prompts, Antworten, Werkzeugargumente, Dateiinhalte noch Pfade an das
Gerät.

## 6. Die sieben Bildschirme

Einmal tippen, um weiterzublättern. Die Anzeige unten zeigt die Position.

| # | Bildschirm | Was Sie sehen |
| --- | --- | --- |
| 1 | **BUDDY** | Ausdruck und Zustand, Modell/Agent, Quellenzeile (`LIVE`, `MOCK`, `OFFLINE`, `STALE`), Ruhemodus, Anzahl der Hinweise. |
| 2 | **SESSION** | Laufzeit, Modell/Agent, Zustand, Anzahl aktiver Sitzungen. Die Stoppuhr bleibt beim Endwert stehen. |
| 3 | **TOKENS** | `SESSION TOTAL` mit blauem Eingabe- und lilafarbenem Ausgabeanteil. Das ist der Sitzungsverbrauch, kein Kontextprozentsatz. `CTX --`, solange keine geprüfte Belegung existiert. |
| 4 | **TOOLS** | Zähler für erledigt, fehlgeschlagen und laufend mit sechs beschrifteten Kategoriebalken. Werkzeugargumente und Pfade werden nie gezeigt. |
| 5 | **MCP-RADAR** | MCP-Server online / gesamt auf zwei Umlaufbahnen, `n/total shown` bei einer Teilliste und wechselnde Aliase. |
| 6 | **SYSTEM** | USB-Host, Bridge-Bereitschaft, OpenCode-Verfügbarkeit/-Version, Firmware, Bridge-Version, Protokoll-Major und ein Diagnosecode. |
| 7 | **SESSIONS** | Bis zu drei sichtbare Zeilen eines Vier-Zeilen-Fensters, stabile Aliase `S01`…, Modell/Status/Tokens je Sitzung, Fokuszeile, Summe und eine AUTO/MANUAL-Zeile. |

Fehlende Werte zeigen zwei Striche. Null ist ein echter Wert. Nichts auf dem Bildschirm ist ein
Prompt oder eine Datei.

## 7. Die fünf Gesten

| Geste | Ausführung | Aktion |
| --- | --- | --- |
| **Kurzer Tipp** | Kurz drücken und loslassen | Nächster Bildschirm. |
| **Doppeltipp** | Zwei kurze Tipps innerhalb von 350 ms | Zurück zu BUDDY. |
| **Dreifachtipp** | Drei kurze Tipps; das zweite Loslassen wartet 240 ms | Nächste Sitzung und Bildschirm SESSIONS. Wechselt in den **MANUAL**-Fokus. Nach der letzten Sitzung zurück zu **AUTO**. |
| **Langer Druck** | Mindestens 1,5 s halten, dann loslassen | Ruhemodus ein/aus (Bewegung stoppt, Daten laufen weiter). |
| **Sehr langer Druck** | 5 s halten | Lokale Einstellungen zurücksetzen (Sprache, Ruhemodus, letzter Bildschirm) und zurück zu **AUTO**. Ein Hinweis bestätigt es. |

Nach 60 Sekunden ohne Berührung kehrt ein Dashboard zu BUDDY zurück. Diese Rückkehr ist im Ruhemodus
ausgesetzt.

Das Touch-Pad liegt hinter der Hülle: Drücken Sie die Mitte des Gesichts, nicht den Rand. Eine
Freigabe wird nie durch eine Geste erteilt; erteilen oder verweigern Sie sie in OpenCode.

## 8. AUTO- und MANUAL-Fokus

Mehrere OpenCode-Clients oder Sitzungen können gleichzeitig laufen. Die Bridge wählt eine
**Fokus**-Sitzung.

- **AUTO (Standard)** — die Sitzung mit der höchsten Priorität gewinnt: eine offene Freigabe oder
  Frage steht vor Fehler, Wiederholung, Komprimierung, Arbeit, Denken, Generierung, Erfolg,
  Unterbrechung und Leerlauf. Bei gleicher Priorität gewinnt die zuletzt aktualisierte Sitzung, mit
  einer 5-Sekunden-Sperre gegen Oszillieren. Eine neue Freigabe übernimmt sofort den Fokus.
- **MANUAL** — ein Dreifachtipp fixiert die nächste Sitzung. Eine Freigabe oder Frage in einer anderen
  Sitzung übernimmt vorübergehend den Bildschirm; nach dem Auflösen kehrt die Anzeige zur Fixierung
  zurück. Schließt sich die fixierte Sitzung oder verschwindet sie, fällt die Bridge auf AUTO zurück.
  Ein sehr langer Druck oder ein Bridge-Neustart führt ebenfalls zu AUTO.

Der Bildschirm SESSIONS zeigt den Modus (`AUTO` oder `MANUAL FOCUS Sxx`) und den Aliasbereich. Eine
getrennte Sitzung bleibt fünf Minuten als OFFLINE sichtbar, übernimmt nie den Fokus und zählt nie als
aktiv.

## 9. Optionaler Autostart

- Linux: `./linux/install-service.sh --apply` schreibt und aktiviert einen systemd-**Benutzerdienst**.
  Prüfen mit `systemctl --user status opencode-buddy.service`; Protokolle mit
  `journalctl --user -u opencode-buddy.service`.
- Windows: Installer erneut mit `-AutoStart -Apply` ausführen. Er schreibt
  `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\opencode-buddy.vbs`, das die Bridge bei der
  nächsten Anmeldung versteckt startet. Entfernen Sie es mit dem Deinstaller oder durch Löschen der
  Datei.

Die Bridge ist optional: OpenCode funktioniert weiter, wenn Buddy oder Bridge fehlen.

## 10. Diagnose

Starten Sie die schreibgeschützte Diagnose. Sie öffnet den seriellen Port nicht, schreibt keine Datei
und nutzt kein Netzwerk.

```sh
# Linux
./linux/doctor.sh

# Windows
powershell -ExecutionPolicy Bypass -File .\windows\doctor.ps1
```

Geprüft werden Node.js, die Buddy-Konfiguration, die OpenCode-CLI, die IPC-Laufzeit samt Sperre, das
Espressif-USB-Gerät und Ihre seriellen Berechtigungen. Ein fehlendes Gerät ist eine Warnung, kein
fataler Fehler. Mit `--json` (Linux) ist die Ausgabe maschinenlesbar.

Nur aus einem Quell-Checkout hat die Bridge zusätzlich eine Link-Diagnose:

```sh
cd bridge && npm run diagnose
```

`npm run diagnose` öffnet den Port; stoppen Sie zuerst die LIVE-Bridge. Niemals zwei Prozesse auf
demselben seriellen Port. Die gepackte Distribution verwendet die schreibgeschützte Diagnose oben.

## 11. Fehlerbehebung

| Symptom | Prüfen |
| --- | --- |
| Kein Gerät gefunden | USB-**Datenkabel** verwenden, anderen Anschluss testen, `lsusb` (Linux) oder Geräte-Manager → Anschlüsse (Windows) prüfen. Das Gerät ist `303a:1001`. |
| `permission denied` unter Linux | Benutzer zu `dialout` hinzufügen, dann ab- und wieder anmelden. Nicht als root starten. |
| `could not open port` / belegt | Ein anderer Prozess besitzt den Port. Alte Bridge oder Diagnose zuerst beenden; zwei Prozesse dürfen ihn nie teilen. |
| Display bleibt OFFLINE | Läuft die Bridge? Ist das Plugin im verwendeten Projekt konfiguriert? OpenCode normal neu starten. Diagnose ausführen. |
| Display zeigt ein anderes Projekt | Mehrere OpenCode-Clients teilen eine Bridge. Mit Dreifachtipp die gewünschte Sitzung fixieren; AUTO kehrt zur höchsten Priorität zurück. |
| Freigabe sichtbar, aber nichts passiert | In OpenCode erteilen oder verweigern. Der Buddy ist Anzeige und Anfragefläche, niemals Freigabeinstanz. |
| Bildschirm eingefroren oder falsche Sprache | Ein sehr langer Druck setzt lokale Einstellungen zurück. Wenn es bleibt, Gerät neu anstecken und Bridge-Protokoll prüfen. |
| Autostart funktioniert nicht | Linux: `systemctl --user status opencode-buddy.service` und Journal. Windows: Autostart-Datei und Launcher-Pfad prüfen. |
| Named-Pipe-Fehler unter Windows | `windows\install.ps1 -Apply` erneut ausführen, damit der Pipe-Host kompiliert wird; prüfen, ob bereits ein `opencode-buddy` läuft. |

Beheben Sie einen USB-Handshake nicht durch höhere Timeouts oder größere Puffer. Das Selbstecho des
ESP32-C3 beim Kaltstart ist eine bekannte Einschränkung; Firmware und Bridge erholen sich bereits
davon.

## 12. Aktualisieren, Zurückrollen und Deinstallieren

- **Aktualisieren** — neues Archiv entpacken und den Installer mit demselben Präfix und Plugin-Ziel
  ausführen. Die vorherige App bleibt für ein Rollback erhalten.
- **Zurückrollen** — Linux: `./linux/install.sh --rollback --apply`; Windows:
  `.\windows\rollback.ps1 -Apply`. Die App wird zurückgetauscht; die ersetzte Version wird zum neuen
  Rollback-Ziel. Plugin-Eintrag, Autostart, Unit und Einstellungen bleiben unverändert.
- **Deinstallieren** — Linux:

  ```sh
  ./linux/uninstall.sh --plugin-project /pfad/zu/ihrem/projekt --apply
  ```

  Windows:

  ```powershell
  .\windows\uninstall.ps1 -PluginProject C:\pfad\zu\ihrem\projekt -Apply
  ```

  Der Deinstaller entfernt nur die Buddy-App, ihre vorherige Kopie, ihre Launcher, den passenden
  Plugin-Eintrag und unveränderte Autostart-/Unit-Dateien, die er selbst angelegt hat. OpenCode,
  andere Plugins, MCP-Server, Benutzerkonfiguration, Einstellungen und Sicherungen bleiben erhalten.
  Die Firmware wird nie gelöscht.

## 13. Datenschutz

- Das Gerät erhält nur normalisierte Zustände, Zähler und Aliase. Es erhält nie Prompts, Antworten,
  Werkzeugargumente, Shell-Befehle, Dateiinhalte, Pfade, Sitzungs- oder Anfrage-IDs.
- Das Host-Paket enthält kein persönliches Token, keinen API-Schlüssel, kein Modell, keine
  MCP-Konfiguration, keinen Pfad, keine OpenCode-Daten und keine Flash-Sicherung. Jeder Benutzer
  installiert seine eigene Konfiguration.
- Keine Telemetrie, keine Fernausführung, keine automatische Freigabe, kein Netzwerkdienst.
- Diagnosen sind optional, lokal und bereinigt.

## 14. Lizenzen und Support

Das Projekt steht unter der MIT-Lizenz. Hinweise Dritter und die SBOM liegen im Archiv
(`THIRD_PARTY_NOTICES.md`, `THIRD_PARTY_LICENSES/`, `sbom.cdx.json`). Die Firmware bindet den
Arduino-Core (LGPL-2.1), ESP-IDF (Apache-2.0), LovyanGFX (BSD-2) und ArduinoJson (MIT); Quelle und
Neubau-Anleitung stehen im Repository.

Für ein Pilotproblem senden Sie die Diagnoseausgabe und die genaue Distributionsversion (`0.3.0`),
niemals Tokens, Konfiguration oder persönliche Daten.
