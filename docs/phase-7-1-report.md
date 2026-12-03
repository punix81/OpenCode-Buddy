# Rapport Phase 7.1 — Robustesse installateurs et distribution finale

Date : 3 décembre 2026
Branche locale : `feature/pilot-distribution`
Commits : `8232156` (correctifs installateur/packages), `93c9239` (recréation des archives)
Statut : **corrections appliquées et testées ; aucun flash, aucune opération GitHub, aucun
redémarrage du bridge LIVE.**

## 1. Résultat

La préparation 0.3.0 est conservée. Les corrections confirmées portent sur la préservation de la
sauvegarde de rollback, la procédure manuelle de rollback, la protection de l'ESP32 de développement
et le contenu des paquets hôte. Le kit de provisionnement reste interne et bloqué pour remise. Les
paquets Linux/Windows ont été reconstruits et leurs empreintes actualisées.

## 2. Robustesse de `replaceApp()`

Inspection du fichier réel `scripts/install-buddy.mjs` : la séquence `cpSync` (copie du nouvel app et
de l'app courante) puis `renameSync` (bascule atomique) n'est pas contradictoire. Un défaut réel a
été confirmé : l'ancienne sauvegarde `previous` était supprimée **avant** que la nouvelle ne soit en
place. Un échec de préparation du rollback pouvait donc perdre l'unique cible de retour arrière.

Correction :

- l'ancien `previous` est renommé en `previous-old` dans le staging, pas supprimé ;
- le nouveau `previous` est installé, puis l'app courante est renommée et la nouvelle installée ;
- en cas d'échec, l'app d'origine et l'ancien `previous` sont restaurés par renommage ;
- si une restauration elle-même échoue, le message indique le chemin de secours ; rien n'est
  supprimé silencieusement ;
- un staging résiduel est conservé comme preuve de récupération ; son nettoyage échoué ne fait pas
  échouer une installation réussie.

Tests d'injection d'erreurs ajoutés (`scripts/test/install-robustness.test.mjs`) — **8/8 PASS** :

| Scénario | Résultat |
| --- | --- |
| Échec de copie du nouvel app | app courante et `previous` intacts |
| Échec de copie de l'app précédente | app courante et `previous` intacts |
| Échec de renommage de l'ancienne installation | app et `previous` restaurés |
| Échec de renommage de la nouvelle installation | app d'origine restaurée, `previous` restauré |
| Échec de préparation du rollback avec `previous` existant | `previous` 0.2.0 conservé, app 0.3.0 intacte |
| Mise à niveau avec sauvegarde existante | `previous` devient l'app immédiatement antérieure |
| Chemin Windows partagé (AUTOMATED/MOCK) | upgrade, rollback et protection d'échec identiques |
| Échec de swap | staging conservé, aucune suppression de preuve |

La logique est partagée par Linux et Windows (`install.mjs`) ; le test Windows vérifie le même code
avec `--platform win32`. Ce n'est **pas** une validation native Windows.

QA du dépôt : **PASS** — bridge 201 tests (199 pass, 0 fail), plugin 33/33, scripts 36/36, protocole,
firmware host et preview.

## 3. Procédure de rollback documentaire

`docs/audit-multi-session-2026-12-02.md` §9 est corrigé :

- plus aucun `cp -a` vers un répertoire existant ;
- copie uniquement vers un staging **absent** (`*.stage-$stamp`), après vérification des empreintes ;
- remplacement des composants exacts par `mv` réversibles ;
- vérification de l'absence de `dist/dist` et `opencode-buddy/opencode-buddy`, du fichier de version
  et des SHA-256 ;
- bloc inverse documenté si un swap échoue ;
- retour arrière du rollback par renommage `.restored-$stamp` ;
- la sauvegarde indépendante reste intacte.

Testé uniquement dans un répertoire temporaire isolé (`scripts/test/rollback-doc.test.mjs`) —
**2/2 PASS** : restauration depuis les copies rapides et depuis la sauvegarde indépendante, sans
service ni port série.

## 4. Confidentialité du firmware

Le firmware validé est conservé : `e7149e622e92dd6fc19c39af72bc6c8b868c34d6381fddb818da3129a0d9fcac`
(419 696 B). Aucune reconstruction, aucun patch.

Le kit reste **interne**. Les paquets hôte ne contiennent plus :

- le binaire `firmware.bin` ;
- les manifestes `rc1-manifest.json` / `pilot-manifest.json` ;
- le script de provisionnement ou `lib/provisioning.mjs` ;
- la checklist de fabrication ni les notes internes.

Le détail des chemins personnels présents dans le binaire (chaînes `__FILE__` du cœur Arduino), ce
qui n'est **pas** présent (aucun token, clé, prompt, donnée OpenCode) et le risque résiduel sur les
appareils sont documentés dans `docs/pilot/firmware-privacy.md`.

Risque résiduel : un lecteur physique du flash peut voir le nom de compte et l'arborescence de build.
Aucun secret n'est exposé ; le risque reste une divulgation d'environnement de fabrication. Le script
de provisionnement refuse toute écriture sur l'unité de développement via l'empreinte SHA-256 de son
MAC normalisé (`5e8f4d4c…`), sans stocker le MAC en clair.

## 5. Préparation des trois cartes

`docs/pilot/provisioning-runbook.md` couvre BUDDY-01, BUDDY-02 et BUDDY-03 : port USB, MAC, variante
ESP32-C3/4 Mo, manifeste, dry-run, commande d'écriture, relecture indépendante par esptool et
checklist fonctionnelle. Une seule carte à la fois ; l'unité de développement et son bridge LIVE ne
sont pas touchés.

Commandes pour la première carte (aucune exécutée) :

```sh
cd release/opencode-buddy-provisioning-kit-0.3.0
node provision-esp32.mjs --kit . --verify-kit

BOARD=BUDDY-01
PORT=/dev/ttyACMx                 # port de la nouvelle carte, jamais celui du bridge LIVE
node provision-esp32.mjs --kit . --board-id "$BOARD" --port "$PORT" \
  --register --apply-register
node provision-esp32.mjs --kit . --board-id "$BOARD" --port "$PORT" --dry-run

# après approbation explicite de cette carte et de ce dry-run :
node provision-esp32.mjs --kit . --board-id "$BOARD" --port "$PORT" --apply \
  --confirm-board "$BOARD" --confirm-manifest "<manifest_sha256>" --expect-mac "<mac>"
```

Le script refuse la carte protégée, vérifie la relecture des quatre régions et n'écrit jamais la NVS.
La vérification indépendante (esptool + `sha256sum`) est dans le runbook.

## 6. Paquets définitifs

Reconstruits uniquement côté hôte, puis kit interne reconstruit pour inclure la protection MAC.
`BUILD-INFO.json` : commit `93c9239`, `dirty:false`.

| Artefact | Taille | SHA-256 |
| --- | ---: | --- |
| `opencode-buddy-0.3.0-linux-x64.tar.gz` | 1 097 451 B | `3345876079d5eff1ea58361a7a19e5452187af369b0caa6c4f3caeac7033ad46` |
| `opencode-buddy-0.3.0-win32-x64.zip` | 1 277 861 B | `587cadefc587599efc13898730a25a66d0b57e7790d961d2e5ae53c874cddce6` |
| `opencode-buddy-provisioning-kit-0.3.0.tar.gz` (interne) | 265 275 B | `80cfc0aa7f99cce31eaa0dd4ac2afd222988ed5457a7aa33f47902b938885bb6` |
| `opencode-buddy-provisioning-kit-0.3.0.zip` (interne) | 267 559 B | `bf88676a133106cd51a6df97a8ce72159f7790effbf9084cd82613b7da45d2ef` |
| `pilot-docs-0.3.0.tar.gz` | 34 535 B | `5ebffcc172365fa39800d06bdd00692b8d408802948439a6335d1fda3882fc3c` |

`SHA256SUMS` vérifié : **10/10 OK**. Les paquets hôte contiennent 281 fichiers (Linux) et 284
(Windows), sans firmware, sans kit, sans documentation de fabrication interne. Les licences
(`THIRD_PARTY_LICENSES/`, 21 paquets), les notices et le SBOM sont présents. Le ZIP Windows est
recréé à partir de zéro : plus aucune entrée `app/firmware` résiduelle, `node_modules/.bin` inutile
supprimé.

## 7. Windows

Le scénario natif est `docs/pilot/windows-native-validation.md` : installation, chargement du plugin,
Named Pipe, détection USB, LIVE, autostart, mise à niveau, rollback, désinstallation. Les tests
`--platform win32` restent **AUTOMATED/MOCK** ; l'archive est `nativeValidation:false` et le Named
Pipe est compilé à la première installation. Aucune validation Windows native n'est revendiquée.

## 8. Contraintes respectées

- Aucun flash, aucune écriture ESP32, aucun effacement.
- Aucun changement de firmware, de rendu, de geste, de protocole ou de câblage.
- Aucun redémarrage du bridge LIVE ; installation utilisateur toujours en 0.2.0.
- RC1 `dd7d1d57…`, le rollback `2ff67b71…` et les sauvegardes historiques sont intacts.
- Codex Quota Mini non touché.
- Aucune opération GitHub.

## 9. Reste à décider

1. Décision sur le risque du firmware (accepter le pilote fermé ou autoriser une reconstruction
   path-clean et sa validation). Le kit reste bloqué pour remise jusque-là.
2. Autorisation explicite par carte avant BUDDY-01/02/03.
3. Validation Windows native si Windows est ciblé.
4. Boîtier : aucun STL/STEP/3MF disponible.
