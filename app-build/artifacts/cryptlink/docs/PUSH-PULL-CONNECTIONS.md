# Ergänzender Pull-Verbindungsaufbau

## Entscheidung

Push und Pull nutzen dieselben bestehenden Verbindungssitzungen. Kein zweiter
Rendezvous-Dienst, kein zusätzlicher Nachrichtenserver und kein neues
Verschlüsselungsformat werden eingeführt.

Der vorhandene, signierte Endpunkt `POST /api/transport/v1/transfers/pending`
ist die Pull-Schnittstelle. Authentifizierung, Nonce-Wiederholungsschutz,
beidseitige Kontaktberechtigung und die kontaktgebundene Authentifizierung
der anschließenden P2P-Sitzung bleiben erhalten.

## Ablauf

1. Ein Gerät beantragt eine Sitzung für einen bereits gekoppelten Kontakt.
   Gleichzeitige beziehungsweise wiederholte Anfragen derselben Geräte werden
   serverseitig auf dieselbe offene Sitzung zusammengeführt.
2. Die Sitzung wird gespeichert, bevor der Server die bestehende
   Push-Benachrichtigung versucht. Push ist ein Weckhinweis, kein Datenkanal.
3. Der aktive Transport-Worker fragt sofort beim Start und anschließend
   alle fünf Minuten offene Sitzungen ab. Pro Server und Geräteidentität
   wird innerhalb einer Runde nur einmal abgefragt. Verschiedene Server
   werden parallel abgefragt. Eine ausstehende Runde wird nicht überlappt.
   Netzwerkfehler werden in einer späteren Runde erneut versucht.
   Der interne Worker prüft Versandaufgaben weiterhin häufiger; dadurch
   entstehen keine zusätzlichen Pull-Abfragen. Beim Neustart des Workers
   erfolgt eine sofortige Abfrage. Da Sitzungen nach zwei Minuten ablaufen,
   kann dieses Intervall bei ausgebliebenem Push einzelne Anfragen verpassen.
4. Eine offene Sitzung für eine schon authentifizierte Kontaktroute kann
   direkt verarbeitet werden. Ein zusätzlicher Routing-Refresh beziehungsweise
   der Push-Zustand des Gegenübers darf diese Erkennung nicht blockieren.
   Neue Kontaktrouten müssen weiterhin kontaktgebunden authentifiziert werden.
5. Beide Geräte bauen die bestehende authentifizierte WebRTC-Verbindung auf.
   Nachrichten und Anhänge bleiben zwischen den Geräten; STUN und optional
   TURN bleiben unverändert. TURN leitet verschlüsselten Verkehr weiter.

Die Routing-Antwort `peerReady` bedeutet nun: Gerät registriert, nicht widerrufen,
gegenseitig berechtigt. Sie beweist weder eine Push-Zustellung noch, dass das
Gegenüber gerade ausgeführt wird. Eine fehlende APNs-Subscription macht einen
autorisierten Vordergrund-Teilnehmer nicht prinzipiell unerreichbar.

Die vorhandene lokale Freigabe-/Registrierungsschranke für automatische
Übertragung bleibt bestehen. Dies ist kein neuer Schalter und keine
Umgehung einer lokalen Deaktivierung. Die gesonderten APNs-/CallKit-Prüfungen
für native eingehende Anrufe werden nicht geändert.

## Daten und Lebensdauer

- Keine zusätzliche Tabelle, keine Kommunikationsinhalte und keine privaten
  Schlüssel auf dem Server.
- Verbindungsmetadaten enthalten weiterhin Gerätekennungen, Sitzungskennung,
  Bereitschaftsstatus und Ablaufzeit. Die Infrastruktur kann deshalb die
  beteiligten Geräte und Zugriffszeitpunkte erkennen; Pull ist nicht
  metadatenfrei.
- Verbindungssitzungen sind zwei Minuten gültig. Abgelaufene, abgeschlossene
  und stornierte Sitzungen werden nicht als offen zurückgegeben; die bestehende
  Bereinigung entfernt sie regelmäßig.
- Aktive Sitzungen werden lokal nicht doppelt gestartet. Nach lokalem Abbruch
  wird die Sitzungskennung bis zu ihrem Ablauf zurückgewiesen und die
  Serversitzung vor einer neuen Anfrage nach Möglichkeit storniert.
- Die lokale Liste verworfener Sitzungen ist nicht dauerhaft. Nach einem
  Prozessneustart kann eine noch gültige, serverseitig offene Sitzung erneut
  als Verbindungsversuch dienen. Das ist keine erneute Nachrichtenfreigabe:
  bestehende Kontaktprüfung, Herausforderungen und dauerhafte
  Chiffretext-Deduplizierung bleiben maßgeblich.
- Eine noch laufende Verbindung bleibt für Signalisierung und neue Daten
  offen; ein einzelner Empfangsbeleg ist nicht das Ende der Verbindungssitzung.
- Pull-Antworten verwenden weiterhin `Cache-Control: no-store`.
- Beim Stoppen des Workers werden ausstehende Pull-Anfragen abgebrochen.
  Eine verspätete Antwort aus einer alten Laufzeit darf keine Verbindung starten.

## iOS

Der JavaScript-Worker läuft nur in den bestehenden freigegebenen Lebenszyklen.
Beim Öffnen beziehungsweise Wiederaufnehmen wird erneut abgefragt.
Der vorhandene native Hintergrundempfang kann in einem von iOS erlaubten
Push-Ausführungsfenster ebenfalls offene Sitzungen abfragen und ausschließlich
Chiffretext in die lokale Warteschlange legen.

Pull garantiert keine regelmäßige Ausführung im gesperrten, suspendierten oder
vom Nutzer beendeten Zustand. Es wird kein dauerhafter Hintergrunddienst,
kein unechter Audio-/VoIP-Worker und keine Zustellgarantie hinzugefügt.
Ohne zugestellten Push und ohne Ausführungsfenster erfolgt die Erkennung
erst beim nächsten zulässigen Start. Der App-PIN wird nicht umgangen.

## Nachweise

- `scripts/test-pull-discovery.mjs`, eingebunden in
  `scripts/test-transport-reconnect.mjs`: echter Transport-Service mit
  isolierten Netzwerk-/RTC-Grenzen; keine Push-Callbacks, parallele Server,
  gemeinsame Abfrage, doppelte Antworten, Stopp und lokale Freigabe.
- API `scripts/test-automatic-push.mjs`: isoliertes PostgreSQL und echte
  signierte HTTP-Anfragen ohne APNs-Subscriptions; Sitzungszusammenführung,
  fremde Geräte, Abschluss, Storno, Ablauf und unveränderte Kontaktbindung.
- Bestehende Wiederverbindungs- und Ablaufprüfungen prüfen weiterhin identische
  Chiffretext-Wiederholungen und dauerhafte Empfangsbestätigungen.

Diese Host-Tests sind kein iPhone-/Mobilfunk-/TURN-Gerätenachweis.
Für die Nutzung ist ein aktualisiertes Backend und ein aktualisierter
iPhone-Build erforderlich. Keine Datenbankmigration erforderlich.
