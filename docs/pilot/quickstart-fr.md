# OpenCode Buddy — Guide de démarrage (français)

**Édition pilote 0.3.0.** OpenCode Buddy est un petit écran rond qui montre ce que fait votre agent
OpenCode : réflexion, appels d'outils, attente d'une autorisation, erreur, compactage ou fin de tâche.
C'est un afficheur et une surface de demande. Il n'accorde jamais une autorisation à votre place.

Votre Buddy est déjà assemblé et provisionné. **Ne le flashez pas.** Le firmware est l'image validée
`e7149e62…` (version firmware 0.2.0, protocole v1). La distribution hôte est la 0.3.0.

## 1. Dans la boîte

- Un OpenCode Buddy assemblé (ESP32-C3 Super Mini, écran rond 1,28", pad tactile).
- Un câble USB-C **de données**. Un câble d'alimentation seule ne fonctionne pas.
- Ce guide et la fiche des gestes.

Le Wi-Fi et le Bluetooth sont désactivés. L'USB transporte l'alimentation et les données. L'appareil
n'envoie rien sur le réseau.

## 2. Prérequis

| Élément | Exigence |
| --- | --- |
| Ordinateur | Linux x64, ou Windows 10/11 x64 |
| Node.js | **22 ou plus récent**, installé avant de commencer |
| OpenCode | version 2 (vérifiée avec 2.4.1 ; la base Windows a utilisé 2.4.2) |
| USB | un port USB libre et un câble de données |
| Droits | un compte utilisateur normal ; **aucun droit administrateur ou root** |

Vérifiez Node.js :

```sh
node --version    # v22.x ou plus récent
```

S'il manque :

- Windows : installez la version LTS depuis <https://nodejs.org> ou lancez
  `winget install OpenJS.NodeJS.LTS`, puis rouvrez PowerShell.
- Linux : utilisez les paquets de votre distribution ou l'archive LTS officielle. Ne désactivez ni la
  vérification TLS ni le proxy d'entreprise pour l'installer.

Sans le plugin OpenCode, l'écran reste OFFLINE. OpenCode continue de fonctionner quand le Buddy est
absent.

## 3. Branchement

1. Branchez le Buddy avec le câble USB-C de données.
2. L'écran affiche le visage Buddy et un pied de page indiquant la source.
3. Les premières secondes peuvent afficher `OFFLINE` ou `STALE` tant que le bridge et le plugin ne
   sont pas lancés.

Sous Linux, votre utilisateur doit pouvoir ouvrir le port série. La correction habituelle est :

```sh
sudo usermod -aG dialout "$USER"
# puis déconnexion et reconnexion de la session
```

Ne lancez jamais le bridge en root. Sous Windows, la carte apparaît comme un port COM ; aucun pilote
n'est normalement nécessaire pour le périphérique USB CDC natif.

## 4. Installer le logiciel hôte

Extrayez d'abord l'archive et vérifiez son SHA-256 avec la valeur publiée. L'installateur est en
**simulation par défaut** : il affiche ce qu'il ferait et n'écrit rien tant que vous n'ajoutez pas
`--apply` (Linux) ou `-Apply` (Windows).

### Linux (portée utilisateur, sans sudo)

```sh
tar -xzf opencode-buddy-0.3.0-linux-x64.tar.gz
cd opencode-buddy-0.3.0-linux-x64

# 1. Simulation
./linux/install.sh --plugin-project /chemin/vers/votre/projet

# 2. Application
./linux/install.sh --plugin-project /chemin/vers/votre/projet --apply

# 3. Lancer le bridge
~/.local/share/opencode-buddy/bin/opencode-buddy
```

- Préfixe par défaut : `~/.local/share/opencode-buddy`.
- L'entrée du plugin est ajoutée au fichier `opencode.json` ou `opencode.jsonc` de ce projet. Les
  autres plugins, fournisseurs, serveurs MCP, skills et agents sont préservés ; une sauvegarde
  horodatée est créée avant l'écriture.
- Utilisez `--plugin-global` à la place de `--plugin-project` seulement si vous voulez le plugin pour
  tous les projets. Cela modifie votre configuration OpenCode utilisateur ; relisez d'abord la
  simulation.
- Service **utilisateur** systemd facultatif (sans sudo) :

  ```sh
  ./linux/install-service.sh --apply
  systemctl --user status opencode-buddy.service
  ```

  Sans `--apply`, la commande affiche seulement le plan. Utilisez le désinstalleur pour le retirer.

### Windows (portée utilisateur, sans administrateur)

```powershell
Expand-Archive .\opencode-buddy-0.3.0-win32-x64.zip -DestinationPath .
cd .\opencode-buddy-0.3.0-win32-x64

# 1. Simulation
powershell -ExecutionPolicy Bypass -File .\windows\install.ps1 `
  -PluginProject C:\chemin\vers\votre\projet

# 2. Application
powershell -ExecutionPolicy Bypass -File .\windows\install.ps1 `
  -PluginProject C:\chemin\vers\votre\projet -Apply

# 3. Lancer le bridge
& "$env:LOCALAPPDATA\opencode-buddy\bin\opencode-buddy.cmd"
```

- Préfixe par défaut : `%LOCALAPPDATA%\opencode-buddy`.
- Le premier `-Apply` compile l'hôte Named Pipe réservé à l'utilisateur avec le compilateur .NET
  Framework fourni avec Windows. Aucun droit administrateur et aucun téléchargement ne sont requis.
- `-AutoStart` ajoute en plus une entrée de démarrage utilisateur masquée. Cela ne crée pas de
  service et ne demande pas d'élévation.
- Le ZIP n'est pas signé. Respectez les règles SmartScreen et de stratégie de script de votre
  organisation. Ne désactivez ni Defender, ni SmartScreen, ni la vérification TLS.

Le paquet Windows est préparé et compilé en croisé pour le pilote ; **la validation native de cette
archive 0.3.0 reste à faire**. Si Windows signale un problème, arrêtez et transmettez la sortie du
diagnostic.

## 5. Configurer OpenCode

L'installateur ne modifie que le tableau `plugins` (ou l'ancien `plugin`) et conserve une sauvegarde.
Pour modifier à la main, ajoutez le dossier du plugin installé :

```json
{
  "plugins": [
    "C:/Users/<vous>/AppData/Local/opencode-buddy/app/plugin/opencode-buddy"
  ]
}
```

Le chemin doit être un **dossier**, pas un fichier. Redémarrez OpenCode après la modification pour que
le serveur charge le plugin. Ne lancez pas `opencode service restart` pendant qu'une session d'agent
tourne : cela tue cette session.

Le plugin s'exécute dans le serveur OpenCode et ne transmet au bridge local que des états normalisés
et filtrés. Il n'envoie à l'appareil ni prompts, ni réponses, ni arguments d'outils, ni contenu de
fichier, ni chemins.

## 6. Les sept écrans

Touchez une fois pour avancer. Le pagineur en bas indique la position.

| # | Écran | Ce que vous lisez |
| --- | --- | --- |
| 1 | **BUDDY** | Expression et état, modèle/agent, pied de page de source (`LIVE`, `MOCK`, `OFFLINE`, `STALE`), mode silencieux, nombre de notifications. |
| 2 | **SESSION** | Durée d'exécution, modèle/agent, état, nombre de sessions actives. Le chronomètre se fige sur la valeur terminale. |
| 3 | **JETONS** | `SESSION TOTAL` avec les parts entrée (bleu) et sortie (lilas). C'est la consommation de la session, pas un pourcentage de contexte. `CTX --` tant qu'une occupation vérifiée n'existe pas. |
| 4 | **OUTILS** | Compteurs terminés, échoués et en cours, avec six barres de catégories libellées. Les arguments et chemins ne sont jamais affichés. |
| 5 | **RADAR MCP** | Serveurs MCP en ligne / total sur deux orbites, `n/total shown` si la liste est un sous-ensemble, et alias en rotation. |
| 6 | **SYSTÈME** | Hôte USB, disponibilité du bridge, disponibilité/version d'OpenCode, firmware, version du bridge, protocole majeur et code de diagnostic. |
| 7 | **SESSIONS** | Jusqu'à trois lignes visibles d'une fenêtre de quatre, alias stables `S01`…, modèle/état/jetons par session, ligne de focus, total et ligne AUTO/MANUEL. |

Une valeur absente affiche deux tirets. Zéro est une vraie valeur. Rien à l'écran n'est un prompt ou
un fichier.

## 7. Les cinq gestes

| Geste | Comment | Action |
| --- | --- | --- |
| **Appui court** | Appui bref puis relâchement | Écran suivant. |
| **Double appui** | Deux appuis courts en moins de 350 ms | Retour à l'écran BUDDY. |
| **Triple appui** | Trois appuis courts ; le deuxième relâchement attend 240 ms | Session suivante et écran SESSIONS. Passe en focus **MANUEL**. Après la dernière session, revient en **AUTO**. |
| **Appui long** | Maintenir au moins 1,5 s puis relâcher | Active ou désactive le mode silencieux (le mouvement s'arrête, les données continuent). |
| **Appui très long** | Maintenir pendant 5 s | Réinitialise les préférences locales (langue, mode silencieux, dernier écran) et revient en **AUTO**. Un message le confirme. |

Après 60 secondes sans contact, un tableau revient à BUDDY. Ce retour automatique est suspendu en
mode silencieux.

Le pad tactile est derrière la coque : appuyez au centre du visage, pas sur le bord. Une autorisation
n'est jamais accordée par un geste ; accordez-la ou refusez-la dans OpenCode.

## 8. Focus AUTO et MANUEL

Plusieurs clients ou sessions OpenCode peuvent tourner en même temps. Le bridge choisit une session
de **focus**.

- **AUTO (par défaut)** — la session la plus prioritaire gagne : une autorisation ou une question en
  attente passe avant erreur, nouvel essai, compactage, travail, réflexion, génération, succès,
  interruption et inactivité. À priorité égale, la session mise à jour le plus récemment gagne, avec
  un maintien anti-oscillation de 5 secondes. Une nouvelle autorisation prend immédiatement le focus.
- **MANUEL** — le triple appui épingle la session suivante. Une autorisation ou une question dans une
  autre session prend temporairement l'écran ; une fois résolue, l'écran revient à votre épingle. Si
  la session épinglée se ferme, se détache ou disparaît, le bridge revient en AUTO. Un appui très
  long ou un redémarrage du bridge revient aussi en AUTO.

L'écran SESSIONS affiche le mode (`AUTO` ou `MANUAL FOCUS Sxx`) et la plage d'alias. Une session
détachée reste visible en OFFLINE pendant cinq minutes, ne prend jamais le focus et ne compte jamais
comme active.

## 9. Démarrage automatique facultatif

- Linux : `./linux/install-service.sh --apply` écrit et active une unité systemd **utilisateur**.
  Vérifiez-la avec `systemctl --user status opencode-buddy.service` ; lisez les journaux avec
  `journalctl --user -u opencode-buddy.service`.
- Windows : relancez l'installateur avec `-AutoStart -Apply`. Il écrit
  `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\opencode-buddy.vbs`, qui démarre le bridge
  masqué à votre prochaine connexion. Retirez-le avec le désinstalleur ou en supprimant ce fichier.

Le bridge est facultatif : OpenCode continue de fonctionner si le Buddy ou le bridge est absent.

## 10. Diagnostic

Lancez le diagnostic en lecture seule. Il n'ouvre pas le port série, n'écrit aucun fichier et
n'utilise pas le réseau.

```sh
# Linux
./linux/doctor.sh

# Windows
powershell -ExecutionPolicy Bypass -File .\windows\doctor.ps1
```

Il vérifie Node.js, la configuration Buddy, la CLI OpenCode, le runtime IPC et son verrou, le
périphérique USB Espressif et vos permissions série. Un périphérique absent est un avertissement, pas
une erreur fatale. Ajoutez `--json` (Linux) pour une sortie lisible par machine.

Depuis un checkout source uniquement, le bridge dispose aussi d'un diagnostic de lien :

```sh
cd bridge && npm run diagnose
```

`npm run diagnose` ouvre le port : arrêtez d'abord le bridge LIVE. Ne lancez jamais deux processus
sur le même port série. La distribution empaquetée utilise le diagnostic en lecture seule ci-dessus.

## 11. Dépannage

| Symptôme | À vérifier |
| --- | --- |
| Aucun appareil détecté | Utilisez un câble USB **de données**, essayez un autre port, vérifiez `lsusb` (Linux) ou le Gestionnaire de périphériques → Ports (Windows). L'appareil est `303a:1001`. |
| `permission denied` sous Linux | Ajoutez votre utilisateur à `dialout`, puis déconnectez-vous et reconnectez-vous. Ne lancez pas en root. |
| `could not open port` / port occupé | Un autre processus possède le port. Arrêtez l'ancien bridge ou le diagnostic ; deux processus ne doivent jamais le partager. |
| L'écran reste OFFLINE | Le bridge tourne-t-il ? Le plugin est-il configuré dans le projet utilisé ? Redémarrez OpenCode normalement. Lancez le diagnostic. |
| L'écran montre un autre projet | Plusieurs clients OpenCode partagent un bridge. Triple appui pour épingler la session voulue ; AUTO revient à la session la plus prioritaire. |
| Autorisation affichée mais rien ne se passe | Accordez ou refusez dans OpenCode. Le Buddy est un afficheur et une surface de demande, jamais une autorité d'approbation. |
| Écran figé ou mauvaise langue | Un appui très long réinitialise les préférences locales. Si le problème persiste, rebranchez l'appareil et consultez le journal du bridge. |
| Le démarrage automatique ne fonctionne pas | Linux : `systemctl --user status opencode-buddy.service` et le journal. Windows : vérifiez le fichier du dossier Démarrage et le chemin du lanceur. |
| Erreur Named Pipe sous Windows | Relancez `windows\install.ps1 -Apply` pour compiler l'hôte du pipe ; vérifiez qu'un `opencode-buddy` ne tourne pas déjà. |

Ne corrigez pas un handshake USB en augmentant les délais ou les tampons. L'auto-écho de l'ESP32-C3
au démarrage à froid est une contrainte connue ; le firmware et le bridge s'en remettent déjà.

## 12. Mise à jour, retour arrière et désinstallation

- **Mise à jour** — extrayez la nouvelle archive et lancez son installateur avec le même préfixe et
  la même cible de plugin. L'application précédente est conservée pour le retour arrière.
- **Retour arrière** — Linux : `./linux/install.sh --rollback --apply` ; Windows :
  `.\windows\rollback.ps1 -Apply`. L'application précédente est restaurée et la version remplacée
  devient la nouvelle cible de retour arrière. L'entrée du plugin, le démarrage automatique, l'unité
  et les réglages ne changent pas.
- **Désinstallation** — Linux :

  ```sh
  ./linux/uninstall.sh --plugin-project /chemin/vers/votre/projet --apply
  ```

  Windows :

  ```powershell
  .\windows\uninstall.ps1 -PluginProject C:\chemin\vers\votre\projet -Apply
  ```

  Le désinstalleur retire uniquement l'application Buddy, sa copie précédente, ses lanceurs, son
  entrée de plugin correspondante et tout fichier de démarrage ou unité inchangé qu'il a enregistré.
  OpenCode, les autres plugins, les serveurs MCP, la configuration utilisateur, les réglages et les
  sauvegardes sont préservés. Le firmware n'est jamais effacé.

## 13. Confidentialité

- L'appareil ne reçoit que des états normalisés, des compteurs et des alias. Il ne reçoit jamais de
  prompts, réponses, arguments d'outils, commandes shell, contenus de fichiers, chemins, identifiants
  de session ou de requête.
- Le paquet hôte ne contient aucun jeton personnel, clé API, modèle, configuration MCP, chemin,
  donnée OpenCode ni sauvegarde flash. Chaque utilisateur installe sa propre configuration.
- Aucune télémétrie, aucune exécution distante, aucune approbation automatique, aucun service réseau.
- Les diagnostics sont optionnels, locaux et nettoyés.

## 14. Licences et support

Le projet est sous licence MIT. Les notices tierces et le SBOM sont dans l'archive
(`THIRD_PARTY_NOTICES.md`, `THIRD_PARTY_LICENSES/`, `sbom.cdx.json`). Le firmware lie le cœur Arduino
(LGPL-2.1), ESP-IDF (Apache-2.0), LovyanGFX (BSD-2) et ArduinoJson (MIT) ; la source et les
instructions de reconstruction sont dans le dépôt.

Pour un problème du pilote, envoyez la sortie du diagnostic et la version exacte de la distribution
(`0.3.0`), jamais vos jetons, votre configuration ou des données personnelles.
