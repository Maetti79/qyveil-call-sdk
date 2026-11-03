# TODO: Encrypt-/Decrypt-Eingaben an die Designreferenzen annähern

Status: Plan, noch nicht umgesetzt.

## Ziel

Die kompakte, abgerundete Eingabezeile aus den bereitgestellten Chat-
Screenshots übernehmen: weniger Flächen und Erklärungstext, mehr nutzbare
Breite, klare große Aktionen. Das Artwork ist Stilreferenz, keine Vorgabe
für neue Funktionen oder veränderte Sicherheitsregeln.

## 1. Gemeinsames Layout

- [ ] Bestehenden Composer in `components/RatchetScreen.tsx` als Ausgangspunkt
  verwenden; keine neue parallele Nachrichtenansicht bauen.
- [ ] Encrypt-/Decrypt-Tabs und den Zustand „beide eingeklappt“ erhalten.
  Nur der aktive Eingabebereich wird eingeblendet.
- [ ] Zusätzliche äußere Boxen und doppelte Innenabstände entfernen.
  Ein klar umrandetes, abgerundetes Textfeld statt verschachtelter Karten.
- [ ] Eingabe in einer kompakten Zeile/Einheit mit gut erreichbarer
  Hauptaktion rechts anordnen. Keine neue große Erklärungskarte darüber.
- [ ] Eingabe unten festhalten; Nachrichtenliste darüber separat scrollen.
  Tastatur, Safe Area und kleine iPhones dürfen keine Aktionen verdecken.
- [ ] Textfeld bei mehrzeiligem Text begrenzt mitwachsen lassen; danach
  innerhalb des Felds scrollen statt den ganzen Gesprächsbereich zu belegen.

## 2. Encrypt – eigene Farbe Grün

- [ ] Ruhiges Textfeld mit kurzem lokalisiertem Platzhalter.
- [ ] Anhangsymbol gut erreichbar platzieren; vorhandene Bild-, Datei-,
  Standort- und Sprachnachrichten-Funktionen erhalten.
- [ ] Optionen kompakt erreichbar lassen; Verschlüsseln als eindeutige
  Hauptaktion rechts. Ein Icon darf die Funktion nicht als ungeschütztes
  direktes Senden missverständlich darstellen.
- [ ] Restzeichenzähler klein und grau unten rechts erhalten; die
  tatsächlichen Nachrichtenlimits nicht durch die Gestaltung verändern.
- [ ] Passwort-/Einmal-Optionen und aktive Anhänge erkennbar, aber ohne
  lange Erklärungstexte darstellen.
- [ ] Entwurf erst nach erfolgreicher Verschlüsselung leeren. Busy-/Fehler-
  zustände, Schutz vor Doppelsenden und automatischen Push danach erhalten.

## 3. Decrypt – Empfangsfarbe Blau

- [ ] Gleiches Grundlayout und gleiche Radien/Abstände wie bei Encrypt,
  aber mit blauer Hervorhebung.
- [ ] Kompaktes Feld zum Einfügen eines Nachrichtenlinks; lange
  verschlüsselte Pakete dürfen die Eingabe nicht seitlich verbreitern.
- [ ] Einfügen klar erreichbar. Weitere Empfangswege nur gemäß aktivierten
  Einstellungen und Plattformmöglichkeiten zeigen.
- [ ] QR-Scan und Audio-Empfang weiterhin als schließbare Modal-Overlays.
- [ ] Automatischen Deeplink-Empfang und Erkennung gültiger Nachrichten
  erhalten; keinen zusätzlichen „Öffnen“-Zwischenschritt wieder einführen.
- [ ] Import ist nicht gleich Klartextanzeige: Passwort-/Einmal-Nachrichten
  bleiben ausdrücklich zu öffnen. Geschlossene Karten verraten keinen Medientyp.

## 4. Bedienbarkeit und Prüfung

- [ ] Mindestens 44 × 44 pt erreichbare Haupt-/Icon-Aktionen, sinnvolle
  Abstände und ausreichend Kontrast; Fehler nicht nur farblich anzeigen.
- [ ] Deutsch/Englisch, lange Beschriftungen, große Systemschrift,
  VoiceOver und Web-Tastaturbedienung berücksichtigen.
- [ ] Bestehende Test-IDs und Funktionsbindungen nach Möglichkeit erhalten.
- [ ] Leere, gefüllte, lange, mehrzeilige, gesperrte, fehlerhafte und
  beschäftigte Eingaben sowie Tab-Wechsel mit Entwurf prüfen.
- [ ] Automatische Imports, falscher Kontakt, Modal-Abbruch und
  Tastaturwechsel dürfen keine Nachricht verlieren oder ungewollt öffnen.
- [ ] Web-Vorschau und signierten iPhone-Build prüfen. Bilder und
  Sprachnachrichten weiterhin ohne angezeigten Dateinamen.

## Referenzen

- `docs/QYVEIL-STYLE-GUIDE.md`
- `components/RatchetScreen.tsx`
- `components/MessageOptionsModal.tsx`
- Chat-Artwork, insbesondere
  `attached_assets/Eleganter_Qyveil-Chat_auf_schwarzem_iPhone-1_1793135026607.png`
  und
  `attached_assets/Private_Reiseplanung_mit_gemischten_Nachrichten-6_1793135026607.png`
  im Workspace-Hauptverzeichnis.

## Fertig, wenn

Beide Eingabebereiche wirken wie eine zusammengehörige, kompakte Oberfläche.
Die Referenz ist gestalterisch erkennbar, ohne Verschlüsselung, Optionen,
automatischen Empfang oder Schutzregeln zu verändern.

