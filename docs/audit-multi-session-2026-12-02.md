# Audit indépendant multi-session — remédiation du 2026-12-02

Statut : **CORRIGÉ ET DÉPLOYÉ LOCALEMENT le 2026-12-02**. `main` = `9914355`, bridge 0.2.0, plugin
0.1.1. Aucun push, aucune opération GitHub, aucun flash, aucun rebuild firmware. Détail du
déploiement et du rollback en §11.

## 1. Baseline et périmètre

| Élément | Valeur |
| --- | --- |
| Commit audité | `535bc82d373b0ea0bf08af52e88714dfcfbe1a44` |
| Branche de travail | `fix/multi-session-reliability`, créée depuis `535bc82` |
| Arbre de travail initial | propre, identique au commit audité |
| Corrections préservées | `a68f9b6` (plugin, terminal après phase localisée), `9b95c74` (alias `S01..S64`) |
| Binaires RC1 / multi-session | inchangés, aucun fichier `.bin`/`.elf`/`.map` touché |
| Firmware installé | inchangé, aucun flash, aucun effacement |
| Bridge LIVE | laissé en fonctionnement pendant toute l'intervention |

L'audit n'a pas été refait. Les huit constats ont été traités individuellement, avec reproduction
lorsque l'API de test le permettait, puis correction minimale et test de non-régression.

Classification utilisée : **CONFIRMED** (défaut reproduit ou démontré), **REJECTED** (constat
incorrect), **NOT REPRODUCED** (aucune reproduction). Aucun constat n'est classé REJECTED.

## 2. Disposition des huit constats

| ID | Sévérité | Disposition | Résumé |
| --- | --- | --- | --- |
| F01 | P1 | **CONFIRMED** | `session.closed` contournait la vérification de propriétaire ; un pair pouvait fermer la session d'un autre. Les événements d'un pair stale/dégradé n'étaient pas filtrés à l'entrée. |
| F02 | P1 | **CONFIRMED** | Le visage utilisait `aggregateStatus()` global alors que modèle/tokens/agent/outils venaient de la session focus : WORKING d'une session avec les métriques d'une autre. |
| F03 | P1 | **CONFIRMED** | Un seul snapshot MCP global, remplacé par le dernier événement : un pair pouvait écraser la vue d'un autre, et l'inconnu était présenté comme `0/0`. |
| F04 | P1 | **CONFIRMED** | À 64 alias occupés, `ensure()` ignorait la nouvelle session ; le chemin d'éviction `MAX_SESSIONS`/`HARD_MAX_SESSIONS` était devenu inatteignable. |
| F05 | P2 | **CONFIRMED** | Une session terminale n'était jamais détachée après la disparition de son pair : elle restait « connectée » jusqu'au TTL de session de 30 min au lieu de sa notification. |
| F06 | P2 | **CONFIRMED** | Une fenêtre SESSIONS changeant à chaque tick monopolisait le tick : STATE pouvait ne plus être envoyé du tout (reproduit : 0 trame STATE en 3 s). |
| F07 | P2 | **CONFIRMED** | En MANUAL, la recherche d'interaction excluait la session manuelle : une question ailleurs remplaçait une permission sur le pin. |
| F08 | P2 | **CONFIRMED + limitation documentée** | Les permissions n'étaient restaurées que pour 8 sessions ; aucune restauration des questions, et aucun nouveau snapshot après `source=degraded`. L'API OpenCode v2 ne fournit pas de `question.list` : la limitation est documentée, aucune donnée n'est inventée. |

## 3. Corrections et tests de non-régression

### F01 — propriété de session avant fermeture

**Cause** : le bloc `event.kind === 'session.closed'` précédait la lecture de `owners` et appelait
`forget()` + `bridge.ingest()` sans vérifier le pair émetteur. De plus, `onEvent()` ne vérifiait ni
la présence du pair dans `peers` ni son état `degraded`.

**Correction** : contrôle du propriétaire avant toute suppression ; un `session.closed` d'un
non-propriétaire (ou d'un propriétaire déjà oublié) est ignoré ; les événements d'un pair inconnu,
déconnecté, stale ou dégradé sont rejetés à l'entrée. `source=ok` rétablit l'acceptation. La
déduplication existante (`own`, `sessionsByPeer`, `owners`) est conservée.

**Tests** :
- `a peer cannot close a session owned by another peer` — échoue sur la baseline (« a non-owner close
  is dropped »), passe après.
- `events from a stale peer are dropped` — `staleMs`/`watchdogMs` injectables pour le test.
- `events from a degraded peer are dropped until it recovers`.

### F02 — visage et métriques de la même session

**Cause** : `reduceState()` calculait `status = aggregateStatus(...)` (le plus prioritaire toutes
sessions confondues) puis prenait modèle/tokens/outils/chrono dans `focus` (la session suivie). Sous
MANUAL, ou pendant un override, les deux ne décrivaient pas la même session.

**Correction** : le statut envoyé est celui de la session focus effective. L'agrégat global ne sert
plus que de repli sans focus. OFFLINE et la priorité des notifications terminales sont conservés :
si le lien OpenCode est indisponible et que le focus n'est pas terminal, l'état reste `offline` ; une
notification terminale reste visible pendant son TTL. `activeSessions`, interactions en attente et
notifications restent globaux.

**Tests** :
- `the face and the metrics follow the same manually selected session` — échoue sur la baseline
  (statut WORKING avec tokens de l'autre session), passe après.
- Le test existant `permission outranks tool execution across sessions` reste vert (le focus suit la
  permission).

### F03 — snapshots MCP par pair

**Cause** : `SessionRegistry` stockait un unique `mcp` ; `mcp.status` remplaçait la valeur globale.
La trame `mcp_status` et `state.mcp` décrivaient donc le dernier pair reçu, pas celui de la session
suivie. L'absence de snapshot était rendue `online:0,total:0`, c'est-à-dire « aucun serveur
configuré » au lieu de « inconnu ».

**Sémantique retenue** :
- un snapshot par pair IPC (clé interne, jamais envoyée sur l'USB) ; la clé `0` sert au mock/sans pair ;
- la vue du **pair propriétaire de la session focus** est autoritaire ;
- propriétaire connu sans snapshot → inconnu : `state.mcp` est omis et la trame `mcp_status` n'est
  pas envoyée ; le firmware affiche `--` ;
- aucun focus : un seul pair est non ambigu et affiché ; deux pairs sont ambigus → inconnu ;
- un nom MCP identique chez deux pairs partage le même alias de confidentialité (`MCP-1`), mais les
  deux snapshots restent distincts ;
- expiration : la vue expire avec le pair (déconnexion, stale, dégradé, `opencode.offline`). Il n'y a
  pas de TTL mural séparé : le plugin ne publie qu'à la connexion et au changement, un TTL
  blanchirait une donnée encore valide. Cette limite est documentée.

**Correction** : `NormalizedEvent.mcp.status` porte un `peer` interne optionnel ; `LiveSource`
l'attache à l'événement ; le registre stocke `mcpByPeer` ; `Bridge.clearMcp(peer)` est appelé quand
le pair disparaît ; `emitState()` calcule l'état et le MCP avec **la même décision de focus**.
`HARD_MAX`/`0/0` ne sont plus utilisés pour l'inconnu.

**Tests** :
- `MCP snapshots are per peer and follow the focused session owner` — la baseline donne `online=2`
  (dernier événement) alors que le focus est le pair 1.
- `with no focus, a single peer MCP is shown and two peers are ambiguous`.
- `offline OpenCode clears every per-peer MCP view`.
- `a peer MCP view is cleared when that peer disconnects or degrades` (alias identique, aucun nom réel
  dans les événements).
- Mise à jour des tests `state.mcp` : l'inconnu est `undefined`, pas `{online:0,total:0}`.

### F04 — libération d'un alias avant insertion

**Cause** : `ensure()` appelait `aliasFor()` ; à 64 alias occupés, il retournait `null` et la nouvelle
session était perdue. Le `prune()` d'éviction `MAX_SESSIONS`/`HARD_MAX_SESSIONS` ne pouvait plus être
atteint, et `HARD_MAX_SESSIONS=256` était trompeur.

**Précision baseline** : le commit audité `535bc82` contient déjà `9b95c74`, qui borne les alias à
`S01..S64`. Le défaut « alias S65 » est **antérieur** à cette baseline et n'y est plus présent. Le
défaut F04 est la **saturation** : quand les 64 alias sont occupés, `ensure()` ignore la nouvelle
session, même si une session détachée, terminale ou inactive pourrait être libérée. Le script de
baseline corrigé (64 sessions dont une détachée, puis une nouvelle) renvoie
`{"count":64,"hasNew":false,"detachedStillPresent":true}` : aucune éviction, la nouvelle session est
perdue. Le script S65 cité dans l'analyse initiale appartenait à l'état pré-`9b95c74` et ne doit pas
être attribué à `535bc82`.

**Correction** :
- limite effective et dure : **64** (pool d'alias `S01..S64`) ; `HARD_MAX_SESSIONS` est supprimé ;
- avant insertion, un candidat est libéré dans l'ordre : détaché, terminal, inactive la plus ancienne ;
- jamais candidat : la session manuellement sélectionnée et toute session avec permission/question en
  attente ;
- si toutes les sessions sont indispensables : la nouvelle session est ignorée,
  `registry.saturated` augmente et le bridge logue une saturation explicite (aucun alias > `S64`,
  aucun doublon) ;
- l'éviction supprime l'entrée métriques et notifie le bridge (`onSessionEvicted`) ; la source oublie
  alors la propriété, ce qui évite les fantômes ;
- `prune()` ne fait plus d'éviction de dépassement : les TTL restent seuls.

**Tests** (`bridge/test/registry.test.ts`, 12 cas) :
64/65 sessions, éviction détaché → terminal → inactive, protection du pin manuel et des interactions,
saturation à 64 protégées, **256 créations** avec 192 évictions, alias uniques `S01..S64`, métriques
synchronisées (`input=64`), appels d'outils concurrents de type sous-agent (aucune ligne en plus),
et l'ancien test de plafond 256 remplacé par 64 + saturation.
La source est testée par `a registry eviction notifies the source and frees the session ownership` ;
le bridge par `a registry alias eviction notifies the bridge owner callback`.

### F05 — sessions terminales détachées après leur notification

**Cause** : `closePeerSessions()` ne détachait que les sessions non terminales. Une session terminée
restait attachée à un pair disparu et pouvait rester affichée comme IDLE jusqu'au TTL de session
(30 min), au lieu de sa notification (4 s / 30 s / 10 s selon succès/erreur/interruption).

**Correction** : la source mémorise le statut et l'instant terminal ; à la perte du pair, une session
terminale est détachée à l'expiration de son TTL de notification (timer borné, `unref`), les autres
immédiatement. La propriété est oubliée tout de suite ; un événement ultérieur du pair qui revient
annule le détachement en attente (`cancelPendingDetach`). À l'arrêt, tous les timers sont annulés et
les détachements restants sont immédiats. La sélection manuelle et le retour AUTO sont couverts par
les tests de focus/registre ; l'expiration du détaché reste soumise à `DETACHED_TTL_MS` (5 min).

**Tests** :
- `a terminal notification is detached when its TTL expires` (TTL injecté à 80 ms) ;
- `a new event cancels a pending terminal detach` ;
- `a manual pin falls back to AUTO when its session is detached` ;
- `a detached session is pruned after its own TTL`.

### F06 — ordonnancement équitable des trames volumineuses

**Cause** : dans `tick()`, `sessions` était testé avant `state`. Une fenêtre qui change à chaque tick
renvoyait `sessions` à chaque tick et STATE n'était jamais atteint. Reproduit sur la baseline :
**0 trame STATE en 3 s** avec trois sessions actives et des tokens changeant à chaque tick.

**Correction** : ordonnanceur borné à une trame volumineuse par tick :
- une demande explicite du device (triple, `very_long`, resync) et la première fenêtre SESSIONS sont
  urgentes ;
- sinon, STATE conserve sa cadence ; SESSIONS et MCP ont un délai maximal de `BULK_MAX_DELAY_MS`
  (200 ms) et prennent le tick le plus ancien en attente si nécessaire ;
- quand STATE et MCP sont dus ensemble, la trame la moins récemment envoyée passe d'abord ;
- le double ACK du handshake, la séparation des trames, le RX 1024 B et la limite NDJSON 2048 B sont
  inchangés ; le transport USB n'a pas été modifié.

**Tests** :
- `STATE keeps its cadence while SESSIONS changes on every tick` — baseline : « STATE was starved:
  0 frames in 3 s » ; après : STATE reste servi et SESSIONS passe aussi.
- Les tests existants « une seule trame volumineuse par tick », « MCP différé », « pas de renvoi sur
  heartbeat » et les tests multi-session restent verts.

### F07 — priorité des interactions en MANUAL

**Cause** : `pending` filtrait `session.id !== manual.id`, donc une permission sur le pin n'était pas
comparée ; une question sur une autre session pouvait remplacer le pin, même si le pin avait une
permission plus prioritaire.

**Correction** : la session manuelle participe à la comparaison. Seule une priorité **strictement
supérieure** sur une autre session déclenche l'override ; à priorité égale (deux permissions), le pin
manuel reste. La résolution restaure le pin sans geste supplémentaire. Aucune permission n'est
acceptée/refusée depuis le Buddy : le bridge ne fait que refléter les identifiants reçus.

**Tests** :
- `MANUAL keeps a permission on the pinned session over a question elsewhere` — échoue sur la
  baseline (« the pinned permission is not replaced by a question »).
- `a higher-priority permission elsewhere overrides a question on the pin`.
- `two permissions: the manual pin wins an equal priority deterministically`.
- `resolving the interactions restores the manual pin without another gesture`.

### F08 — snapshot de reconnexion du plugin

**Cause** : la liste des sessions restaurées était limitée à 8 (`if (restored.length < 8)`), alors que
la page en contient jusqu'à 20 ; les permissions des sessions suivantes n'étaient jamais réconciliées.
Aucune question n'était restaurée, et après `source=degraded` le plugin se réabonnait sans refaire de
snapshot : les permissions apparues pendant la panne restaient inconnues.

**Correction** :
- toutes les sessions du snapshot (bornées par la page de 20) sont réconciliées, plus de limite à 8 ;
- après un `source=degraded`, le prochain abonnement réussi déclenche un snapshot complet
  (sessions + MCP + permissions) avant de reprendre le flux, avec file d'attente des événements live ;
- les questions ne sont **pas** restaurées : `@opencode/plugin@2.0.16` expose `session`, `mcp`,
  `permission`, etc., mais **aucun domaine `question`**. Aucune donnée n'est inventée ; les événements
  `question.asked` live continuent d'être transmis. La limitation est documentée ici et dans le code.

**Tests** (`plugin/opencode-buddy/snapshot.test.mjs`) :
- `permissions are restored for every session in the snapshot, not only eight` — baseline : timeout
  en attendant 20 `permission.sync` (le cap 8 n'en produit que 8).
- `a degraded source takes a fresh snapshot when its subscription recovers` — baseline : timeout,
  `session.list` n'est pas rappelé ; après : deuxième snapshot et `ses_b` réconciliée.

## 4. Résultats avant / après

| Constat | Baseline `535bc82` | Après `953923c` |
| --- | --- | --- |
| F01 | test non-propriétaire échoue (fermeture acceptée) | passe (fermeture ignorée, propriétaire préservé) |
| F02 | statut WORKING avec tokens de la session manuelle | statut et métriques de la même session |
| F03 | script : focus pair 1, MCP `online=2` (dernier événement pair 2) | MCP du pair 1 ; inconnu = `--`, jamais `0/0` |
| F04 | script : 64 sessions dont une détachée, puis nouvelle → `hasNew:false`, détachée conservée, aucune éviction (le plafond `S01..S64` était déjà garanti par `9b95c74`) | éviction détaché/terminal/inactive, 64 max, saturation comptée |
| F05 | code : session terminale jamais détachée par `closePeerSessions` | détachement à l'expiration du TTL de notification |
| F06 | test : 0 trame STATE en 3 s sous changement continu de SESSIONS | STATE servi, SESSIONS/MCP bornés à 200 ms d'attente |
| F07 | test : question ailleurs remplace la permission du pin | permission du pin conservée, override seulement si strictement supérieur |
| F08 | test : 8 `permission.sync` max, pas de resnapshot après dégradation | 20 sessions réconciliées, resnapshot après dégradation |

Les tests F01, F02, F06, F07 et F08 ont été exécutés sur un worktree temporaire au commit `535bc82`
(worktree supprimé ensuite). F03 et F04 ont été confirmés par script sur la baseline ; pour F04, le
script baseline montre la nouvelle session ignorée et la session détachée conservée, sans alias
`S65` (le plafond était déjà corrigé par `9b95c74`). F05 est confirmé par lecture du chemin
`closePeerSessions` de la baseline, puis couvert par le test à TTL injecté sur la branche corrigée.

## 5. Quality gates

Commande : `./scripts/qa.sh --coverage --firmware` → **QA PASS (coverage=1 firmware=1)**, sur
`953923c` (les ajustements documentaires postérieurs ne changent aucun code).

| Gate | Résultat |
| --- | --- |
| TypeScript (`tsc --noEmit`) | PASS |
| ESLint (bridge, tests) | PASS |
| Tests bridge | **201 tests, 199 pass, 0 fail, 2 skipped** |
| Couverture bridge | **95,62 % lignes, 88,39 % branches, 86,23 % fonctions** |
| Tests plugin | **33 / 33 PASS** |
| Tests scripts | 15 / 15 PASS |
| Validation protocole | 14 valides, 17 invalides, exemples PASS |
| Tests firmware host | PASS (protocole, localisation, gestes, TX, fuzz 10 000 cas) |
| Build + tests preview | PASS (12 / 12), tick tables PASS |
| Build firmware release | PASS — RAM 22 828 B, flash 384 614 B, `sha256 e7149e62…` |
| Firmware | **image identique à l'image validée, aucun flash** |

Le simulateur est exercé par les suites multi-session et les tests bridge ; le fuzzing existant
(`fuzz.test.ts`, 10 000 cas) reste vert. Aucune nouvelle dépendance.

**Les 2 tests ignorés** sont les deux cas de `bridge/test/ipc-platform.test.ts` (named pipe Windows
natif), marqués `skip: process.platform !== 'win32'` : ils exigent un hôte Windows et ne peuvent pas
s'exécuter sous Linux. Le transport IPC n'a pas été modifié par cette remédiation ; ils restent donc
la seule preuve de plateforme non exécutée ici. Le troisième `skip` (`ipc.test.ts`, garde de socket
Unix) s'exécute sur Linux et ne fait pas partie des deux exclus.

## 6. Fichiers modifiés

Code :
- `bridge/src/bridge.ts` — scheduler, MCP en attente, `clearMcp`, callback d'éviction.
- `bridge/src/live/source.ts` — propriété, pairs stale/dégradés, détachement terminal différé, MCP par pair.
- `bridge/src/normalize/normalizer.ts` — champ interne `peer` sur `mcp.status`.
- `bridge/src/state/focus.ts` — priorité des interactions en MANUAL.
- `bridge/src/state/reducer.ts` — statut du focus vs agrégat.
- `bridge/src/state/registry.ts` — alias/éviction/saturation, MCP par pair, `snapshotWithMcp`.
- `bridge/src/state/types.ts` — `peer?` sur `mcp.status`.
- `plugin/opencode-buddy/index.js` — toutes les permissions, resnapshot après dégradation.

Tests :
- `bridge/test/registry.test.ts` (nouveau, 12 cas) ;
- `bridge/test/ipc.test.ts` (+7 cas) ;
- `bridge/test/reducer.test.ts` (+3 cas, plafond 256 remplacé) ;
- `bridge/test/focus.test.ts` (+4 cas) ;
- `bridge/test/bridge.test.ts` (+2 cas) ;
- `plugin/opencode-buddy/snapshot.test.mjs` (nouveau, 2 cas).

Documentation :
- `docs/multi-session-implementation.md` — limite 64 effective, éviction/saturation, focus/MCP, tests.
- `docs/design/multi-session-dashboard.md` — limite effective.
- `docs/dashboard-metrics.md` — MCP par pair et inconnu.
- `docs/audit-multi-session-2026-12-02.md` — ce rapport.

## 7. Commits locaux

| Commit | Contenu |
| --- | --- |
| `953923c` | `fix: remediate the multi-session reliability audit` — F01 à F08, tests et documentation associée |
| `db1e752` | `docs: record the multi-session reliability audit` — ce rapport |
| `ffb015a` | `docs: clarify the F04 baseline and the Windows-only skips` |
| `9914355` | `chore(plugin): bump the Buddy plugin to 0.1.1` — marqueur de déploiement |

Fusion **fast-forward** de `fix/multi-session-reliability` dans `main` le 2026-12-02 : `main` =
`9914355`. Aucun push ; `origin/main` reste à `535bc82`.

## 8. Impacts Windows / Linux

- Aucun changement de transport : socket Unix et named pipe Windows inchangés.
- Les nouvelles structures sont des `Map`, `setTimeout`/`clearTimeout`, spreads et `JSON.stringify`,
  disponibles à l'identique sous Node 22+ sur les deux plateformes.
- Les tests `ipc-platform` et `opencode-config` restent verts sous Linux ; aucun test natif Windows
  n'a été exécuté dans cette intervention (pas d'hôte Windows disponible ici). La compatibilité
  Windows est donc **préservée par construction et par les tests existants**, pas re-mesurée nativement.
- Aucun **test** n'a ouvert le port série : ils utilisent des transports mémoire ou des sockets
  temporaires, jamais `/dev/ttyACM0`. Le seul accès au device est celui du bridge LIVE normal,
  redémarré une fois pendant le déploiement ; aucune campagne USB.

## 9. Procédure de mise à niveau et de rollback (exécutée le 2026-12-02)

La procédure ci-dessous a été appliquée avec l'accord explicite du Product Owner ; le résultat et
les chemins de sauvegarde sont en §11. Elle reste la référence pour un rollback.

Mise à niveau :
1. Sauvegarder l'installation : `cp -a ~/.local/share/opencode-buddy/app ~/.local/share/opencode-buddy/app.bak-$(date +%Y%m%d-%H%M%S)`.
2. Construire depuis la branche : `cd bridge && npm run build` (le plugin est du JavaScript, sans build).
3. Préparer un préfixe de staging et y copier `bridge/dist` + `plugin/opencode-buddy` ; lancer
   `npm run diagnose:opencode` depuis le staging pour vérifier le socket et la configuration, sans
   ouvrir le port série.
4. Accord obtenu : arrêter `opencode-buddy.service`, remplacer le contenu de `app/bridge/dist` et
   `app/plugin/opencode-buddy` depuis le staging, redémarrer le service.
5. Vérifier `bridge status=ready`, `opencode peer=…`, l'absence de `ack timeout` et la réception des
   trames `state`/`sessions` ; ne pas lancer `npm run live` en parallèle (un seul propriétaire du port).

> **Correction 2026-12-03.** La variante de restauration par `cp -a` vers un répertoire déjà existant
> est retirée : elle pouvait créer `dist/dist` et `opencode-buddy/opencode-buddy`. La procédure
> ci-dessous copie uniquement vers un chemin de staging **absent**, vérifie les empreintes, puis
> effectue le remplacement par **renommage réversible**. Elle a été exercée dans un répertoire
> temporaire isolé, sans toucher au bridge LIVE ni à un service.

Rollback (restauration réversible par renommage) :

Variables utilisées ci-dessous :
`app="$HOME/.local/share/opencode-buddy/app"`,
`backup="$HOME/.local/share/opencode-buddy/backups/reliability-9914355"`,
`stamp="$(date +%Y%m%dT%H%M%SZ)"`.

1. Arrêter le service : `systemctl --user stop opencode-buddy`. Ne pas lancer le bridge manuellement
   en parallèle : un seul propriétaire du port.
2. Vérifier la sauvegarde **avant** de toucher l'installation. La sauvegarde indépendante n'est
   jamais déplacée ni supprimée :
   ```sh
   test -f "$backup/app/bridge/dist/bridge.js"
   test -f "$backup/app/plugin/opencode-buddy/index.js"
   sha256sum "$backup/app/bridge/dist/bridge.js" \
             "$backup/app/plugin/opencode-buddy/index.js"
   # comparer aux empreintes enregistrées lors du déploiement
   # (5a3d1829… et 0f123a05… pour le build 0.1.0 sauvegardé)
   ```
3. Préparer un staging **neuf** depuis les copies rapides si elles existent, sinon depuis la
   sauvegarde indépendante. La destination doit être absente avant chaque `cp -a` ; c'est la seule
   utilisation autorisée de `cp -a` :
   ```sh
   stage_dist="$app/bridge/dist.stage-$stamp"
   stage_plugin="$app/plugin/opencode-buddy.stage-$stamp"
   test ! -e "$stage_dist"
   test ! -e "$stage_plugin"

   if [ -d "$app/bridge/dist.rollback-9914355" ]; then
     cp -a "$app/bridge/dist.rollback-9914355" "$stage_dist"
   else
     cp -a "$backup/app/bridge/dist" "$stage_dist"
   fi
   if [ -d "$app/plugin/opencode-buddy.rollback-9914355" ]; then
     cp -a "$app/plugin/opencode-buddy.rollback-9914355" "$stage_plugin"
   else
     cp -a "$backup/app/plugin/opencode-buddy" "$stage_plugin"
   fi

   test ! -e "$stage_dist/dist"
   test ! -e "$stage_plugin/opencode-buddy"
   grep '"version"' "$stage_plugin/package.json"   # doit afficher 0.1.0
   sha256sum "$stage_dist/bridge.js" "$stage_plugin/index.js"
   ```
   Si une empreinte ne correspond pas, s'arrêter : ne pas remplacer l'installation avec un staging
   incomplet.
4. Remplacer les composants exacts par renommage. Chaque destination est absente après le premier
   `mv` ; aucun `cp -a` n'est fait vers `dist` ou `opencode-buddy` :
   ```sh
   mv "$app/bridge/dist" "$app/bridge/dist.failed-$stamp"
   mv "$stage_dist" "$app/bridge/dist"
   mv "$app/plugin/opencode-buddy" "$app/plugin/opencode-buddy.failed-$stamp"
   mv "$stage_plugin" "$app/plugin/opencode-buddy"
   ```
   Si l'un des swaps échoue, exécuter le bloc inverse ci-dessous **avant** de redémarrer :
   ```sh
   if [ -e "$app/bridge/dist" ]; then mv "$app/bridge/dist" "$stage_dist"; fi
   if [ -e "$app/bridge/dist.failed-$stamp" ]; then mv "$app/bridge/dist.failed-$stamp" "$app/bridge/dist"; fi
   if [ -e "$app/plugin/opencode-buddy" ]; then mv "$app/plugin/opencode-buddy" "$stage_plugin"; fi
   if [ -e "$app/plugin/opencode-buddy.failed-$stamp" ]; then mv "$app/plugin/opencode-buddy.failed-$stamp" "$app/plugin/opencode-buddy"; fi
   ```
5. Vérifier les composants restaurés, puis redémarrer le service et contrôler `bridge ready` +
   `peer` comme ci-dessus :
   ```sh
   test ! -e "$app/bridge/dist/dist"
   test ! -e "$app/plugin/opencode-buddy/opencode-buddy"
   grep '"version"' "$app/plugin/opencode-buddy/package.json"   # doit afficher 0.1.0
   sha256sum "$app/bridge/dist/bridge.js" "$app/plugin/opencode-buddy/index.js"
   ```
6. Retour arrière du rollback (remettre la version 0.1.1) : arrêter le service, renommer les
   répertoires restaurés en `.restored-$stamp`, puis remettre les `.failed-$stamp` à leur place par
   `mv`. Conserver les `.restored-*` jusqu'à la confirmation ; la sauvegarde indépendante
   `backups/reliability-9914355/app` reste intacte. Aucun firmware, NVS ou partition n'est touché :
   le rollback est uniquement logiciel et aucune migration de données n'est nécessaire.

## 10. Limites et points non vérifiés

- **Questions** : pas d'API `question.list` dans `@opencode/plugin@2.0.16` ; la restauration des
  questions après reconnexion n'est pas possible sans inventer des données. Les événements live
  restent transmis ; la limitation est explicite.
- **MCP** : expiration par liveness du pair, pas par TTL mural (le plugin ne publie pas
  périodiquement). Documenté dans la sémantique.
- **Windows** : pas de campagne native ; seuls les tests Linux et les tests de plateforme existants
  ont été exécutés.
- **Matériel** : aucun test USB, aucun flash, aucun soak/endurance, aucune campagne VMware ; le
  firmware installé et les binaires RC1/multi-session sont intacts.
- **Déploiement** : effectué localement le 2026-12-02 (§11) ; sauvegarde et rollback disponibles.
- **Triple appui** : non exercé physiquement pendant la fenêtre de validation (utilisateur pas devant
  le device) ; la logique AUTO/MANUAL/triple est couverte par les tests.

## 11. Déploiement local effectué (2026-12-02)

| Élément | Valeur |
| --- | --- |
| Commit de code déployé | `9914355` (`main`, fast-forward depuis `535bc82`) |
| Bridge | 0.2.0, `dist` reconstruit depuis `9914355` |
| Plugin | 0.1.1 (version déployée, hello confirmé) |
| Service | `opencode-buddy.service` actif, une seule instance (superviseur + launcher + `live.js`) |
| Installation | `~/.local/share/opencode-buddy/app` (celle utilisée par le service) |
| Backup complet | `~/.local/share/opencode-buddy/backups/reliability-9914355/app` |
| Configurations sauvegardées | `.../reliability-9914355/opencode.json`, `mcp.json`, `opencode-buddy.service.txt` |
| Rollback rapide | `app/bridge/dist.rollback-9914355` et `app/plugin/opencode-buddy.rollback-9914355` |
| Firmware | `e7149e62…` inchangé ; aucun flash, aucun rebuild |
| Validation LIVE | `bridge ready`, `opencode peer=1 … plugin=0.1.1`, `state`/`sessions`/`mcp` reçus, données réelles (tokens, sessions, focus, `mcp online=9 total=13`), aucune erreur après le handshake |
| Triple appui | non exercé physiquement (utilisateur pas devant le device) ; logique couverte par les tests |

Le serveur OpenCode existant (PID 5401, démarré à 08:45) n'a pas été redémarré : il a rechargé le
plugin déployé et son hello rapporte `version=0.1.1`. Les sessions existantes sont préservées. Le
seul avertissement observé est le `message before handshake type=heartbeat` transitoire au démarrage,
sans `E_PARSE`, `resync`, `handshake retry` ni `ack timeout` après le handshake.

## 12. Conclusion

Les huit constats sont traités : sept défauts confirmés et corrigés, F08 corrigé pour les permissions
et la reprise après dégradation, avec la limitation « questions » documentée. Les gates logiciels
passent, l'image firmware est inchangée, aucun dashboard/geste/écran/état/langue/renderer n'a été
modifié. Le bridge 0.2.0 et le plugin 0.1.1 sont déployés localement sur l'installation quotidienne,
avec sauvegarde et rollback vérifiés.
