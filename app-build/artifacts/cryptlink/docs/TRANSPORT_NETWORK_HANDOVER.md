# Netzwechsel: Regressionen und separate Geräteabnahme

## Automatisierte Nachweise

Ausführen: `pnpm --filter @workspace/cryptlink test:transport-client`.
Die eingebundene Datei `scripts/test-transport-reconnect.mjs` bündelt den
Produktionscode von `peer-session.ts`, `rtc.web.ts`, `service.ts` und
`inbox-web.ts`. Kontrollierte RTC-/Signalisierungsfehler und eine virtuelle Uhr
ersetzen das reale Netzwerk; die Inbox verwendet IndexedDB mit fake-indexeddb.
Service-Tests ersetzen zusätzlich API, Nachrichtenengine und Peer durch
kontrollierbare Testgrenzen.

`scripts/test-transport-reconnect-service.mjs` führt darüber hinaus den echten
`TransportStore` mit seinem SQL in einem wegwerfbaren lokalen PostgreSQL aus.
Zwei unabhängig pollende Service-Instanzen teilen diesen Store. Die Prüfung
verwendet `initdb`/`pg_ctl` aus der Entwicklungsumgebung, erstellt ausschließlich
eine temporäre Datenbank mit Unix-Socket und liest weder `DATABASE_URL` noch
Projekt-/Produktionsdaten. Benötigt werden diese PostgreSQL-Werkzeuge im PATH.
HTTP-Signierung und RTC sind in diesem Teil weiterhin Testgrenzen, keine
echten Netzwerk-/Funkverbindungen.

Abgedeckt:

- ICE-Abbruch (`disconnected`, `failed`, `closed`) vor Kanalbereitschaft;
  Bereitschaft schlägt fehl und ein frischer authentifizierter Versuch gelingt.
- Abbruch bei noch ausstehendem Inbox-Commit; verspäteter Commit bestätigt
  keine bereits verworfene Übertragung.
- Commit vor verloren gegangener Bestätigung: unveränderte Paketbytes werden
  erneut gesendet, der dauerhafte Inbox-Pfad enthält nur einen Eintrag.
- Offener Kanal allein, `send()` allein, laufender Commit und alte Bestätigungen
  führen nicht zu einer voreiligen Erfolgsmeldung.
- Fehlende Bestätigung beendet die alte Sitzung nach 15 Sekunden;
  ein synchroner Sendefehler räumt ebenfalls ausstehende Bestätigungen auf.
- Nach gescheitertem ICE-Aufbau startet der Service automatisch einen neuen
  Versuch; nach Übertragungsabbruch funktioniert auch „Erneut versuchen“.
  Alte serverseitig noch sichtbare Sitzungen blockieren diesen Versuch nicht.
- Der echte Server fasst neue Anforderungen zunächst mit einer vorhandenen
  Sitzung zusammen. Deshalb wird die verworfene Sitzung über die bestehende
  Cancel-API beendet, bevor beide Seiten eine neue verwenden. Offline
  fehlgeschlagener Abbruch, ein verspätetes altes Create-Ergebnis sowie der
  Ablauf als Rückfall sind mit zwei unabhängig pollenden Peers geprüft.
- Pro Kontakt läuft höchstens eine Sitzung. Warten auf Bestätigung erzeugt
  keine parallelen Sender; `stored` wird nur einmal gesetzt und nicht erneut
  gesendet. Beim Beenden bleiben keine Test-Timer übrig.

Native Prüfung: Der Test kontrolliert ausschließlich den Swift-Quelltext auf
Abbruch bei ICE-Trennung und Commit-vor-Bestätigung. Das ist **keine**
Swift-Kompilierung, kein WebRTC-Delegate-Lauf und kein iPhone-Nachweis.
Die native Hintergrundkomponente bleibt empfangend; nach ihrem Abbruch ist ein
neues zulässiges Empfangsfenster nötig. Unbegrenztes Hintergrund-Retry wird
nicht zugesagt.

## Verhalten bei Trennung

Ein getrenntes ICE-Paar wird bewusst verworfen, statt eine möglicherweise
dauerhaft unbrauchbare Verbindung bis zum Sitzungsablauf zu behalten.
Der Vordergrund-Service verwendet die bestehenden Poll-/Backoff-Fristen und
frische Sitzungen. Solange ein Offline-Abbruch nicht bestätigt ist, bleibt die
alte Sitzung lokal gesperrt; Wiederholung des Abbruchs erfolgt beim nächsten
Poll. Ihr serverseitiger Ablauf nach zwei Minuten ist der Rückfall, falls
Cancel dauerhaft nicht bestätigt werden kann. Auch vorübergehende ICE-Trennungen können deshalb einen
neuen Aufbau auslösen. Ein Session- oder Push-Erfolg ersetzt keine
authentifizierte Speicherbestätigung.

Unverändert: Nachrichtenformat, Ratchet-/PIN-Grenzen, Nachrichtenbestände,
Inbox-Deduplizierungsformat und Serverwartung. Externe UDP-/TLS-TURN-Rundläufe
belegen weiterhin nur den Relay-Pfad, nicht einen Netzwechsel.

## Echte iPhone-Prüfung — NICHT AUSGEFÜHRT

Nach Übernahme der Änderungen einen neuen signierten Build über den
bestehenden Replit-/TestFlight-Weg prüfen. Kein Expo-Go-/Browser-Ergebnis als
nativen Nachweis verwenden und keine Veröffentlichung aus dieser Liste ableiten.
Ergänzend gilt `PUSH_BACKGROUND_ACCEPTANCE.md`.

Für jede Zeile installierte Version/Build beider anonymer Peers, Quellstand,
iOS-Version, Datum, Vordergrund/Hintergrund und tatsächlich beobachteten
direkten bzw. Relay-Pfad notieren. Keine Nachrichteninhalte, Paketbytes,
Schlüssel, PINs, Gerätekennungen, Zugangsdaten oder rohen Signale protokollieren.

| Szenario | Erwartung | Ergebnis |
| --- | --- | --- |
| WLAN → Mobilfunk während ICE-Aufbau | Kein falscher Erfolg; neuer Versuch nach Netzrückkehr funktioniert. | NICHT AUSGEFÜHRT |
| Mobilfunk → WLAN während ICE-Aufbau | Wie oben, auch bei verzögertem Signalisierungsabbruch. | NICHT AUSGEFÜHRT |
| Beide Richtungen während Übertragung, vor Commit | Warteschlange bleibt retryfähig; nach Wiederverbindung genau eine Nachricht. | NICHT AUSGEFÜHRT |
| Beide Richtungen nach Commit, vor Bestätigung | Sender bleibt zunächst unbestätigt; erneute identische Übertragung erzeugt keine zweite Nachricht. | NICHT AUSGEFÜHRT |
| Längerer Offline-Zustand und „Erneut versuchen“ nach Netzrückkehr | Keine stumme Blockade oder parallelen Sender; Erfolg erst nach Bestätigung. | NICHT AUSGEFÜHRT |
| Mehrfache Netzwechsel mit direktem sowie erzwungenem UDP-/TLS-Relay-Pfad | Jede bestätigte Nachricht genau einmal; unbestätigte Nachrichten bleiben sichtbar. | NICHT AUSGEFÜHRT |
| Gesperrter nativer Empfänger mit Netzwechsel | Keine PIN-/Read-Freigabe; nach nächstem zulässigem Empfangsfenster sichere Wiederholung. | NICHT AUSGEFÜHRT |

Bei Fehlern vor/nach Commit braucht die Geräteprüfung kontrollierte
Unterbrechungspunkte und bereinigte Reihenfolgenachweise; bloßes schnelles
Umschalten im Kontrollzentrum belegt diese Zeitpunkte nicht.
