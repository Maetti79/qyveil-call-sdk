# TODO: Modalboxen vereinheitlichen und überarbeiten

Status: Plan, noch nicht umgesetzt.

## Ziel und Abgrenzung

Ruhige, kompakte Dialoge passend zum Qyveil-Stil: weniger Text und Rahmen,
größere Aktionen, klare Hierarchie und konsistente Abstände.
Bild-Zoom und Audio-Wiedergabe haben einen separaten Plan:
`docs/MEDIA-VIEWERS-UI-TODO.md`. Der Live-Call-Screen bleibt ebenfalls separat.

## 1. Bestand und gemeinsame Gestaltung

- [ ] Optionen, Passwortabfragen, Nachrichtenaktionen, Informationen,
  Löschbestätigungen, Anhänge und Übertragungsdialoge erfassen.
- [ ] Eine wiederverwendbare Gestaltung für normale Dialoge und größere
  Transfer-Overlays festlegen; keine identischen Kopien pro Bildschirm.
- [ ] Dezenter abgedunkelter Hintergrund, eine abgerundete Hauptfläche,
  keine mehrfach verschachtelten Karten oder unnötig großen Leerflächen.
- [ ] Kurzer Titel und eindeutiges Schließen-Symbol; Erklärungen nur dort,
  wo sie für Bedienung, Fehler oder Sicherheitsfolgen nötig sind.
- [ ] Einheitliche Abstände, normale lesbare Schrift und mindestens
  44 × 44 pt erreichbare Aktionen.
- [ ] Grün für Senden/Encrypt, Blau für Empfang/Decrypt; destruktive
  Aktionen klar absetzen und ausdrücklich als solche beschriften.
- [ ] Native Systemdialoge für Berechtigungen und systemgebundene Vorgänge
  erhalten. Nicht jede Plattformfunktion durch einen eigenen Dialog ersetzen.

## 2. Aktionen und Interaktion

- [ ] Eine erkennbare Hauptaktion; Abbrechen/Zurück als sekundäre Aktion.
  Keine unnötigen zusätzlichen „Öffnen“-Bestätigungen wieder einführen.
- [ ] Schließen, Abbrechen, System-Zurück und gegebenenfalls Tippen auf den
  Hintergrund konsistent behandeln. Hintergrundtippen darf niemals bestätigen.
- [ ] Destruktive Vorgänge erst nach ausdrücklicher Zustimmung ausführen.
  Warntexte zu Datenverlust nicht aus gestalterischen Gründen entfernen.
- [ ] Nachrichtenaktionen, Infos und Löschen klar ordnen; bestehende
  Sichtbarkeits- und Berechtigungsregeln für geschlossene Nachrichten erhalten.
- [ ] Lade-/Fehlerzustände und Schutz vor Doppeltippen erhalten. Kein
  stiller Verlust von Entwürfen, Optionen oder laufenden Übertragungen.
- [ ] Keine übereinanderliegenden konkurrierenden Dialoge; Übergänge
  zwischen Auswahl, Bestätigung und Transfer bewusst verwalten.

## 3. Größe, Tastatur und Barrierefreiheit

- [ ] Dialoghöhe am Inhalt orientieren, bei langem Inhalt kontrolliert
  scrollen; wichtige Aktionen nicht außerhalb des sichtbaren Bereichs.
- [ ] Kleine iPhones, Safe Areas, Tastatur und große Systemschrift prüfen.
- [ ] Lange deutsche Beschriftungen und Englisch unterstützen.
- [ ] VoiceOver-Fokus, eindeutige Buttonnamen und Web-Tastaturbedienung
  berücksichtigen. Hintergrund während des Dialogs nicht bedienbar machen.
- [ ] Fokus nach dem Schließen sinnvoll zum Auslöser zurückführen.
- [ ] Bewegung reduzieren, wenn die entsprechende Systemeinstellung aktiv ist.

## 4. Sicherheits- und Lifecycle-Regeln

- [ ] Bestehende Ausnahme gegen unbeabsichtigte automatische PIN-
  Unterbrechungen in aktiven Modals erhalten. Manuelle Sperre,
  Hintergrundwechsel und Capture-Schutz bleiben davon unabhängig.
- [ ] Passwortabbruch lässt die Nachricht geschlossen; kein versehentliches
  Entschlüsseln oder Verbrauchen einer Einmal-Nachricht.
- [ ] Sensible Eingaben und Vorschauen bei Widerruf oder Schließen gemäß
  der bestehenden Schutzlogik verbergen und freigeben.
- [ ] Bei QR-, Audio- und lokalen Transfers Ressourcen, Kamera/Mikrofon,
  Timer und Wake-Locks sauber beenden. Verspätete Ergebnisse nach Abbruch
  dürfen keinen geschlossenen Dialog wieder aktivieren.
- [ ] Keine Änderung an PIN-Längen, Passwortregeln, Verschlüsselung,
  Kopplung, Einmal-Regeln oder Exportberechtigungen.

## 5. Prüfung und Abnahme

- [ ] Normales Öffnen/Schließen, Abbrechen, Bestätigen, Fehler und
  Doppeltippen für jede geänderte Dialogart prüfen.
- [ ] Tastatur, Fokus, kleine Displays, DE/EN und große Schrift prüfen.
- [ ] Schutz- und Abbruchtests für Passwort, Löschen und laufende Transfers
  erhalten beziehungsweise gezielt ergänzen.
- [ ] Browser-Vorschau und signierten iPhone-Build prüfen. Native
  Berechtigungsdialoge nicht mit gemockten UI-Tests als gerätegeprüft ausweisen.

## Relevante Ausgangspunkte

- `docs/QYVEIL-STYLE-GUIDE.md`
- `components/MessageOptionsModal.tsx`
- `components/TappableMessageCard.tsx`
- `components/MessageTransferActions.tsx`
- `components/NearbyTransfer.tsx`
- `components/VoiceRecordingModal.tsx`
- `components/FileExportAction.tsx`
- `components/RatchetScreen.tsx`
- `components/pairing/kit.tsx`

## Fertig, wenn

Die Dialoge wirken zusammengehörig, sind klar und ohne unnötige Klicks
bedienbar. Kürzere Texte und kompaktere Gestaltung verändern weder
Sicherheitsentscheidungen noch Abbruch-, Schutz- und Freigabeverhalten.

