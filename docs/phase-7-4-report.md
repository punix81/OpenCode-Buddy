# Rapport Phase 7.4 — Candidat firmware de distribution path-clean

Date : 4 décembre 2026
Branche locale : `feature/pilot-firmware-clean` (issue de `feature/pilot-distribution` @ `e98ead8`)
Statut : **SOFTWARE ACCEPTED — READY FOR FIRST BOARD PROVISIONING.**
Arrêt avant toute écriture sur une carte et avant toute fusion de la branche.

Classifications : **VERIFIED** = constaté dans cette session · **NOT VERIFIED** = pas de preuve ·
**BLOCKER** = arrêt avant action.

---

## 1. Rotation validée par le Product Owner

**Confirmé (indication du PO du 2026-12-04)** : l'affichage du développement unit fonctionne
correctement avec `kDisplayRotation = 0` ; orientation validée visuellement sur cet exemplaire.
Le candidat est construit avec `kDisplayRotation = 0` (native). Aucune rotation n'a été modifiée
par cette phase ; le code source de rendu et les graphismes sont inchangés.

## 2. Méthode de compilation path-clean

| Étape | Description |
| --- | --- |
| Espace de compilation isolé | `<isolated workspace>/firmware` — copie locale du dépôt au commit `161eab9` (version 0.2.1), **jamais** `firmware/` du dépôt |
| Rebuild complet | aucun objet de `.pio/build` n'a été réutilisé ; les bibliothèques (LovyanGFX 1.2.21, ArduinoJson 7.4.3) ont été recompilées dans l'espace isolé |
| Paquets de compilation | `framework-arduinoespressif32@3.20014.231204`, `espressif32@6.5.0`, `esp32-c3-devkitm-1`, Arduino ; `.platformio` utilisé en lecture seule |
| Neutralisation des chemins | `-ffile-prefix-map`, `-fmacro-prefix-map`, `-fdebug-prefix-map` : workspace, home machine et toolchain home → préfixes neutres (`/opt/pathclean/…`) ; ordre : générique d'abord, spécifique ensuite (vérifié empiriquement avec le compilateur épinglé) |
| Aucun patch binaire | les images conservent uniquement des trames de build absolues neutres |
| Aucun accès device | aucun port ouvert, aucune carte programmée |

## 3. Comparaison des images

| Image | SHA-256 (abrégé) | Taille | Rotation | Rôle |
| --- | --- | --- | --- | --- |
| RC1 gelé `dd7d1d57…` | `dd7d1d57…e12ad` | 413 344 B | 1 | **préservé, inutilisé** |
| Phase 4.1 `2ff67b71…` | `2ff67b71…` | 411 232 B | — | rollback préservé |
| Multi-session Validée `e7149e62…` | `e7149e62…caca` | 419 696 B | 1 | **conservée octet pour octet** (kit 0.3.0, bloqué) |
| Dév rotation 0 `955e1a85…` | `955e1a85…f6cb6` | 419 696 B | 0 | conservée (`.pio/build` remplacé par un build frais uniquement dans l'espace isolé ; l'image est sauvegardée dans `.backups/rotation-native-2026-12-04/`) |
| **Candidat 7.4 — firmware 0.2.1** | **`effd6bdd…e861aa`** | **419 696 B** | **0** | **NOUVEAU** — non hardware-validé |

Bootloader `b800a76c…` (13 200 B) et table de partitions `148b959c…` (3 072 B) : **identiques**
aux artefacts validés précédents (précompilés framework, re-vérifiés). `boot_app0.bin` `f94c5d78…` :
inchangé.

## 4. Version et empreintes du candidat

| Item | Valeur |
| --- | --- |
| Version firmware | **0.2.1** (protocole NDJSON v1 inchangé ; bridge 0.3.0 compatible — handshake, `config.partial`, sessions) |
| Image | `effd6bdd24a26d6e8e1d35078bcb258ae19d59bfb51cdfed81aef90270e861aa` |
| Taille | 419 696 B (identique à l'image validée) |
| RAM | **22 828 B** (identique à l'image validée) |
| Flash utilisée | **384 670 B** (vs 384 614 B — +56 B, lié au nombre de version) |
| En-têtes ESP | DIO / 80 MHz / 4 MB (octets `0x02` / `0x2f`) |
| Commit source | `161eab9f5c40669b377d7dda730233376bb35db0` (`chore(firmware): bump the version to 0.2.1`) |

## 5. Résultats des tests

`bash scripts/qa.sh --coverage` — **PASS** :

| Gate | Résultat |
| --- | --- |
| TypeScript, ESLint | PASS |
| Bridge tests | **216 PASS / 0 fail** (95,83 % lignes / 88,70 % branches) |
| Plugin tests | **33/33 PASS** |
| Script tests | **80/80 PASS** |
| Protocole (14 valides, 17 invalides) | PASS |
| Firmware host tests (protocole, localisation, TX, fuzz 10 000, nombres) | **PASS** |
| Preview + TickTables + preview tests | PASS (12) |

### Comparaison de rendu (matrice d'équivalence, 288 images)

- **246 / 288 pixel-identiques** avec la référence `e98ead8` (0.2.0).
- **42 / 42 différentes** : uniquement l'encadré (171,131)-(178,141) qui porte le glyphe `0→1` de
  la version affichée sur l'écran SYSTEM (`0.2.0` → `0.2.1`) — vérifié visuellement.
- Aucun chemin de rendu, label, layout, police ou animation n'a changé ; aucune pixel du helper n'a
  été modifié.

## 6. Audit de confidentialité

Les quatre binaires et tous les textes du kit ont été inspectés en texte et en binaire (motifs
génériques, aucun nom de compte codé en dur dans l'outil) :

| Binaire | Personal paths | Neutral third-party paths | Verdict |
| --- | --- | --- | --- |
| `bootloader.bin` | NONE | NONE | clean |
| `partitions.bin` | NONE | NONE | clean |
| `boot_app0.bin` | NONE | NONE | clean |
| `firmware.bin` | **NONE** | 10 chaînes `framework-arduinoespressif32` sous préfixe neutre | clean |

Le changement 0.3.0 → ce candidat **résout** le finding « chemin de compilation personnel » pour ce
binaire. Les chemins neutres restants n'identifient que du code source public épinglé.

## 7. Vérification des quatre composants du kit

`verifyKit` (le lecteur renforcé de la Phase 7.3) : **PASS** — capacité Flash, alignement secteurs,
arrondi d'effacement, conteneurs réservés (bootloader < 0x8000, table ≤ 0x1000, OTA ≤ 0x2000,
application ≤ app0 avec rounding), disjointness/inter-comptes, couverture `neverWritten` exacte
(NVS, app1, SPIFFS, coredump), en-têtes ESP DIO/80m/4MB, cohérence table binaire ↔ manifeste,
cohérence application ↔ manifeste ↔ `image.sha256`. `verifyKit` et le flux complet avec faux esptool
(`--register` / `--dry-run` / `--apply`, relecture indépendante des 4 parties, fiche `verified`)
sont **PASS** ; aucun port réel n'a été utilisé.

| Composant | Taille | SHA-256 |
| --- | --- | --- |
| `bootloader.bin` | 13 200 B | `b800a76c85c19db0bf5e40331d11736feae2c783d70d36f4d2b6fd8bda0ec32e` |
| `partitions.bin` | 3 072 B | `148b959cbff1c38aa8e1d5c0ba9d612c54997b945e56a63f41223eef650653a1` |
| `boot_app0.bin` | 8 192 B | `f94c5d786a7a8fab06ac5d10e33bf37711a6697636dc037559ea19cc410a17f0` |
| `firmware.bin` | 419 696 B | `effd6bdd24a26d6e8e1d35078bcb258ae19d59bfb51cdfed81aef90270e861aa` |

**Manifeste : `5c30b8ebb7155bdb572c72ec3b47f711a818db2187ae7baec0c030c28a7049dc`.**

## 8. Emplacement des livrables (hors Git, ignoré)

`release-candidates/firmware-path-clean/` :

- les quatre binaires ; `manifest.json` ; `SHA256SUMS` ; `BUILD-INFO.json`
- `provision-esp32.mjs` et `lib/provisioning.mjs` (inchangés)
- `PROVISIONING.md` (fabrication, par carte) ; `privacy-report.md` ; `software-validation-report.md`

`release/` et `release-candidates/` (hôte) : inchangés. Aucune archive 0.3.0 n'a été remplacée.

## 9. Commandes préparées pour BUDDY-01 (à exécuter par vous, sur hôte physique)

```sh
# 0. Vérifier le kit
node provision-esp32.mjs --kit . --verify-kit
# 1. Identifier la carte (read-only)
node provision-esp32.mjs --kit . --board-id BUDDY-01 --port /dev/ttyACM0 --register
# 2. Relire le dry-run (rien n'est écrit)
node provision-esp32.mjs --kit . --board-id BUDDY-01 --port /dev/ttyACM0 --dry-run
# 3. Approbation écrite de VOTRE part pour CETTE carte, avec le manifeste imprimé (5c30b8eb…) (ci-dessous)
# 4. Provisionner (le kit complet, jamais seulement firmware.bin)
node provision-esp32.mjs --kit . --board-id BUDDY-01 --port /dev/ttyACM0 \
  --apply --confirm-board BUDDY-01 \
  --confirm-manifest 5c30b8ebb7155bdb572c72ec3b47f711a818db2187ae7baec0c030c28a7049dc \
  --expect-mac <MAC lu à l'étape 1>
```

Pour `BUDDY-02` puis `BUDDY-03` : mêmes séquences avec leurs identifiants, **une autorisation
individuelle par carte** après identification et relecture de son dry-run. Le premier flash utilise
le kit complet. L'unité de développement est refusée ; aucune image NVS ni sauvegarde n'est incluse.

## 10. Commits locaux

| Commit | Objet |
| --- | --- |
| `161eab9` | `chore(firmware): bump the version to 0.2.1` (Config.h, ProtocolParser.h, README) |
| (ce rapport + CHANGELOG) | `docs: add the Phase 7.4 report` |

## 11. État du bridge LIVE

`opencode-buddy.service` active — pid 15802, jamais redémarré ; installation utilisateur en **0.2.0**
inchangée ; aucun accès au port, aucune coupure.

## 12. Limitations restantes

- Candidat **non hardware-validé** ; rotation 0 validée visuellement uniquement sur le développement
  unit ; orientation à re-confirmer sur BUDDY-01 avant distribution.
- Le kit n'est pas un release ; RC1, l'image Validée, le kit 0.3.0 et toutes les archives sont
  préservés ; aucune fusion vers `main`.
- La validation matérielle des trois cartes reste sur hôte physique, après approbation explicite
  individuelle auprès de vous.
- Windows Native 0.3.0 : toujours pendant (AUTOMATED/MOCK).

## 13. Contraintes respectées

Aucun flash, aucun accès série, aucun redémarrage du bridge/OpenCode, aucun changement de
rotation/câblage/design/fonctionnalités/protocole/licence, aucun push/fetch/pull, aucune fusion
dans `main`, aucune image NVS, aucun dump. Les PNG du README, Codex Quota Mini et toutes les
sauvegardes sont préservés. Les contrôles de sécurité (TLS, proxy) n'ont pas été contournés.
