# Automatische Schlüsselerneuerung – historischer Bausteinstand

**Aktueller Stand:** [Integrierte Koordination](AUTOMATIC-RENEWAL-COORDINATION.md).
Die folgende Beschreibung dokumentiert die vorherige, noch nicht automatisch
angesteuerte Reservierungsstufe. Ihre offenen Integrationspunkte werden im
aktuellen Dokument einschließlich Testgrenzen eingeordnet.

## Abgrenzung

Stand: 30. Oktober 2026, App-Quellversion 1.0.3.

Die **Steuerpaketverarbeitung und eine dauerhafte lokale Reservierung**
sind implementiert und gezielt getestet.
Eine automatische Auslösung oder Annahme von Erneuerungen ist **noch nicht
aktiviert**. Der normale Nachrichtenversand, die explizite Anzeige geschützter
Nachrichten und die bisherige manuelle Erneuerung bleiben unverändert.

Dies ist kein neuer Post-Quantum-Sicherheitsgrad und keine unabhängige
Kryptografiequalifikation. Es wurde kein eigenes Ratchet-Verfahren eingeführt.

## Implementierte Grenze

- `ControlStatus` gibt ausschließlich die Version der unterstützten
  Steuerpaketverarbeitung zurück. Der native SQL-Checkpoint und der
  Browser-Snapshot werden dabei nicht geschrieben.
- `ProcessControl` akzeptiert einen Kontakt und einen bereits importierten
  Empfangsbeleg. Die MLS-Authentifizierung, Absenderprüfung und
  Commit-/Bestätigungsbindung bleiben im bestehenden Rust-Kern.
- Ein authentifizierter MLS-Erneuerungs-Commit kann verarbeitet und seine
  Bestätigungs-ID zurückgegeben werden. Die Bestätigung wird weiterhin über
  den bestehenden persistenten Outbox-/Resend-Mechanismus bereitgestellt.
- Eine authentifizierte Erneuerungsbestätigung kann den bisherigen
  Erneuerungszustand abschließen.
- Anwendungsnachrichten werden auf diesem Weg abgewiesen, bevor
  Passwortfreigabe, Medienfreigabe oder Einmalverbrauch stattfinden.
  Bei Ablehnung gibt es keinen erfolgreichen Speicherabschluss.
- Archive werden nicht als Ausweichpfad geöffnet. Für bereits verbrauchte
  Empfangsbelege wird nur `processed: false` zurückgegeben, kein Klartext.
- Ein Commit über diesen Weg wird verweigert, solange weitere importierte
  Pakete ungelesen sind oder eine geschützte Medienanzeige aussteht.
- Der JavaScript-Aufrufer verlangt die genaue Capability und ein streng
  metadata-only definiertes Ergebnis. Er fällt niemals auf `Read` zurück.

Diese Grenze verhindert nicht allein alle Rennen zwischen Senden, Import,
Anrufen und Erneuern. Sie darf nicht ohne die unten beschriebene Koordination
als automatische Transportfunktion verwendet werden.

## Dauerhafte lokale Reservierung

Die Reservierung ist ein interner Entwicklungsbaustein. Sie wird noch von
keinem Timer, Screen oder Transportempfänger automatisch gestartet.

- `RenewalStatus` liefert Capability, aktuelle Epoche, feste Rolle,
  Reservierungsphase und den letzten Abschluss. Native Checkpoints und
  Browser-Snapshots bleiben bei dieser Abfrage unverändert.
- `ReserveRenewal` speichert Vorgangs-ID und Ausgangsepoche innerhalb des
  bestehenden PIN-geschützten Zustands. Der ursprüngliche Offer-Teilnehmer
  ist Initiator, der Answer-Teilnehmer Empfänger. Eine Wiederholung desselben
  Vorgangs setzt keine Phase zurück; ein anderer Vorgang wird abgewiesen.
- Bereits importierte Pakete, ausstehende Medienfreigaben, bisherige
  Erneuerungs-Recovery und ausgehende Nachrichten ohne gespeicherte
  `stored`-Bestätigung verhindern die Vorbereitung. Bei Share wird fehlende
  Zustellevidenz nicht als Erfolg angenommen. `stored` beweist weder Lesen
  noch Bereitschaft der Anwendung auf dem anderen Gerät.
- Neue Nachrichtenerzeugung, neuer Anrufschlüsselexport und eine konkurrierende
  manuelle Erneuerung werden während der Reservierung im Kern abgewiesen.
  Erneutes Übertragen bereits gespeicherter, identischer Bytes bleibt möglich.
  Der Signalisierungsexporter bleibt während der Vorbereitung verfügbar.
- `UpdateKeys` mit passender Reservierung prüft Rolle, Vorgang und aktuelle
  Eingangswarteschlange erneut innerhalb derselben Speichertransaktion.
  Die JS-Statusabfrage ist ausdrücklich nicht die Sicherheitsgrenze.
- Ein reservierter Empfänger verarbeitet den Commit nur über den
  Steuerpaketpfad mit passender lokaler Vorgangs-ID. Der Initiator benötigt
  diesen Pfad ebenfalls für die Bestätigung. Das normale `Read` umgeht die
  Reservierung nicht. MLS-Authentifizierung und bestehende Commit-/Ack-Bindung
  bleiben unverändert.
- Vor dem Commit erlaubt `CancelRenewal` die Freigabe ohne Epochensprung.
  Abgebrochene IDs werden nicht wiederverwendet. Nach dem Commit gibt es
  weder Abbruch noch zeitgesteuerte Freigabe oder alten Snapshot als Ersatz.
- `CompleteRenewal` gibt den Initiator erst nach authentifizierter
  MLS-Bestätigung frei. Der Empfänger benötigt eine gespeicherte
  Zustellbestätigung für genau sein Ack. Dessen ID bleibt unabhängig vom
  bisherigen `recovery_ack` in der Reservierung wiederauffindbar.
- Der letzte Abbruch/Abschluss ist wiederholbar, auch wenn eine Antwort
  nach erfolgreicher Speicherung verloren ging. Eine verspätete Wiederholung
  darf einen späteren Vorgang nicht freigeben. Ältere IDs werden abgewiesen,
  sobald der einzelne letzte Abschluss ersetzt wurde.
- Reservierung, Phasen und exakte Commit-/Ack-Pakete überleben Neustarts.
  Löschaktionen dürfen benötigte Outbox-Steuerpakete nicht entfernen.
  Bei einem SQL-Schreibfehler werden weder Erfolg noch neue Phase freigegeben.
- Ohne Reservierung bleibt der bisherige explizite Ablauf unverändert.
  Neue Felder sind beim Lesen alter Zustände optional; es gibt keine
  Datenmigration, Rücksetzung oder Änderung des MLS-Drahtformats.

**Noch nicht abgedeckt:** bereits vor der Reservierung exportierte/laufende
Anrufe, aktive Medienübertragungen und Pakete außerhalb des Kerns. Die lokale
Vorgangs-ID ist kein neuer kryptografischer Nachweis einer beidseitigen
Vorbereitung. Dafür fehlt noch ein authentifizierter Transportablauf mit
beidseitiger Bereitschaft, gemeinsam gebundenem Vorgang, Drain-Barriere und
definierter Wiederaufnahme. Die Automatik darf deshalb weiterhin nicht
aktiviert werden.

## Erforderlich vor Aktivierung

1. **Beidseitige Fähigkeiten und Bereitschaft:** Nur nach authentifizierter
   gegenseitiger Aushandlung aktivieren. Eine ältere App darf keinen
   automatisch begonnenen Austausch erhalten, den sie nicht fortsetzen kann.
2. **Atomare Reservierung mit Anruf-/Transfer-Lebenszyklus verbinden:**
   Der lokale Kernschutz ist vorhanden; bereits laufende oder vorbereitete
   Anrufe und Medienübertragungen müssen ihn noch vollständig benutzen.
   Ein vorheriges `List` allein verhindert keine Rennen.
3. **Ein Initiator:** Deterministische Rollenwahl und ein eindeutig gebundener
   Vorgang, bevor einer der Teilnehmer seinen MLS-Zustand fortschreibt.
   Gleichzeitige Starts dürfen weder einen Fork noch automatisches Neukoppeln
   verursachen.
4. **Dauerhafter Fortschritt:** Vor-Commit-Abbruch von Nach-Commit-
   Wiederaufnahme unterscheiden. Nach einem Commit exakt dieselben Pakete
   und Bestätigungen erneut übertragen; keinen alten Snapshot herstellen.
5. **Nachrichten erhalten:** Auch noch nicht importierte Eingangspakete,
   Übertragungswarteschlangen und verspätete alte Pakete berücksichtigen.
   Bestehende Replay-Grenzen, Speicherlimits und die 100er-Historie nicht
   pauschal vergrößern oder leeren.
6. **Anrufe und Sperren:** Während Verbindungsaufbau, Anruf und relevanten
   Medienübertragungen verschieben. Bei gesperrter App weiterhin nur
   Geheimtext puffern; kein Entschlüsseln im Hintergrund.
7. **Auslöser und Begrenzung:** Zeit-/Mengenschwellen erst zusammen mit
   persistierten Zählern, Uhrzeit-Rücksprungschutz und einer Obergrenze für
   Wiederholungsversuche festlegen. Kein Update pro Nachricht.
8. **Abnahme:** Echte Zwei-Teilnehmer-Tests mit verlorenen Commits/
   Bestätigungen, gleichzeitigen Starts, Neustart, Sperren, App-Abbruch,
   unterbrochenen Speicheroperationen und gemischten App-Versionen.
   Panik-Löschung während eines bereits importierten, aber noch nicht
   verarbeiteten Steuerpakets muss gesondert abgestimmt werden: Der bisherige
   Löschpfad verwirft ausstehende Eingangspakete. Die neue Outbox-Sperre allein
   beweist deshalb keine Fortsetzbarkeit dieses Falls.

QR-, Share-, Audio- und lokale Übertragungen werden nicht automatisch in einen
Online-Ablauf umgestellt. Frische Anrufschlüssel und Rekeying während langer
Anrufe bleiben ein anschließender, gesondert zu prüfender Schritt.

## Prüfungen dieses Entwicklungsschritts

Reproduzierbare Befehle aus dem Workspace-Root:

```sh
pnpm --filter @workspace/cryptlink test:security-phase-one:rust
pnpm --filter @workspace/cryptlink test:renewal-control
pnpm --filter @workspace/cryptlink test:native-package
pnpm --filter @workspace/cryptlink typecheck
```

Die fünf nativen Steuerpaket-Integrationstests prüfen:

- unveränderten Checkpoint bei Capability-Abfragen, auch vor Initialisierung;
- Steuer-Commit und Bestätigung ohne Klartextresultat, mit Wiederaufnahme
  nach Schließen und Wiederöffnen der Datenbank;
- Ablehnung normaler, Einmal-, Passwort- und kombinierter Textnachrichten
  ohne Verbrauch; legitimes explizites Lesen funktioniert anschließend;
- kein Überspringen einer ungelesenen Nachricht durch den Steuer-Commit;
- keine erfolgreiche Freigabe und keinen Epochensprung bei einem injizierten
  SQLite-Schreibfehler.

WASM- und JavaScript-Prüfungen decken denselben Steuerablauf, Capability- und
Antwortvalidierung sowie fehlende Klartext-/Read-Ausweichpfade ab.
Die Worker-Prüfung bestätigt zusätzlich, dass Capability-Abfragen selbst bei
fehlgeschlagenem Speicher keine Snapshot-Schreiboperation versuchen.

Sieben weitere native Reservierungs-Integrationstests prüfen Neustart,
read-only Status, feste Rollen, falsche/alte IDs, lokale Ausschlüsse,
Vor-Commit-Abbruch, Nach-Commit-Wiederaufnahme, exakte Wiederholungen,
Ack-Zustellevidenz, verspätete Importe und SQL-Fehler in allen Phasen.
Ein echter paralleler Prepare-/Send-Aufruf darf nicht beidseitig erfolgreich
sein. WASM und die produktiven JS-Helfer durchlaufen zusätzlich gemeinsam
einen reservierten Commit-/Ack-Ablauf mit strenger Antwortvalidierung.

Ausgeführte Ergebnisse für diesen Quellstand:

- **72 Rust-Tests bestanden:** 55 Unit-Tests, fünf Zustands-, fünf
  Steuerpaket- und sieben Reservierungs-Integrationstests.
- Neue WASM-/JavaScript-Steuerpaketprüfung und bestehende
  Worker-Speicher-/Schutzprüfung bestanden.
- Bestehende 100-Nachrichten-/Anhangsaufbewahrungsprüfungen bestanden.
- TypeScript-Prüfung bestanden.
- iPhone-/Simulator-Crosscompilierung, Mach-O-Prüfung und Paketierung
  erfolgreich; Python- und Ruby-Paketregressionen bestanden.
- Web-WASM-Kern erfolgreich neu gebaut.

Native Bibliotheken müssen nach dieser Rust-Änderung für iPhone und
Simulator neu gebaut und mit neuen Quellen-/Archiv-Hashes verpackt werden.
Python- und CocoaPods/Ruby-Prüfungen verlangen zusätzlich die tatsächlichen
neuen Capability-Marker in beiden Archiven.

Linux-Crosscompilierung und CocoaPods-Evaluator-Fixtures ersetzen weder
`pod install` auf dem Apple-Buildrechner noch Signierung oder Gerätetests.
Der bereits zuvor gestartete iPhone-Build enthält diesen Entwicklungsschritt
nicht; er darf weiterhin als Abnahme des vorigen Quellstands genutzt werden.
