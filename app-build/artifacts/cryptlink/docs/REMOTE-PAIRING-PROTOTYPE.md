# Fernkopplung: isolierter TAN-Prototyp

## Aktueller Stand: experimentelle Kontakte ausdrücklich freigegeben

Am 28. Oktober 2026 wurde die Umsetzung mit echten Kontakten ausdrücklich
freigegeben. Der Einstellungsname lautet **Fernkopplung · Experimentell**;
der bestehende Schalter bleibt standardmäßig aus.
Die nachfolgenden Beschreibungen des ursprünglichen isolierten Prototyps
und seiner ausstehenden PQ-Qualifikation sind historischer Kontext, keine
Behauptung, dass der neue Kontaktmodus bereits qualifiziert ist.

Der App-Ablauf verwendet jetzt den expliziten Rendezvous-Modus `contacts-v1`:
Der bestehende experimentelle X25519-Commit-/Reveal-Ablauf schützt den
Transport der echten MLS-Kopplungsartefakte mit AES-256-GCM.
Die neue Funktion ist **nicht** die bereits qualifizierte Implementierung
des in der Recherche bevorzugten PV-SAS-MCA-Referenzverfahrens.

Die vorhandene MLS-Engine erzeugt und prüft KeyPackage und Welcome.
Vollständige ursprüngliche Offer-/Answer-Bundles und der vollständige
SHA-384-Fingerprint der Engine gehen in TAN und rollengetrennte
Bestätigungs-MACs ein. Erst nach lokal richtig eingegebener TAN und
gültiger gegenseitiger Bestätigung wird die neue Verbindung von der
Engine bestätigt. Es gibt keinen Import über den Kamera-Auto-Confirm-Pfad.

Bei normalem Abbruch, Ablauf oder fehlgeschlagener Prüfung wird ausschließlich
die selbst neu angelegte, unbestätigte Verbindung zurückgenommen.
Staging wird durch die vorhandene Engine persistiert: Ein Prozessabbruch oder
fehlgeschlagene Speicherbereinigung kann deshalb einen **unbestätigten**
Eintrag zurücklassen. Das ist kein bestätigter Kontakt und erlaubt keinen
Nachrichtenversand. Crash-/Sperrverhalten und native Adapter benötigen
Gerätetests; die Host-Tests sind dafür kein Ersatz.

Der Rendezvous-Dienst erhält nur verschlüsselte Kopplungspakete, keine privaten
MLS-Schlüssel. Verbindungsmetadaten bleiben sichtbar. Seine flüchtigen
Sitzungen, Teilnehmer-Tokens, Phasenprüfung, Größenlimits, drei TAN-Eingaben
pro Seite und das nicht verlängerbare Fünf-Minuten-Fenster bleiben erhalten.
Ein Backend-Neustart beendet offene Sitzungen ausdrücklich.

**Schutzbehauptung:** Der MLS-Kanal verwendet die vorhandene hybride
PQ-Kryptografie. Die vorgeschaltete experimentelle Fern-Authentifizierung
ist nicht als Schutz gegen aktive Quantenangreifer qualifiziert.
Die Zustimmung zur Umsetzung ist keine unabhängige Zertifizierung.

Tests: `pnpm --filter @workspace/cryptlink test:remote-pairing` prüft den
ursprünglichen isolierten Modus und den neuen Kontaktmodus mit frischen
Instanzen der tatsächlich ausgelieferten WASM-Engine.

## Status und klare Grenze

Dieser Prototyp testet Rendezvous, gegenseitige TAN-Eingabe, Commit/Reveal,
Abschlussnachweise und Lebenszyklus. Er verwendet **X25519**, SHA-384 und
HMAC-SHA-384. **Er ist kein Post-Quantum-Schlüsselaustausch und keine
freigegebene Fernkopplung.**

Er ruft weder MLS noch die Produktions-Kopplungsengine auf, legt keine Kontakte
an und verändert keine bestehenden Schlüssel. Sein erfolgreicher Abschluss
belegt ausschließlich den Abschluss dieses Testprotokolls.

## Bedienung

1. Auf beiden Geräten Einstellungen → Fernkopplung · Prototyp aktivieren.
   Ohne gespeicherte Zustimmung ist die Funktion aus.
2. Rendezvous öffnen. A startet und bleibt im Bildschirm. A nennt B den
   zwölfstelligen Einladungscode; B tritt bei.
3. Während des bestehenden Telefon-/Videoanrufs liest jede Person ihre
   achtstellige TAN vor und gibt die andere TAN ein.
4. Beide sehen den Testabschluss. Es wird ausdrücklich kein Kontakt angelegt.

Die alphabetischen TAN-Zeichen sind exakt
`0123456789ABCDEFGHJKLMNPRTUVWXY`. Darstellung in zwei Vierergruppen.
Die zwölfstellige Einladung ist ein separat zufällig gewählter
Vermittlungscode, keine verkürzte Ableitung eines öffentlichen Schlüssels.

## Protokoll des Experiments

- Eigene flüchtige X25519-Schlüssel und 256-Bit-Nonce kommen aus der
  System-Zufallsquelle (`expo-crypto`). Keine privaten Schlüssel beim Server.
- Beide Seiten legen zunächst ein SHA-384-Commitment über Domain, Sitzungs-ID,
  Rolle, öffentlichen Schlüssel und Nonce fest. Vor beiden Commitments nimmt
  der Vermittler keine Offenlegung an.
- Nach Offenlegung prüfen die Clients selbst die unveränderlichen
  Commitments. Der kanonisch codierte Transcript enthält beide Schlüssel,
  beide Nonces, Rollen durch feste Reihenfolge und die Sitzungs-ID.
- Achtstellige TANs werden richtungsgebunden aus gemeinsamem Testgeheimnis
  und Transcript per HMAC abgeleitet. Rejection Sampling vermeidet Modulo-Bias
  beim Alphabet mit 31 Zeichen.
- Die Eingabe wird nur lokal verglichen. Die TAN geht nicht an den Server.
  Nur bei richtigem Vergleich sendet der Client einen rollen- und
  transcriptgebundenen HMAC-Abschlussnachweis. Ein Serverfeld „bestätigt“
  allein schaltet nichts frei.
- Ein Client zeigt Erfolg erst nach eigener richtiger Eingabe und Prüfung
  des Abschlussnachweises der anderen Seite.

Dies ist eine Beschreibung der implementierten Versuchskonstruktion,
**kein formaler Sicherheitsbeweis und kein unabhängiges Kryptografieaudit**.
Insbesondere ist damit weder eine PQ-Analyse der Kurzcode-Authentifizierung
noch Gleichwertigkeit zum vollständigen QR-Abgleich erbracht.

## Grenzen und Abbruch

- Höchstens fünf Minuten ab serverseitiger Erstellung, einschließlich
  beider TAN-Prüfungen. Beitritt oder Eingaben verlängern nichts.
- Drei Eingaben je Seite, eine richtige dritte Eingabe ist erlaubt.
  Drei falsche Eingaben schließen die ganze Sitzung. Sequenznummern machen
  eine wiederholte identische HTTP-Anfrage idempotent.
- Der Client behält seinen eigenen Versuchszähler; widersprüchliche
  Serverantworten werden abgewiesen.
- Bildschirm verlassen, App im Hintergrund, Sperren oder ausgeschaltete
  Einstellung vernichten die lokalen Testgeheimnisse. Kurzes iOS-„inactive“
  pausiert die Arbeit, setzt aber keine Frist zurück.
- Beide Seiten müssen zur Bestätigung aktiv im Bildschirm sein. Kein
  Abschluss im Hintergrund und keine Wiederaufnahme nach Neustart.
- Ein abgeschlossener Teilnehmer lässt seinen öffentlichen Abschlussnachweis
  bis zum Fristende für die andere Seite abrufbar.
- Keine automatische Kopplung nach Fehlern; neu anfangen.

## Server und Datenschutz

`POST /api/rendezvous-prototype`, unabhängig von Push-Registrierung und MLS.
Ersteller und Teilnehmer haben getrennte zufällige 256-Bit-Zugangsberechtigungen,
die nie in URL oder Antworten an die andere Seite gelangen.

Der Server hält ausschließlich flüchtige Testdaten im Arbeitsspeicher:
Einladung, öffentliche Schlüssel, Commitments, Nonces, Abschlussnachweise
und Versuchszähler. Ablaufbereinigung erfolgt bei Anfragen. Abbruch verwirft
offengelegte Werte; die verbleibende Sperrmarkierung läuft ebenfalls ab.
Ein Serverneustart verliert alle Sitzungen. Mehrere unabhängige Serverinstanzen
werden nicht unterstützt; ein Instanzwechsel bricht den Versuch ab.

Die Anzahl gleichzeitiger Sitzungen und Anfragefrequenz sind begrenzt.
Antworten sind `no-store`; Codes und Berechtigungen stehen nur im Request-Body,
nicht in Pfaden/Query-Strings. Es gibt keine zusätzliche Inhaltsprotokollierung.
Vorhandene Infrastruktur kann weiterhin IP-Adresse, Zeitpunkt und
Verbindungsmuster sehen. Keine Zusage einer metadatenfreien Vermittlung.

## Vor einer echten PQ-Fernkopplung noch erforderlich

### Isolierte KEM-Vorprüfung

Ein erster X-Wing-Kandidat (ML-KEM-768 + X25519) wird ausschließlich im
Host-Paket `lib/rendezvous-qualification` geprüft:

```sh
pnpm --filter @workspace/rendezvous-qualification test
```

Die Vorprüfung umfasst veröffentlichte Referenzvektoren und negative
Manipulationsfälle. Zusätzlich verarbeitet die vorhandene WASM-Engine in
frischen, flüchtigen Test-Instanzen ein echtes signiertes MLS-KeyPackage und
das dazugehörige Welcome. Beide vollständigen Kopplungsnachrichten werden
an den Testkontext gebunden; `Confirm` und Nachrichtenversand bleiben gesperrt.
Dies sind ausschließlich unbestätigte Testverbindungen, keine produktiven Kontakte.
Die TAN-Authentifizierung wird dadurch **nicht**
qualifiziert. App und Backend importieren den Kandidaten nicht; der
sichtbare Prototyp bleibt ausdrücklich klassisch. Die Bibliothek ist laut
Hersteller noch nicht unabhängig auditiert.

Verfahrensgrenzen, Herkunft der Vektoren und Freigabehürden:
`lib/rendezvous-qualification/README.md`.

### Weiterhin offene Voraussetzungen

1. Ein geeignetes, lizenzkompatibles hybrides PQ-Verfahren statt des
   klassischen Testaustauschs qualifizieren.
2. Die vollständige Kurzcode-Konstruktion gegen einen bösartigen Vermittler,
   aktive Quantenangriffe und adaptive Parallelversuche analysieren lassen.
   Acht Zeichen ergeben etwa 39,6 Bit Coderaum, nicht 128 Bit
   Authentifizierungsstärke; zwei TANs verdoppeln das nicht automatisch.
3. Isoliertes Staging und beidseitigen Abschluss in der nativen und
   Browser-Kopplungsengine implementieren, inklusive sicherem Abbruch.
4. Verteilten Rendezvous-Betrieb, DoS-Schutz und native Lebenszyklusfälle
   qualifizieren; erst dann produktive Kontakte ermöglichen.

## Verifikation

`node artifacts/cryptlink/scripts/test-remote-pairing.mjs`

Automatische Tests decken den beidseitigen Ablauf, drei Versuche, Ablauf,
Abbruch, Manipulation, Rollenbindung und Trennung von der Produktionsengine ab.
Sie ersetzen weder einen iPhone-Gerätetest noch einen Sicherheitsbeweis.
