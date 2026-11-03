# TODO: Native Audio- und Videoanrufe mit CallKit

Status: Teilumsetzung vom 28. Oktober 2026. CallKit, PushKit-Rufempfang,
Backend und begrenzte Übergabe an die vorhandene PIN-Freigabe sind im Code
implementiert. Apple-SDK-Build und Gerätetests dieser Änderungen stehen aus.
**Laufende Gespräche enden weiterhin bei Hintergrundwechsel/Gerätesperre.**
PIN-freie Annahme ist kein Ziel. Angekreuzte Punkte bedeuten Code-Umsetzung,
nicht bereits bestandene native Geräteabnahme.
Architekturgrenze, umgesetzter Umfang und Prüfungen:
[CALLKIT-IMPLEMENTATION.md](CALLKIT-IMPLEMENTATION.md).

## Ziel

Eingehende Qyveil-Anrufe über den nativen iPhone-Anrufbildschirm annehmen
oder ablehnen können, auch wenn die App nicht geöffnet ist.

Am 28. Oktober 2026 freigegebener Ablauf:
**Annehmen → falls gesperrt: Qyveil-PIN → authentifizierter
Schlüsselaufbau → Gespräch.** Ist Qyveil bereits entsperrt, wird nicht
zusätzlich eine zweite PIN-Eingabe verlangt. Eine von iOS verlangte
Geräteentsperrung bleibt davon unabhängig.

PIN-freie Schlüsselbereitstellung bei geschlossenem Tresor ist kein Ziel
dieser Umsetzung. Die vorhandene PIN-Freigabe und MLS-Schlüsselableitung
werden wiederverwendet; keine zusätzlichen Hintergrund-Medienschlüssel.

## 1. Sicherheitsarchitektur prüfen – verbindliche Voraussetzung

- [x] Das Hintergrund-Rufsignal an eine bestehende verifizierte Kopplung
  und die erlaubten Transport-Zugangsmittel binden; keine zweite Kontaktkopplung.
  Ein Push allein gilt nicht als kryptografischer Identitätsnachweis.
- [x] Gespräch und vollständige Gegenstellen-Authentifizierung erst nach
  erfolgreicher Qyveil-PIN-Freigabe mit dem vorhandenen MLS-Pfad aufbauen.
- [x] PIN-geschützte Nachrichten-, Speicher- und MLS-Schlüssel nicht für
  Hintergrund-Anrufe freigeben oder ungeschützt duplizieren.
- [ ] Vorhandene geprüfte Kryptografie wiederverwenden. Hybrid-PQ-Aufbau,
  Medienverschlüsselung, Sitzungstrennung und Schlüsselwechsel für den
  gesamten Annahmepfad ausdrücklich nachweisen; kein ungeschützter Fallback.
- [x] Schlüssel-Lebensdauer, Widerruf, Entkopplung und Verhalten vor der
  ersten Geräteentsperrung nach einem Neustart festlegen.
- [x] Freigabepunkt: Kein automatisches Entsperren durch Push oder CallKit.
  Explizite Qyveil-PIN-Freigabe für eine gesperrte App ist erforderlich.
  Falls diese nicht sicher möglich ist, wird der Anruf beendet.

## 2. PushKit und Backend

- [x] Eigenes VoIP-Push-Token zusätzlich zum normalen Nachrichten-Token
  registrieren, aktualisieren und bei Widerruf entfernen.
- [ ] Apple-Topic, Berechtigungen und APNs-Umgebung für Entwicklung und
  TestFlight/Produktion prüfen. Keine Zugangsdaten in Code oder Logs.
- [x] Authentifizierten Anruf-Weckvorgang für Audio und Video ergänzen.
  Nur kurzlebige, minimierte Anrufmetadaten übertragen; keine Kontakt-
  namen, Gesprächsinhalte oder Schlüssel im Push.
- [x] Kontaktbindung, Empfänger-Einstellungen, Rate-Limits, Replay-Schutz,
  einheitliche Anrufkennung, Ablaufzeit und doppelte Zustellung absichern.
- [x] Abbruch, Besetzt, Ablehnen und verspätete Zustellung behandeln.
  Ein vergangener Anruf darf nicht nachträglich eine Verbindung aufbauen.
- [x] PushKit ausschließlich für echte Anrufe nutzen; normale Nachrichten
  bleiben beim vorhandenen Push-/Ciphertext-Warteschlangen-Verfahren.

## 3. Gemeinsamer nativer Anruf-Lebenszyklus

- [x] CallKit-Provider und native Verwaltung für eingehende und ausgehende
  Audio-/Videoanrufe einbauen; nicht auf bereits laufendes React/JavaScript
  oder eine entsperrte App angewiesen sein.
- [x] VoIP-Push innerhalb der Apple-Vorgaben an CallKit melden. Nicht auf
  einen vollständigen P2P-/MLS-Aufbau warten, bevor CallKit informiert wird.
  Daraus darf keine vorzeitige Freigabe von Schlüsseln oder Medien entstehen.
- [x] Bei geschlossenem Tresor einen neutralen Namen wie „Qyveil-Anruf“
  verwenden. Keine PIN-geschützten Kontaktnamen nebenbei freigeben.
- [x] Annehmen, Ablehnen, Auflegen, Abbruch durch den Anrufer und System-
  Unterbrechungen mit genau einer Anrufkennung synchronisieren.
- [x] Einen begrenzten Zustand „angenommen, Freigabe ausstehend“ ergänzen.
  Den vorhandenen PIN-Screen mit derselben Anrufkennung verbinden.
  „Verbunden“ erst nach erfolgreicher Authentifizierung und Medienfreigabe.
- [ ] Den Übergang vom System-Anrufbildschirm zur Qyveil-PIN-Eingabe auf
  echten iPhones prüfen. Kein automatisches Öffnen einer gesperrten App
  voraussetzen; Apple-Aktionsfristen und Einschränkungen beachten.
- [x] Abbruch, Fehlversuche, Ablauf, Auflegen der Gegenseite und späte
  PIN-Freigabe dürfen keinen beendeten oder ersetzten Anruf wieder starten.
- [x] Keine Kamera, Mikrofonaufnahme oder Medienwiedergabe vor bewusstem
  Annehmen, erfolgreicher PIN-Freigabe und kryptografischer Bestätigung.
- [x] System-Anrufliste und sonstige Anrufmetadaten datensparsam behandeln.

## 4. Audio und Video integrieren

- [x] Audioaktivierung/-deaktivierung mit CallKit und dem vorhandenen
  WebRTC-Audiogerät koordinieren; konkurrierende Audio-Session-Steuerung
  und die früheren „Pegel vorhanden, aber kein Ton“-Fehler vermeiden.
- [ ] Angenommene Audioanrufe kontrolliert im Hintergrund weiterführen,
  statt sie durch den bisherigen pauschalen Hintergrund-Stopp zu beenden.
  Der Nachrichtenspeicher bleibt gesperrt.
- [x] Videoanrufe korrekt als solche melden. Videoanzeige und lokale
  Kamera nur unter den von iOS erlaubten Vordergrund-/Entsperrbedingungen
  aktivieren; bei gesperrter App zunächst auf die PIN-Freigabe warten,
  nicht vorher bereits einen Audioanruf starten.
- [x] Bestehenden gemeinsamen Call-Screen mit CallKit synchronisieren.
  Stumm, Lautsprecher, Kamera, Kamerawechsel und Auflegen erhalten.
- [x] Weiterhin direkte P2P-Verbindung versuchen, bei Bedarf TURN-Relay.
  TURN bleibt Weiterleitung verschlüsselter Medien, kein Entschlüsselungspunkt.
- [x] Audio-Level und Debug-Details bei Videoanrufen weiterhin verbergen,
  auch wenn nur die Gegenseite Video sendet.

## 5. Abnahme vor Veröffentlichung

- [x] Automatisierte Prüfungen für Schlüsselgrenzen, Kontaktbindung,
  Wiederholungen, Ablauf, Doppelauslieferung und Anruf-Zustandswechsel.
- [ ] Signierter TestFlight-Test iPhone 15 ↔ iPhone 17, jeweils Audio und
  Video: Vordergrund, Hintergrund, gesperrt und nach App-Neustart.
- [ ] Vor der ersten Geräteentsperrung sicher scheitern, wenn benötigte
  Anruf-Zugangsmittel noch nicht verfügbar sind.
- [ ] Einseitige Kamera, Kamerawechsel, Mute, Lautsprecher, Bluetooth,
  System-Unterbrechung und Auflegen auf beiden Seiten prüfen.
- [ ] Direkten Verbindungsweg und erzwungenen TURN-Fallback prüfen.
  Push-Zustellung ist dabei kein Nachweis einer verbundenen Medienverbindung.
- [ ] Prüfen, dass Anrufannahme weder Nachrichten sichtbar macht noch
  deren Schlüssel/PIN-Schutz oder Screenshot-Schutz umgeht.
- [ ] Grenzen durch iOS, Fokus-/Mitteilungseinstellungen und beendete Apps
  dokumentieren; keine uneingeschränkte Erreichbarkeit versprechen.

## Relevante Ausgangspunkte

- `components/LiveCallHost.tsx`
- `lib/live-calls/controller.ts`, `lib/live-calls/state.ts`
- `modules/qyveil-call-candidate/ios/native/QyveilLiveCallNative.mm`
- `modules/qyveil-ratchet-probe/ios/QyveilBackgroundTransport.swift`
- `../api-server/src/transport/apns-payload.ts`
- `docs/LIVE_CALL_QUALIFICATION.md`

Apple: https://developer.apple.com/documentation/pushkit/responding-to-voip-notifications-from-pushkit

## Fertig, wenn

Ein gültiger Anruf erscheint nativ. Nach Annehmen und, falls erforderlich,
erfolgreicher Qyveil-PIN-Freigabe startet der vorhandene authentifizierte,
verschlüsselte Anruf. Vorher bleiben Kamera und Mikrofon aus. Abbruch oder
Ablauf beendet den Anruf. Audio und Video sind auf zwei echten iPhones geprüft.

