# Anhänge und Zustellanzeige – Vorbereitung und offene iPhone-Abnahme

## Umfang dieses Abschlusses: ausschließlich Build-Vorbereitung

Der Nutzer hat den Arbeitsumfang für diesen Abschluss geändert: zuerst die
vorbereitete Arbeit in den Master übernehmen, um danach einen signierten
Build erstellen zu können. Abgeschlossen werden daher ausschließlich die
lokalen automatisierbaren Vorprüfungen und der folgende Abnahmeplan.
Die ursprünglich vorgesehene Geräteabnahme gehört nicht zu diesem
Vorbereitungsabschluss und ist weiterhin nicht erfolgt.

Die offenen Teile werden getrennt weitergeführt:
- **Bildauswahl und Speichern in Dateien auf zwei iPhones bestätigen**:
  Auswahlquellen, Abbruch, Export, Inhaltsvergleich und Dateigrößengrenze.
- **Zoom und Anhangsschutz bei Ablauf, Sperren und Aufnahme auf iPhones
  bestätigen**: Zoom, ursprünglicher Timer, Schutzoptionen, Lifecycle und
  veraltete Exportaktionen.

Erst diese Geräteabnahme kann die Funktionen im installierten signierten Build
bestätigen. Das Zusammenführen der Vorbereitung ist keine solche Bestätigung.

## Noch auszuführende Geräteabnahme

Status: Gerätetest ausstehend. Automatisierte Prüfungen sind kein iPhone-Test.
Auf Nutzerwunsch werden Vorprüfungen und Abnahmeplan zunächst in den Master
übernommen, damit der signierte Build erstellt werden kann. Dieser Abschluss
der Vorbereitung ist keine Gerätefreigabe. Die nachfolgenden Gerätetests
werden danach separat durchgeführt; fehlende Build-/iOS-Angaben bleiben offen.
Auf beiden Geräten denselben neuen Build installieren. Version und Buildnummer,
iOS-Version und Datum zu jedem Ergebnis notieren. Nur Testdaten verwenden.

## Testdaten
- Kurzer Text, Foto aus Mediathek, neu aufgenommenes Foto.
- PDF oder andere Datei unter 1 MiB; Datei über 1 MiB als Negativtest.
- Wiederholen für normal, Passwort (8–20 Zeichen), Einmalansicht und Kombination.

## Übertragung (A → B und B → A)
1. Push auf beiden Geräten registrieren und aktivieren.
2. Anhang verschlüsseln. Die Aktionsleiste darf verschwinden; der Status muss sichtbar bleiben.
3. Empfänger zunächst unerreichbar lassen: keine Anzeige „Übertragen“.
4. Empfänger öffnen. Fortschritt bezeichnet nur die Übergabe an den Transport.
   Auch bei 100 % darf ohne Empfangsbestätigung nicht „Übertragen“ erscheinen.
5. Nach bestätigter Speicherung: „Übertragen“, nicht „Gelesen“.
6. Einen Versuch abbrechen und „Erneut versuchen“ wählen:
   identische Nachricht, keine zweite Nachricht, keine erneute Verschlüsselung.
7. Mit lokalem Phone-to-Phone wiederholen. Dort keine erfundenen Prozentwerte:
   erst nach der vorhandenen Empfangsbestätigung „Übertragen“.
8. Für Text zusätzlich Teilen/QR prüfen: „Geteilt“ ist keine Zustellbestätigung.

## Anzeigen, Export und Zoom
1. Datei öffnen: Dateiname, Erweiterung (nur Bezeichnung, keine Vertrauensprüfung),
   Größe in B/KiB; keine automatische Ausführung.
2. Im …-Menü „Speichern unter …“ wählen. Hinweis bestätigen, in Dateien speichern,
   gespeicherten Inhalt mit dem Original vergleichen. Abbrechen ebenfalls testen.
3. Bild öffnen, Lupe antippen, Pinch-Zoom und Verschieben, sichtbaren Schließen-Knopf
   nutzen. Originale Anzeigezeit darf durch Zoom nicht verlängert werden.
4. Während Zoom: Ablauf der Anzeigezeit, App-Wechsel, Sperren und Bildschirmaufnahme
   einzeln prüfen. Kein Klartextbild darf sichtbar bleiben oder wieder auftauchen.
5. Nach Verbergen Export/Zoom erneut über einen alten Bedienzustand auslösen:
   Zugriff muss abgewiesen werden.

## Schutzoptionen
1. Falsches Passwort: kein Inhalt, Einmalnachricht darf nicht verbraucht werden.
2. Richtiges Passwort: Passwortkennzeichen; bei Kombination auch Einmalhinweis.
3. Nach Einmalansicht schließen: erneutes Öffnen/Import darf nicht funktionieren.
4. Eine ausdrücklich exportierte Kopie bleibt außerhalb Qyveil erhalten.
5. 0-Sekunden-Modus: normale Nachrichten automatisch anzeigen;
   Passwort-/Einmalnachrichten weiterhin nur nach ausdrücklichem Öffnen.

Grenze der aktuellen Kennzeichnung: Einmaloptionen werden erst angezeigt,
wenn der Nachrichtenkern sie beim Öffnen bestätigt. Es wurde keine neue
Vorab-Entschlüsselung und keine zusätzliche Metadatenfreigabe eingeführt.

| Gerät/Build | Test | Ergebnis | Beobachtung |
|---|---|---|---|
| Noch nicht getestet | | | |

## Verbindliches Geräteprotokoll für Zoom und Export

**Abnahme weiterhin offen.** Frühere allgemeine iPhone-Erfolge sind kein
Nachweis für diese Funktionen und werden keinem neuen Build zugeordnet.
Hostprüfungen, Browserprüfungen, Quelltextprüfungen und ein erfolgreicher
signierter Build sind jeweils getrennte Nachweise, kein Gerätetest.

### Installierten Build erfassen

Für A und B die tatsächlich installierten Werte aus App/TestFlight erfassen,
nicht aus der Projektkonfiguration. iOS unter Einstellungen → Allgemein → Info
ablesen. Keine Seriennummern, Geräte-IDs, PINs, Passwörter oder Nachrichten
protokollieren. Nur eigens angelegte Testbilder/-dateien verwenden.

| Merkmal | iPhone A | iPhone B |
|---|---|---|
| App-Version (installiert) | offen | offen |
| Buildnummer (installiert) | offen | offen |
| iOS-Version | offen | offen |
| Installationsweg, z. B. TestFlight | offen | offen |
| Testdatum | offen | offen |

Nur ein signierter Build mit den neuen Funktionen qualifiziert sich, nicht
Expo Go, Browser oder Simulator. Nach einem Buildwechsel betroffene Fälle
erneut prüfen; Ergebnisse nicht ohne Nachweis auf andere Builds übertragen.

### Durchführung und Erfolgskriterien

Jede Zeile in beiden Richtungen ausführen. Die Zellen enthalten bis zum
Nutzerbericht ausdrücklich **offen**. Zulässige Ergebnisse:
**bestanden**, **fehlgeschlagen**, **blockiert**, **offen**, jeweils mit Datum
und Beobachtung. Ein nicht erreichbarer Test ist nicht bestanden.

| ID | Fall und erwartetes Ergebnis | A → B | B → A |
|---|---|---|---|
| D01 | Datei über Dateiauswahl wählen; Vorschau zeigt Name/Endung/Größe, keine automatische Ausführung. Auswahl abbrechen: kein Anhang/keine neue Nachricht. | offen | offen |
| D02 | Foto aus Mediathek wählen, senden und öffnen. Auswahl abbrechen: kein hängender Dialog/kein ungewolltes Senden. | offen | offen |
| D03 | Neues Kamerafoto aufnehmen, senden und öffnen. Kamera abbrechen; bei verweigerter Berechtigung klare Rückmeldung, kein Ersatzbild. | offen | offen |
| D04 | Bild und Datei jeweils über … → „Speichern unter …“ nach ausdrücklichem Warnhinweis in Dateien sichern. Gespeicherten Inhalt mit Original vergleichen; Bild mit der gesendeten, ggf. verkleinerten Fassung vergleichen. | offen | offen |
| D05 | Exporthinweis abbrechen sowie nach Bestätigen das iOS-Teilen-/Dateien-Fenster abbrechen: keine neue Zielkopie, keine Erfolgsbehauptung, nächster Versuch möglich. | offen | offen |
| D06 | Bild vergrößern, mit zwei Fingern zoomen, verschieben, sichtbaren Schließen-Knopf nutzen. Kein Abschneiden des Knopfs/Steckenbleiben. Datei bietet keinen Bildzoom. | offen | offen |
| D07 | 15-Sekunden-Anzeige: nach ca. 10 Sekunden Zoom öffnen. Bild verschwindet beim ursprünglichen Ende, nicht erst 15 Sekunden nach Zoomstart. Auch während durchgehender Pinch-/Pan-Geste prüfen. Kein Wiederauftauchen nach Schließen. | offen | offen |
| D08 | Bild und Datei mit Passwort plus Einmalansicht senden. Falsches Passwort zeigt nichts und verbraucht die Nachricht nicht; richtiges Passwort erlaubt genau eine Ansicht. Schließen, erneutes Öffnen und erneuter Import bleiben gesperrt. | offen | offen |
| D09 | Im Zoom App wechseln/Hintergrund auslösen; App-Umschalter und Rückkehr prüfen. Kein Klartextbild im Umschalter oder automatisch nach Rückkehr. | offen | offen |
| D10 | Im Zoom iPhone sperren und entsperren. Kein Klartextbild nach Entsperren ohne erneute zulässige Öffnung. | offen | offen |
| D11 | Während Zoom Bildschirmaufnahme starten sowie bei bereits laufender Aufnahme öffnen. Kein fortgesetztes Anzeigen; nach Ende der Aufnahme kein automatisches Wiederauftauchen. Nur Testdaten aufnehmen. | offen | offen |
| D12 | Exportwarnung öffnen, Originaltimer ablaufen lassen, dann erst „Fortfahren“: Export wird abgewiesen, kein neues Teilen-Fenster/keine neue Kopie. Wiederholen nach Hintergrund/Sperren. | offen | offen |
| D13 | Nach Ablauf/Verbergen erneut Zoom oder noch erreichbare alte Menüaktion betätigen: kein Bild/Export. Ein verschwundenes Menü nicht als ausgeführte veraltete Aktion werten; falls nicht erreichbar, diesen Teil als blockiert notieren. | offen | offen |
| D14 | Datei exakt 1 MiB und Datei >1 MiB auswählen: Grenze respektiert, größere Datei abgewiesen; verständliche Rückmeldung und anschließend normale Auswahl möglich. | offen | offen |
| D15 | Normale Nachricht, nur Passwort und nur Einmalansicht zusätzlich zu D08 prüfen, jeweils für Bild und Datei. 0-Sekunden-Modus: geschützt nur ausdrücklich öffnen, kein automatischer Verbrauch. | offen | offen |
| D16 | Explizit exportierte Kopie nach Ende der Einmalansicht außerhalb Qyveil weiterhin lesbar; Warnung erklärt diese Grenze. Keine Zusage, fremde Kopien löschen zu können. | offen | offen |

Für D01–D03/D08/D15 Push/P2P und lokales Phone-to-Phone getrennt notieren,
wenn beide Wege geprüft werden. Die Transportmatrix oben bleibt separat:
Zoom-/Exporterfolg allein bestätigt keinen Transportweg.

**Rückmeldeformat:** `Datum | A/B-Version und Build | Dxx | Richtung |
Transportweg, falls relevant | bestanden/fehlgeschlagen/blockiert |
Beobachtung`. Keine vertraulichen Inhalte mitsenden. Bei Fehlern zuerst
betroffene Zeile festhalten, keine komplette Abnahme behaupten.

### Automatisierbare Vorprüfung (keine Geräteabnahme)

Vom Projektstamm:

```sh
node artifacts/cryptlink/scripts/test-native-attachments.mjs
node artifacts/cryptlink/scripts/test-native-export-action.mjs
node artifacts/cryptlink/scripts/test-image-picker-menu.mjs
node artifacts/cryptlink/scripts/test-image-zoom.mjs
node artifacts/cryptlink/scripts/test-reader-view-children.mjs
node artifacts/cryptlink/scripts/test-privacy-guard.mjs
```

Für den ersten Befehl ist ein Host-Swift-Compiler nötig; bei Bedarf
`SWIFTC_BIN=/pfad/zu/swiftc` setzen. Fehlender Compiler ist ein fehlender
Nachweis, kein übersprungener Erfolg.

- **Swift-Hostausführung:** unveränderte Methodenrümpfe für `checkDeadline`,
  `exportFile`, `zoomImage`, aber UI, Uhr, PrivacySession und Widerrufseffekte
  sind Test-Fixtures. Prüft ursprünglichen Timer, exakten Ablaufzeitpunkt,
  fehlendes Fenster/inaktive Szene, fehlenden Besitzer, verborgene Inhalte,
  parallele Anzeige, fehlende Daten/Presenter und doppelten Zoom.
- **Nur Quelltextprüfungen:** Zoom-Bildlöschung, Aufruf beim Verbergen,
  Timer im Common-Runloop, Lifecycle-Benachrichtigungen, begrenztes Dateilesen,
  Dateischutz/Backup-Ausschluss und Aufräumaufrufe. Keine Ausführung von
  UIKit, DocumentPicker, Files, Dateischutz oder tatsächlicher Löschung.
- **React mit iOS-Fixtures:** Exporthinweis DE/EN, Abbrechen/Schließen,
  explizite Zustimmung und sichtbare Ablehnung bei inzwischen ungültiger
  Exportaktion; Kamera-/Mediathek-Aufruf nach Modal-Dismissal.
- **Browser/Adapter:** Zoomgesten und veraltete Exportaktionen des Browser-
  Readers sowie Privacy-Adapter. Nicht auf iOS-Verhalten übertragbar.

Ergebnisse der lokalen Vorprüfung werden erst nach tatsächlichem Lauf
festgehalten. Unabhängig davon bleiben alle D-Zeilen oben offen, bis die
beiden realen iPhones geprüft und die installierten Builds erfasst wurden.

### Lokale Ergebnisse vom 24.10.2026

| Prüfung | Ergebnis | Nachweisgrenze |
|---|---|---|
| `test-native-attachments.mjs` | bestanden, Swift 5.8 Host-Interpreter | Extrahierte Guard-Methoden mit Fixtures und getrennte Quelltextprüfungen; kein Apple SDK/UIKit |
| `test-native-export-action.mjs` | bestanden | React-Komponente mit simuliertem iOS-Alert; kein echtes Teilen-/Dateien-Fenster |
| `test-image-picker-menu.mjs` | bestanden | Simulierte iOS-Modal-Abfolge; kein Kamera-/Mediathekzugriff |
| `test-image-zoom.mjs` | bestanden | Browser-Komponente mit synthetischen Gesten und native Quelltextprüfungen |
| `test-reader-view-children.mjs` | bestanden | Browser-Reader mit Fixtures, keine iPhone-Darstellung |
| `test-privacy-guard.mjs` | bestanden | Adapter-/Uhrprüfungen und Quelltext, keine echte Sperre/Aufnahme |

Der Swift-Hostlauf verwendete den realen Compiler über `SWIFTC_BIN`.
Ein erster Foundation-basierter Ansatz war mangels vollständiger
Host-Abhängigkeiten nicht ausführbar; der endgültige Test benötigt deshalb
keine Foundation und prüft Dateilesen/Dateischutz nur als Quelltext.
Es wurde kein signierter Build erstellt oder auf iPhones getestet.
