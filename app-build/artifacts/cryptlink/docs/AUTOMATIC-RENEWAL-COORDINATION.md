# Automatische MLS-Erneuerung: integrierte Koordination

Stand: 30. Oktober 2026. App-Quellversion 1.0.3.

## Umfang und Aktivierung

Die Erneuerung ist in den bestehenden Vordergrund-Transport Push → P2P
integriert. Beide Geräte müssen den neuen Kern und den neuen Koordinator
unterstützen. Die Fähigkeit wird im authentifizierten Transport-Handshake
ausgehandelt. Ein einseitiges Update sendet keine neuen Datenkanal-Frames
an die ältere App. Der Backend-Dienst benötigt dafür keine neue Route.

Bei einer bestehenden Verbindung wird eine Erneuerung angestrebt, nachdem
eine Seite in der aktuellen Epoche 64 Anwendungsnachrichten gesendet hat.
Das ist eine konservative Betriebsgrenze, keine mathematische Sicherheitsstufe.
Es gibt keinen neuen Zeit-/Hintergrundtimer und keinen Push allein, um eine
reguläre Erneuerung zu beginnen. Eine gespeicherte, unterbrochene Erneuerung
darf im entsperrten Vordergrund dagegen eine Wiederverbindung auslösen.

Andere Übertragungswege, die manuelle Erneuerung und das bestehende
MLS-Ciphersuite-/Nachrichtenformat bleiben unverändert. Diese Änderung ist
kein neuer PQ-Authentifizierungsnachweis und keine unabhängige Zertifizierung.

## Bereitschaft statt bloßer Zustellung

Der Kern führt pro Epoche Zähler für neue gesendete und erstmals erfolgreich
geöffnete Anwendungsnachrichten. Erneute Übertragung, Archivlesen, Inspektion,
Steuerpakete und abgewiesene Passwortversuche erhöhen diese Zähler nicht.

Vor dem Commit müssen beide eingefrorenen Zustände dieselbe Epoche melden
und A.gesendet = B.verarbeitet sowie B.gesendet = A.verarbeitet erfüllen.
Zusätzlich prüft der Kern leere Pending-/Medienlisten und bestätigte ausgehende
Zustellungen. Der Datenkanal darf keine laufende Paket-/Bildübertragung haben.
Damit genügt weder ein leeres lokales Postfach noch eine Transportquittung:
auch noch nicht importierter oder ungelesener Inhalt verhindert den Abgleich.

Alte gespeicherte Kontakte ohne diese Zähler werden **nicht** aus Historie,
Zustellquittungen oder gelöschten Nachrichten als bereit rekonstruiert.
Sie bleiben für automatische Starts unberechtigt, bis eine explizite manuelle
Erneuerung eine neue, vollständig gezählte Epoche eingerichtet hat.
Gelöschter ungelesener Inhalt kann den Abgleich ebenfalls konservativ blockieren;
die Automatik darf das nicht durch Rücksetzen oder Nachlesen umgehen.

## Ablauf und dauerhafte Phasen

1. Nur die ursprüngliche Offer-Seite initiiert. Beide Seiten tauschen gebundene
   Zustandsmeldungen über einen eigens zweckgebundenen AEAD-Steuerkanal aus.
2. Der Initiator reserviert lokal. Der Empfänger prüft die eingefrorenen Zähler
   und reserviert denselben Vorgang. Neue Sends und neue Call-Exporte werden
   im nativen Kern atomar abgewiesen.
3. Erst mit beidseitig passender Vorbereitung führt der Initiator das normale
   MLS-Self-Update aus. Das gespeicherte Commit wird unverändert übertragen.
4. Nach dauerhafter Ciphertext-Zustellung verweist ein authentifizierter
   Steuerframe auf genau den Import-Receipt. Nur `ProcessControl` verarbeitet
   den Commit; niemals der allgemeine Nachrichtenleser.
5. Der Empfänger speichert seinen neuen Zustand und das genaue Ack. Es wird
   ebenfalls unverändert zugestellt und über den gebundenen Receipt verarbeitet.
6. Nach authentifiziertem MLS-Ack bestätigt der Initiator die Phase.
   Der Empfänger benötigt zusätzlich seine gespeicherte Ack-Zustellquittung,
   schließt ab und meldet den Abschluss. Erst dann schließt der Initiator ab.

Vor dem Commit kann nur der Initiator nach 15 Sekunden seine Vorbereitung
abbrechen. Die Gegenseite folgt ausschließlich einem authentifizierten,
passenden Abbruchzustand. Nach dem Commit gibt es **keinen Timeout-Abbruch**,
kein Zurücksetzen, kein automatisches Neukoppeln und keine zusätzlichen
alten Epochenschlüssel. Reconnect/Neustart setzt mit den vorhandenen
Commit-/Ack-Bytes und gespeicherten Phasen fort. Ein Link hat ein begrenztes
Wiederholungsbudget; dessen Ende löscht keine Reservierung.

## Anrufe, Sperren und Löschen

Eine synchrone lokale Aktivitätssperre beginnt vor dem ersten asynchronen
Anrufschritt und endet erst nach dem nativen Stop-Versuch. Laufende Anrufe
und ausstehende System-Anrufannahmen verhindern automatische Vorbereitung.
Die Erneuerung verhindert ihrerseits den Beginn eines neuen Anrufs.
Der native Exportschutz bleibt eine zweite, dauerhafte Grenze.

Erneuerungsverarbeitung benötigt eine entsperrte App im Vordergrund.
Gesperrter Hintergrundempfang speichert weiter ausschließlich Ciphertext.
Ein Wechsel in den Hintergrund setzt keinen Zustand zurück.
PanicClear entfernt weiterhin Anwendungshistorie; bei einer vorhandenen
Reservierung bleiben nur authentifizierte, zur Wiederaufnahme benötigte
Commit-/Ack-Pending-Steuerpakete erhalten. Ihre Klassifizierung erfolgt in
einem verworfenen MLS-Provider, ohne Anwendungsinhalt zu öffnen.

Automatische Steuerarchive/-outbox-Einträge werden nicht als Benutzernachrichten
aufgelistet. Erfolgreiches explizites Kontakt-/Gerätelöschen entfernt auch die
dazugehörigen flüchtigen Aktivitätssperren; PanicClear tut das nicht.

## Nachweise und Grenzen

- 76 Rust-Tests mit nativem Feature: einschließlich SQL-Fehleratomarität,
  konkurrierender Sends, dauerhaftem Reservierungszustand, Zählersemantik,
  Altzuständen und PanicClear während Commit-/Ack-Verarbeitung.
- Produktiver JS-Koordinator mit echtem MLS/WASM: beidseitiger Zählerabgleich,
  Schwelle, laufende Anrufe, gesperrtes Gegenüber, sicherer Vor-Commit-Abbruch,
  Neustart nach Commit-Import, Ack-Import und Empfängerfreigabe sowie
  anschließendem bidirektionalem Anwendungsverkehr.
- Transport-Faulttests: gegenseitige und einseitige Capability-Aushandlung,
  zweckgebundene Steuerframes, fehlerhafte Frames und bestehende
  Reconnect-/Zustellquittungsregressionen.
- Messagingarchive für ARM64-iPhone und ARM64-Simulator sowie WASM wurden
  aus dem aktuellen Rust-Quellstand neu erzeugt; Paketmarker/Fingerprints
  werden separat geprüft.

Das ersetzt **keinen** signierten Apple-Build oder einen Test auf zwei iPhones.
Vor Release sind insbesondere automatische Erneuerung während echter
Netzwechsel, Sperren/Entsperren, laufender CallKit-Anrufe und ein gemischter
Alt-/Neubuild zu prüfen. Bereits bestätigte frühere Anruftests sind kein
Gerätenachweis für diese neue Koordination.

## Manuelle Erneuerung über Push → P2P

In „Kontakt verwalten“ können sowohl das manuell erzeugte Erneuerungspaket
als auch die Antwortbestätigung über die bestehende Push-Sendeaktion
versendet werden. Der bestehende Transport verwendet STUN für direkte
Verbindungen und gegebenenfalls TURN als Relay. Die Aktion verwendet
die gespeicherte Outbox-ID und unveränderte `Resend`-Bytes, auch nach
erneutem Öffnen der Ansicht oder Neustart.

Anders als beim bilateral reservierten automatischen Ablauf öffnet der
Empfänger diese manuelle Erneuerung ausdrücklich und sendet die erzeugte
Bestätigung zurück. Eine Transport-Empfangsbestätigung allein schließt die
Schlüsselerneuerung nicht ab. Push muss für beide Seiten eingerichtet sein;
Teilen und die bisherigen Übertragungswege bleiben verfügbar.
