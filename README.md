# Qyveil: isolierter iOS-Call-SDK-Build

Dieses Repository enthält ausschließlich die Buildvorbereitung für einen
experimentellen `LiveKitWebRTC`-SDK-Kandidaten. Es enthält **nicht** die
Qyveil-App, Nutzerdaten oder Zugangsschlüssel. Ein erfolgreicher SDK-Build
ist noch keine Freigabe für post-quanten-geschützte Audio-/Videoanrufe.

Das Repository startet keine GitHub-Actions-Builds. Unter
`docs/qualify-call-sdk.yml` liegt lediglich eine nicht aktive Workflow-Vorlage.
Für deinen lokalen Mac-Build wird sie nicht benötigt.

## 1. Mac vorbereiten

Benötigt werden:

- ein Apple-Silicon-Mac (`uname -m` muss `arm64` anzeigen);
- vollständiges Xcode 26 oder neuer, einmal gestartet und eingerichtet;
- Python 3.11 oder neuer, Node.js, Git, `patch` und `zip`;
- ausreichend freier Speicher und Internetzugang: Der Build lädt umfangreiche
  Chromium-/WebRTC-Quellen und Toolchains nach.

Es werden keine Apple-Signierzertifikate, APNs-Schlüssel oder App-Passwörter
benötigt. Die aus festgelegten Quellen geladenen Buildwerkzeuge werden
ausgeführt; verwende dafür möglichst eine separate Buildumgebung.

## 2. Repository auschecken und Voraussetzungen prüfen

Klone dieses private Repository mit deinem eigenen GitHub-Zugang oder
GitHub Desktop. Öffne danach ein Terminal im Stammordner des Checkouts.

```sh
uname -m
xcodebuild -version
xcrun --sdk iphoneos --show-sdk-path
python3 --version
node --version
git --version
command -v patch zip
```

`xcodebuild` muss das vollständige Xcode verwenden, nicht nur die separat
installierten Command Line Tools. Falls Xcode oder Berechtigungen fehlen,
behebe dies zuerst in deiner lokalen Xcode-Einrichtung.

## 3. Lokale Vorprüfungen

```sh
python3 artifacts/cryptlink/crypto/call-qualification/build_sdk.py --describe
PYTHONDONTWRITEBYTECODE=1 python3 artifacts/cryptlink/crypto/call-qualification/test_runner.py
node artifacts/cryptlink/scripts/test-call-media-qualification.mjs
```

Bei der Python-Prüfung darf der zusätzliche Test mit externem Originalheader
als übersprungen erscheinen, wenn kein `--upstream-header` angegeben wurde.
Das ist kein bestandener nativer SDK-Test.

## 4. SDK mit Xcode-Werkzeugen bauen

Es gibt hier bewusst keine `.xcodeproj`-Datei zum direkten Öffnen.
Das Skript baut WebRTC mit dessen GN/Ninja-Buildsystem und verwendet
dabei Xcode und die Apple-SDKs. Starte es aus dem Repository-Stammordner:

```sh
bash
set -o pipefail
WORK="$HOME/qyveil-sdk-build-$(date +%Y%m%d-%H%M%S)"
printf 'Buildordner: %s\n' "$WORK"
python3 artifacts/cryptlink/crypto/call-qualification/build_sdk.py \
  --build --work-dir "$WORK" 2>&1 | tee "$WORK.log"
```

Der Buildordner muss **neu und noch nicht vorhanden** sein. Das Skript
überschreibt keine vorhandenen Checkouts. Notiere den ausgegebenen Pfad.
Der erste vollständige Apple-Build ist noch nicht bestätigt; eventuelle
Buildfehler müssen wir anhand des Protokolls beheben.

Der Build verändert weder die App-Abhängigkeiten noch die Xcode-
Systemeinstellungen und startet keine App-Store-Veröffentlichung.

## 5. Ergebnisse zurückgeben

Nach erfolgreichem Build liegen die Ergebnisse unter `$WORK/result/`:

- `LiveKitWebRTC.xcframework.zip` — SDK samt Lizenzmaterial und lokalem Patch;
- `qualification.json` — Status und SHA-256 des SDK-Archivs;
- `native-tests.json` — tatsächlich ausgeführte native Tests;
- `headers.json` — Prüfung der öffentlichen SDK-Schnittstellen;
- `deps-revisions.txt` und `source-lock.json` — Herkunft der Buildquellen;
- Probe-Bibliotheken für Gerät und Simulator.

Prüfe den Archivhash:

```sh
shasum -a 256 "$WORK/result/LiveKitWebRTC.xcframework.zip"
```

Dieser Wert muss mit `artifactSHA256` in `qualification.json` übereinstimmen.
Gib das SDK-Archiv, die JSON-Berichte und die Revisionsdateien gemeinsam
zurück. Große Binärdateien bitte **nicht in Git committen**. Verwende
stattdessen beispielsweise einen manuell erstellten Release in diesem
privaten Repository oder einen geeigneten Datei-Upload.

Falls der Build fehlschlägt: Gib zuerst `$WORK.log` und die bereits vorhandenen
Dateien aus `result/` zurück. Wenn der Fehler vor dem Anlegen des Buildordners
auftritt, existiert möglicherweise nur das Log. Prüfe Protokolle vor dem Teilen
auf lokale Pfade oder andere Angaben, die du nicht weitergeben möchtest.

## Noch nicht bestätigt

`releaseReady` bleibt absichtlich `false`. Der Build führt native
Schlüssel-/Pakettests aus und kompiliert/verlinkt einen iOS-API-Probeaufruf;
er führt diesen Probeaufruf nicht auf einem iPhone aus. Tatsächliche
RTP-Medienverschlüsselung, authentifizierte frische Anrufschlüssel,
App-Integration und Tests zwischen zwei iPhones stehen weiterhin aus.

Technische Details und Grenzen:
[SDK-Kandidat](artifacts/cryptlink/crypto/call-qualification/README.md).
