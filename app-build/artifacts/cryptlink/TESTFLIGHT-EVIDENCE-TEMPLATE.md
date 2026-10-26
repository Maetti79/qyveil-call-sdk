# Qyveil — lokaler Geräte-, Build- und Testnachweis

Diese leere Vorlage ist kein Testergebnis und kein unabhängiger Audit.
Pro Testlauf lokal kopieren, z. B. nach
`generated-artifacts/device-evidence/` im Workspace-Stamm (von Git und
Veröffentlichung ausgeschlossen), oder außerhalb des Projekts offline führen.
Keine automatische Erfassung, Übertragung, Telemetrie oder Tracking.
Ausgefüllte Nachweise nicht ins Repository übernehmen.

## Datenschutz und Zuordnung

- Nur wegwerfbare synthetische Testdaten verwenden; **keine PINs, Nachrichten
  (auch keine Testinhalte), Schlüssel, vollständigen Links, QR-Inhalte oder
  Gerätekennungen** in den Nachweis aufnehmen.
- Keine Seriennummer, UDID, IDFA/IDFV, Gerätebezeichnung mit Personenname,
  Apple-ID, Telefonnummer oder sonstige Kontaktdaten. „A“/„B“ sind nur lokale
  Rollen für diesen Testlauf, keine dauerhaften Geräte- oder Personenkennungen.
- Nur generisches Modell (z. B. iPhone 15), iOS-Version und lokalen Tester-Alias
  notieren. Keine Screenshots mit vertraulichen Inhalten, Logs oder Speicherabbilder
  anhängen; Beobachtungen ohne Inhalte beschreiben.
- Auf **jedem** nativen Testgerät: Qyveil → Einstellungen → Installierte App
  öffnen und **App-Version + Native Buildnummer** abschreiben. Die Anzeige liest
  die installierte Runtime/Binärdatei, nicht app.json. Fehlend = „unbekannt“,
  niemals aus Projektdateien oder einer geplanten Buildnummer ergänzen.
- Mit den Angaben der tatsächlich in TestFlight installierten Version abgleichen.
  Die Runtime-Anzeige allein beweist weder TestFlight-Herkunft noch Signatur,
  Quellstand oder unabhängige Sicherheitsprüfung. Development-/instrumentierte
  QA-Builds separat kennzeichnen; Browser/Expo Go nicht als native Abnahme werten.
- Frühere Nutzerberichte ohne dokumentierte Buildzuordnung bleiben
  **„Nutzerbericht, Build unbekannt“**. Nicht rückwirkend Build 3 zuweisen.
  Ein neuer Lauf ist neuer Nachweis, kein Beleg für einen früher installierten Build.

## Testlauf (leer ausfüllen)

- Datum/Uhrzeit mit Zeitzone:
- Lokaler Tester-Alias (kein Klarname nötig):
- Zweck: [ ] TestFlight-Abnahme [ ] Development/QA [ ] Browser-Entwicklungstest
- Referenz: Abschnitt und einzelner Fall aus
  [TESTFLIGHT-PRIVACY-CHECKLIST.md](TESTFLIGHT-PRIVACY-CHECKLIST.md):

| Angabe | Peer A | Peer B (falls beteiligt) |
| --- | --- | --- |
| Plattform und generisches Modell | | |
| iOS-/Betriebssystemversion | | |
| Laufzeit: native App / Expo Go / Browser | | |
| App-Version aus „Installierte App“ | | |
| Native Buildnummer aus „Installierte App“ | | |
| TestFlight-Version/Build abgeglichen: ja / nein / unbekannt / nicht zutreffend | | |
| Installation: TestFlight / Development / instrumentierte QA / Browser / unbekannt | | |
| Neuinstallation oder Update (bei Update: vorherige Version/Build, falls belegt) | | |

Browser und Expo Go haben keinen nativen Qyveil-Buildnachweis; dort „nicht
zutreffend“ eintragen. Bei unbekanntem nativen Build ist keine buildbezogene
Abnahme möglich. Keine Neuinstallation als Ersatz für den Update-Test.

## Szenarien (je Fall eine Zeile, keine Sammel-Erfolgsmeldung)

Ergebnisse: **bestanden / fehlgeschlagen / nicht getestet / blockiert**.
Bei Geräte-/Buildwechsel einen neuen Testlauf beginnen. „Bestanden“ gilt nur
für das konkret beobachtete Szenario auf den oben erfassten Builds.

| Fall/Checklistenreferenz | Rollen, Richtung (A→B/B→A), Vorbedingungen | Aktion und erwartetes Verhalten | Beobachtung ohne Inhalte; Soll-/Ist-Dauer in Sekunden | Ergebnis; Abweichung/Grund |
| --- | --- | --- | --- | --- |
| | | | | |

Für Nachrichten-/Kopplungstests beide Initiatorrollen und beide Richtungen
separat erfassen; für reine lokale Privatsphäretests Peer B als nicht
zutreffend kennzeichnen. Bei Lesezeitprüfungen **1, 15 und 30 Sekunden** getrennt
erfassen, jeweils mit Nachrichtentyp (ausgehend / neu empfangener Transporttext /
bestehende lokal verschlüsselte Nachricht), ohne den Inhalt zu notieren.
Unterbrechungen, Bildschirmaufnahme/Spiegelung, Neustart und Update-Erhalt als
eigene Fälle führen. Nicht verfügbare Aufbauten sind „nicht getestet“, nicht bestanden.

## Zusammenfassung und Grenzen

- Beobachtete Fälle bestanden:
- Fehlgeschlagen / blockiert:
- Nicht getestet / unbekannt:
- Nachweisart: [ ] eigener dokumentierter Gerätetest [ ] Nutzerbericht
- Buildzuordnung vollständig: ja / nein (Grund ohne sensible Daten):
- Offene Einschränkungen / nötige Wiederholung:

Keine pauschale Sicherheitsfreigabe aus Einzeltests ableiten. Browser-Erfolge
belegen keine nativen PIN-/Keychain-/Bildschirmschutz-Eigenschaften.
Interoperabilität ist kein unabhängiger Audit; diese Vorlage bescheinigt keinen.
