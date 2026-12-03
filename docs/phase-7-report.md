# Rapport Phase 7 — Distribution pilote 0.3.0

Date : 3 décembre 2026
Branche locale : `feature/pilot-distribution`
Commit de préparation : `032cdb8` (`feat: prepare the 0.3.0 pilot distribution`)
Statut : **PRÉPARÉ — NON CLOS.** Aucun flash, aucune publication GitHub, aucun redémarrage du bridge
LIVE, aucune modification de l'installation 0.2.0 de l'utilisateur.

> **Mise à jour Phase 7.1 (2026-12-03).** Les paquets hôte ont été reconstruits après les corrections
> de robustesse, la procédure de rollback et le retrait du firmware/kit des paquets. Les empreintes de
> ce rapport sont historiques ; les empreintes courantes sont dans
> [`phase-7-1-report.md`](phase-7-1-report.md).

> **Point d'arrêt demandé.** Le kit de provisionnement est prêt et vérifié, mais il est **bloqué pour
> remise à un collègue** : le firmware validé conservé contient des chemins de compilation incluant le
> répertoire personnel de l'opérateur. Les paquets hôte Linux/Windows sont propres. La décision
> revient au Product Owner (accepter le risque du pilote fermé ou autoriser une reconstruction
> « path-clean » et sa validation matérielle). Aucune carte n'a été flashée.

## 1. Résumé exécutif

La distribution pilote 0.3.0 est construite et vérifiée côté hôte. Les archives Linux et Windows
contiennent le bridge 0.3.0, le plugin OpenCode **0.1.1 inchangé**, les dépendances runtime, les
installateurs, le diagnostic, le retour arrière, la désinstallation, les notices de licences et le
SBOM. L'installation Linux, la mise à niveau, le retour arrière, l'unité systemd utilisateur et la
désinstallation ont été exercées dans des répertoires isolés. Les tests QA du dépôt sont au vert.

Le kit ESP32 pour carte vierge est complet : bootloader `0x0`, table de partitions `0x8000`, sélecteur
OTA `0xe000`, application `0x10000`, manifeste des tailles et SHA-256, CLI de provisionnement avec
enregistrement de la carte, contrôle de compatibilité, dry-run, confirmations explicites, écriture et
relecture indépendante. La NVS et les partitions inutilisées ne sont jamais écrites.

Trois limites empêchent de déclarer la phase close :

1. **BLOCKER vie privée (kit)** — le binaire validé `e7149e62…` contient des chaînes de chemins de
   compilation du cœur Arduino, dont le répertoire personnel de l'opérateur. Les paquets hôte sont
   propres ; le kit ne doit pas être remis tel quel sans décision.
2. **Validation Windows native non faite** — l'archive Windows a été compilée en croisé depuis Linux.
   L'installateur, le Named Pipe, la découverte COM, le démarrage et l'arrêt doivent être validés sur
   un hôte Windows natif avant de revendiquer le support.
3. **Aucun STL de boîtier** — `hardware/enclosure/` ne contient qu'un README. La coque imprimable
   n'est pas distribuable.

Aucun firmware n'a été modifié, reconstruit ou flashé. `e7149e62…`, RC1 `dd7d1d57…`, le rollback
`2ff67b71…` et la reconstruction `f9cc72ee…` sont intacts. Le bridge LIVE et l'installation 0.2.0 de
l'utilisateur n'ont pas été touchés.

## 2. État de la phase

| Élément | État |
| --- | --- |
| Paquets hôte Linux/Windows 0.3.0 | Préparés, testés en isolation, audit hôte PASS |
| Kit de provisionnement carte vierge | Préparé, manifeste et dry-run vérifiés, **bloqué pour remise** |
| Documentation EN/FR/DE | Rédigée et empaquetée |
| Fiche des gestes imprimable | HTML A6 paysage, 1 page vérifiée |
| Checklist de fabrication | Rédigée, par carte |
| Tests installateurs | 9/9 PASS (Linux réel isolé, Windows AUTOMATED/MOCK, kit dry-run) |
| QA dépôt | PASS (typecheck, lint, bridge, plugin, scripts, protocole, firmware host, preview) |
| Audit de distribution | Hôte PASS ; kit avec risque accepté non résolu |
| Flash des trois cartes | **Non exécuté — autorisation par carte requise** |
| Validation Windows native | **Non exécutée** |
| STL boîtier | **Absent** |
| Publication GitHub | **Aucune opération ; gérée par le Product Owner** |

## 3. Tâches réalisées

1. Lecture d'`AGENTS.md` et vérification de l'état Git ; création de la branche locale
   `feature/pilot-distribution`.
2. Vérification des artefacts réels : l'application présente dans
   `firmware/.pio/build/supermini/firmware.bin` est bien `e7149e62…` (419 696 B). RC1, le rollback et
   la reconstruction ont été re-hachés et sont inchangés.
3. Détermination des adresses depuis PlatformIO et les artefacts : bootloader `0x0`, table de
   partitions `0x8000`, boot_app0/OTA `0xe000`, application `0x10000`. Décodage de la table de
   partitions 4 Mo et vérification des tailles.
4. Création du manifeste `provisioning/pilot-manifest.json` avec les quatre parties, la table de
   partitions, les tailles, les SHA-256, les règles de sécurité et les partitions jamais écrites.
5. Création du constructeur de kit `scripts/build-firmware-kit.mjs` : vérification des sources,
   copie, re-vérification depuis le disque, `SHA256SUMS`, archives tar.gz et zip.
6. Création de la CLI `scripts/provision-esp32.mjs` : `--register`, dry-run par défaut, identification
   du chip/flash/MAC, refus d'un port occupé, refus d'une carte non vierge sans `--allow-nonblank`,
   confirmations `--confirm-board`, `--confirm-manifest`, `--expect-mac`, écriture `--no-stub`
   `--no-compress`, relecture et enregistrement du statut `verified` ou `failed`.
7. Ajout du diagnostic `doctor` dans le bridge : Node, configuration, OpenCode, IPC/verrou, énumération
   USB Espressif, permissions série Linux. Lecture seule, aucun port ouvert.
8. Extension de l'installateur portable : préflight Node 22+, conservation de l'application précédente,
   `--rollback`, unité systemd utilisateur (`--systemd-user`, activation explicite
   `--enable-service`), `--diagnose`, désinstallation plus propre, nettoyage des répertoires vides.
9. Refactorisation des générateurs de démarrage dans `scripts/lib/startup.mjs`, partagés par
   `autostart.mjs` et l'installateur.
10. Réécriture des installateurs Windows : contrôle de Node, avertissement OpenCode, compilation du
    Named Pipe avec le compilateur .NET Framework intégré, wrappers install/uninstall/rollback/doctor,
    autostart utilisateur optionnel.
11. Création des wrappers Linux sans sudo : install, uninstall, doctor, install-service.
12. Extension du packaging portable : build croisé Windows explicite, `BUILD-INFO.json`, notices,
    collecte des licences runtime, SBOM, docs, `SHA256SUMS`, archives tar.gz/zip.
13. Rédaction des QUICKSTART EN/FR/DE, de la fiche des gestes (Markdown + HTML A6), de la checklist de
    fabrication, des notes de version et des écarts connus.
14. Création de l'audit `scripts/audit-distribution.mjs` : marqueurs personnels, sauvegardes privées,
    binaires inattendus, MAC non placeholder, clés privées, archives et arbres extraits.
15. Création de `scripts/test-pilot-release.mjs` et `scripts/build-pilot-release.mjs` : tests isolés,
    audit, index de release, SHA256SUMS.
16. Exécution de la QA complète et des tests d'installation isolés ; construction de la release
    finale dans `release/`.

## 4. Fichiers touchés

- `bridge/` : `package.json`, `package-lock.json` (version 0.3.0), `src/cli/doctor.ts`.
- `scripts/` : `install-buddy.mjs`, `package-portable.mjs`, `autostart.mjs`, `lib/startup.mjs`,
  `lib/provisioning.mjs`, `build-firmware-kit.mjs`, `provision-esp32.mjs`, `collect-licenses.mjs`,
  `audit-distribution.mjs`, `test-pilot-release.mjs`, `build-pilot-release.mjs`,
  `test/provisioning.test.mjs`, `test/install.test.mjs`.
- `installer/linux/` : `install.sh`, `uninstall.sh`, `doctor.sh`, `install-service.sh`.
- `installer/windows/` : `install.ps1`, `uninstall.ps1`, `rollback.ps1`, `doctor.ps1`,
  `build-pipe-host.ps1`, `README.md`.
- `provisioning/` : `pilot-manifest.json`, `README.md`.
- `docs/pilot/` : quickstarts EN/FR/DE, `gesture-card.md`, `gesture-card.html`,
  `manufacturing-checklist.md`, `release-notes-0.3.0.md`, `distribution-gaps.md`.
- `docs/` : `installation.md`, `firmware-management.md`, `licenses.md`, `roadmap.md`.
- Racine : `README.md`, `CHANGELOG.md`.
- `release/` : artefacts générés (ignorés par Git) ; l'ancien artefact 0.2.0 est conservé.

Aucun fichier de `firmware/`, `protocol/`, `plugin/opencode-buddy/` (hors version inchangée) ni
`hardware/` n'a été modifié. `.backups/` est intact.

## 5. Décisions

1. **Réutiliser `e7149e62…` octet pour octet.** Aucune reconstruction, aucun changement de source, de
   rendu, de geste ou de protocole. RC1 reste gelé et n'est pas utilisé pour le pilote.
2. **Version hôte 0.3.0, firmware 0.2.0, plugin 0.1.1.** Le firmware affiche 0.2.0 ; la distribution
   pilote est 0.3.0. Aucune confusion de protocole (majeur 1).
3. **Un seul arbre applicatif portable.** Linux et Windows partagent le même bridge, le même plugin et
   les mêmes scripts ; seuls les wrappers et le Named Pipe diffèrent.
4. **Windows en build croisé explicite.** L'archive Windows est construite depuis Linux avec
   `--cross`, marquée `nativeValidation:false`, et compile `pipe-host.exe` à l'installation avec le
   compilateur .NET Framework présent sur Windows. Aucune prétention de validation native.
5. **Node.js non embarqué.** Détection de la version 22+, message d'installation, jamais d'installation
   silencieuse. Cela garde l'archive légère et les notices simples.
6. **Installation utilisateur uniquement.** Pas de sudo, pas d'administrateur, pas de service système.
   L'unité systemd est `--user` et n'est activée que sur demande explicite.
7. **Provisionnement sans clonage.** Quatre parties seulement ; NVS, app1, SPIFFS et coredump jamais
   écrits. Enregistrement MAC par carte, confirmations multiples, dry-run, relecture.
8. **Ne pas masquer le risque du firmware.** L'audit analyse aussi les binaires ; le finding est
   enregistré comme risque accepté non résolu, pas comme un PASS silencieux. Le kit est marqué bloqué.
9. **STL absent signalé, pas inventé.** Aucun modèle n'est créé ou présenté comme officiel.

## 6. Commandes exécutées et résultats

| Commande | Résultat |
| --- | --- |
| `node scripts/build-firmware-kit.mjs --out /tmp/opencode/pilot-kit-test --no-archive` | PASS ; 4 parties vérifiées ; manifeste `4f01e77b…` |
| `node provision-esp32.mjs --kit . --verify-kit` (kit extrait) | PASS ; quatre SHA-256 conformes |
| `node provision-esp32.mjs --kit . --dry-run --board-id TEST-PILOT-01` | PASS ; plan affiché, NVS protégée, aucun port ouvert |
| `node scripts/package-portable.mjs --out /tmp/opencode/pilot-build --platform linux --no-archive` | PASS ; 21 paquets runtime, 21 notices |
| `node scripts/package-portable.mjs --out /tmp/opencode/pilot-build-win --platform win32 --cross` | PASS ; zip + sources Named Pipe, `pipeHost.builtAtInstall:true` |
| `node scripts/test-pilot-release.mjs --release /tmp/opencode/pilot-release-test` | PASS ; 9/9 contrôles |
| `bash scripts/qa.sh` | PASS ; typecheck, lint, 201 tests bridge, 33 plugin, 25 scripts, protocole, firmware host, preview |
| `node scripts/build-pilot-release.mjs --acknowledge-kit-firmware-paths` | PASS avec risque accepté ; audit hôte PASS ; SHA256SUMS générés |
| `sha256sum -c SHA256SUMS` (release finale) | PASS ; 10 fichiers OK |
| `sha256sum` firmware/RC1/rollback/reconstruction | `e7149e62…`, `dd7d1d57…`, `2ff67b71…`, `f9cc72ee…` inchangés |
| `git commit` | `032cdb8` local ; aucun push/pull/fetch |
| Flash, `esptool`, ouverture du port série | **Aucun** |

## 7. Résultats de build

Release finale dans `release/`, construite depuis le commit propre `032cdb8` (`dirty:false`) :

| Artefact | Taille | SHA-256 |
| --- | ---: | --- |
| `opencode-buddy-0.3.0-linux-x64.tar.gz` | 1 110 484 B | `9c8aead5faa44fdc4b0736637f68032475e654545d95fb48266d6b30fed6015d` |
| `opencode-buddy-0.3.0-win32-x64.zip` | 1 296 614 B | `5fa935abfea12a4b3d82abc581e597551b4e68425ce1d3e1cc82c638d8700fa6` |
| `opencode-buddy-provisioning-kit-0.3.0.tar.gz` | 264 917 B | `2b4ae8bb8ac1cf8fa22573e828a9c3e628b3bf6369eefea4348fb699d5cbbb00` |
| `opencode-buddy-provisioning-kit-0.3.0.zip` | 267 108 B | `ae8329b03b6feb8b928285ba351b94ab969cd3ec0eb1e6496e7b951a866eb52a` |
| `pilot-docs-0.3.0.tar.gz` | 27 630 B | `38d102acab546d3c5b84a7dfbff23cc4be86223b83d1cdfd9efa2fe0127095da` |

`SHA256SUMS` couvre ces cinq archives, `PILOT-README.md`, `DISTRIBUTION-GAPS.md`, `BUILD-INFO.json`
et les deux rapports d'audit. `BUILD-INFO.json` indique :

- `commit: 032cdb8…`, `dirty: false` ;
- `firmware.applicationSha256: e7149e62…`, `rc1Preserved: dd7d1d57…` ;
- Linux `nativeBuild:true`, Windows `nativeBuild:false`, les deux `nativeValidation:false` ;
- `provisioning.status: blocked-pending-product-owner-decision` ;
- `enclosure.stl: false` ;
- `githubOperations: false`.

L'ancien artefact `opencode-buddy-0.2.0-linux-x64` est conservé dans `release/` et n'est pas inclus
dans le nouveau `SHA256SUMS`.

## 8. Résultats de tests

### 8.1 QA du dépôt

`bash scripts/qa.sh` : **PASS**.

- typecheck, lint : PASS ;
- bridge : 201 tests, 199 pass, 0 fail ;
- plugin : 33/33 ;
- scripts : 25/25 (dont 8 tests de provisionnement) ;
- protocole : 14 valides, 17 invalides, exemples vérifiés ;
- firmware host : protocole, localisation, gestes, TxBuffer, fuzz 10 000 cas ;
- preview et tables de ticks : PASS.

### 8.2 Tests de distribution isolés

`node scripts/test-pilot-release.mjs` : **9/9 PASS**.

1. Linux : dry-run n'écrit rien.
2. Linux : installation, entrée plugin, préservation des autres plugins/MCP/provider.
3. Linux : doctor en lecture seule, contrôles de base OK.
4. Linux : mise à niveau, conservation de l'application précédente, rollback.
5. Linux : unité systemd utilisateur écrite dans un chemin isolé, non activée.
6. Linux : désinstallation, suppression des fichiers possédés, restauration du tableau de plugins.
7. Linux : QUICKSTART EN/FR/DE et fiche des gestes présents.
8. Windows : **AUTOMATED/MOCK** de la logique `install.mjs --platform win32`, lanceurs `.cmd`,
   sources du Named Pipe, désinstallation. Pas une validation native.
9. Kit : manifeste à quatre parties, `--verify-kit`, dry-run, protection NVS, aucun port ouvert.

### 8.3 Audit de distribution

- Paquets hôte Linux et Windows : **PASS** — aucun marqueur personnel, aucune sauvegarde privée,
  aucun binaire firmware, aucun `.bin`/`.elf`/`.map`.
- Kit : **PASS avec risque accepté non résolu** — `firmware.bin` contient le chemin du répertoire
  personnel de l'opérateur de build. Le rapport JSON/TXT le consigne ; le statut du kit reste
  `blocked-pending-product-owner-decision`.
- Archives : les cinq archives ont été extraites et scannées ; les paquets hôte sont propres, le kit
  porte le même finding.

## 9. Sécurité et vie privée

### 9.1 Finding du firmware conservé

Le binaire `firmware.bin` (`e7149e62…`) embarque des chaînes de type
`/home/<opérateur>/.platformio/packages/framework-arduinoespressif32/...` issues des macros de
diagnostic du cœur Arduino. Il n'y a **aucun jeton, clé, prompt, donnée OpenCode ou secret** dans ces
chaînes, mais le nom de compte est une donnée personnelle au sens des règles du projet. Le binaire
est celui qui a été validé sur la carte de développement ; le patcher changerait l'image validée sans
validation.

Le finding est **reproductible** et a été détecté par l'audit binaire. Il n'est pas présenté comme un
PASS. Options consignées dans `docs/pilot/distribution-gaps.md` §8 :

1. accepter le risque du pilote fermé (le kit reste chez le Product Owner ; les cartes peuvent être
   remises avec le binaire tel quel) ;
2. autoriser une reconstruction « path-clean » avec `-ffile-prefix-map`, enregistrer son nouveau
   SHA-256 et la valider sur une carte ; `e7149e62…` reste conservé ;
3. garder le kit interne jusqu'à la décision.

### 9.2 Paquets hôte

- Aucun token IPC, clé API, modèle privé, configuration MCP, chemin personnel, donnée OpenCode ni
  sauvegarde flash.
- Les tests utilisent un `HOME` factice et des préfixes isolés ; la configuration OpenCode réelle et
  l'installation 0.2.0 n'ont pas été modifiées.
- L'unité systemd n'a jamais été activée pendant les tests ; aucun service réel n'a été enregistré.
- Les archives sont non signées ; SmartScreen/Defender ne doivent pas être contournés.
- Les notices MIT/BSD/Apache/LGPL sont fournies ; 21 paquets runtime, tous avec texte de licence.
- Aucune télémétrie, exécution distante, approbation automatique ou service réseau.

### 9.3 Préservation

- `firmware/.pio/build/supermini/firmware.bin` : `e7149e62…` inchangé.
- RC1 : `dd7d1d57…` inchangé ; rollback : `2ff67b71…` inchangé ; reconstruction : `f9cc72ee…`
  inchangée.
- Installation utilisateur : toujours 0.2.0 ; le bridge LIVE n'a été ni arrêté ni relancé
  volontairement ; aucun flash, aucune ouverture du port par les nouveaux outils.
- Pendant la session, l'énumération USB a été momentanément absente, puis `/dev/ttyACM0` est
  réapparu et appartient au bridge LIVE. Aucun diagnostic USB n'a été lancé.

## 10. Limitations

1. **Validation Windows native absente.** L'archive 0.3.0 est un build croisé Linux x64 → Windows x64.
   Le Named Pipe est compilé à l'installation. Aucun test natif Windows n'est revendiqué.
2. **Provisionnement matériel non exécuté.** Le kit et le dry-run sont vérifiés ; aucune des trois
   cartes n'a été flashée. L'autorisation par carte reste requise.
3. **Finding vie privée du firmware.** Voir §9.1 ; le kit est bloqué pour remise.
4. **Aucun STL/STEP/3MF de boîtier.** La coque imprimable n'existe pas dans le dépôt ; elle n'est pas
   distribuable. Le README de `hardware/enclosure/` est la seule source.
5. **Node.js non embarqué.** Prérequis 22+ détecté, non installé automatiquement.
6. **Archives non signées.** Pas de certificat de signature.
7. **Firmware expérimental multi-session.** `e7149e62…` est validé fonctionnellement mais n'est pas
   RC1 ; le blocage USB handshake/RX n'est pas déclaré résolu et l'environnement VMware n'est pas la
   référence.
8. **Portes Phase 6 ouvertes.** Cold boots, reconnexions USB, soak, endurance, mesures six écrans et
   performance restent à faire sur un hôte physique natif.
9. **Acceptation par les collègues non faite.** Les paquets sont prêts ; l'installation réelle chez
   chaque collègue reste un retour de pilote.

## 11. Travail restant

1. **Décision Product Owner sur le kit** : accepter le risque du pilote fermé, ou autoriser une
   reconstruction path-clean et sa validation sur une carte. Ne pas flasher avant cette décision.
2. **Provisionner les trois cartes une par une**, après autorisation explicite de chaque carte :
   `--register`, dry-run, `--apply` avec les trois confirmations, relecture, checklist de fabrication.
3. **Valider Windows nativement** si Windows fait partie du pilote : installation, Named Pipe/ACL,
   découverte COM, plugin, autostart, arrêt propre.
4. **Décider du boîtier** : aucun STL à distribuer ; soit accepter la remise sans coque, soit produire
   un modèle avec licence, cotes, profil d'impression et photo.
5. **Faire accepter les paquets hôte** par les collègues et consigner les retours.
6. **Publication distante** : gérée personnellement par le Product Owner ; aucune opération GitHub
   n'a été effectuée.

## 12. Classification des affirmations

| Affirmation | Classification |
| --- | --- |
| Les paquets hôte Linux/Windows sont construits et leurs SHA-256 vérifiés | **VERIFIED** |
| L'installation Linux, la mise à niveau, le rollback, l'unité utilisateur et la désinstallation passent en isolation | **VERIFIED** |
| La QA du dépôt est PASS | **VERIFIED** |
| Les paquets hôte ne contiennent aucun marqueur personnel ni binaire firmware | **VERIFIED** (audit) |
| Le firmware `e7149e62…` et RC1 sont inchangés | **VERIFIED** (SHA-256) |
| Le firmware conservé contient des chemins de build avec le répertoire personnel | **VERIFIED** (audit binaire) |
| L'archive Windows fonctionne nativement | **NOT VERIFIED** |
| Le kit flashe correctement une carte vierge | **NOT VERIFIED** (aucun flash) |
| Les trois cartes sont prêtes | **NOT VERIFIED** (non provisionnées) |
| Le boîtier imprimable est disponible | **NOT VERIFIED / absent** |
| Le kit est remis aux collègues | **BLOCKER** (finding vie privée non tranché) |
| Le blocage USB handshake/RX est résolu | **NOT VERIFIED** (hors périmètre, non revendiqué) |

## 13. Recommandation

1. **Ne pas flasher et ne pas remettre le kit** avant la décision sur le finding du firmware.
2. **Distribuer les paquets hôte Linux** après revue du `PILOT-README.md` et de l'audit ; ils sont
   propres et testés. Pour Windows, annoncer explicitement « préparé, validation native en attente ».
3. **Trancher le kit** : pour trois cartes, l'option la plus propre est une reconstruction path-clean
   avec `-ffile-prefix-map`, suivie d'une validation sur **une** carte et d'un enregistrement du
   nouveau SHA-256. Si le Product Owner accepte le risque du pilote fermé, consigner la décision dans
   la checklist de chaque carte.
4. **Provisionner une carte pilote d'abord**, compléter la checklist, puis les deux autres.
5. **Ne pas présenter le boîtier comme disponible** tant qu'aucun STL/STEP n'existe.

## 14. Références

- Commit de préparation : `032cdb8` (local).
- Branche : `feature/pilot-distribution`.
- Release : `release/`, `SHA256SUMS`, `BUILD-INFO.json`, `PILOT-README.md`,
  `DISTRIBUTION-GAPS.md`, `audit-distribution.txt`/`.json`.
- Documentation : `docs/pilot/`, `docs/installation.md`, `docs/firmware-management.md`,
  `docs/licenses.md`, `docs/roadmap.md`.
- Manifeste : `provisioning/pilot-manifest.json`.
- Aucun ticket, pull request ou release GitHub créé. Aucune opération distante.
