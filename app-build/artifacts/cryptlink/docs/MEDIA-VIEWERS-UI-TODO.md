# TODO: Bild-Zoomansicht und Audio-Wiedergabe überarbeiten

Status: Plan, noch nicht umgesetzt.

## Ziel

Die beiden Vollbildansichten an die bereitgestellten Qyveil-Designreferenzen
annähern: mehr Platz für den Inhalt, weniger erklärender Text, größere
Bedienelemente und eine einheitliche Gestaltung. Die kürzlich ergänzten
Medienfunktionen bleiben bestehen; dieser Plan betrifft ihre weitere
visuelle und ergonomische Überarbeitung.

## 1. Gemeinsamer Rahmen

- [ ] Einheitlicher Kopfbereich mit echtem Qyveil-Logo, „Qyveil“ und einem
  eindeutig erreichbaren Schließen-Symbol.
- [ ] Schwarzer Hintergrund, dezente Flächen und normale gut lesbare
  Schrift. Keine unnötigen verschachtelten Karten.
- [ ] Safe Areas, kleine iPhones und große Systemschrift berücksichtigen;
  Schließen und Hauptaktionen mindestens 44 × 44 pt bedienbar.
- [ ] Eigene Medien grün, empfangene Medien blau hervorheben.
- [ ] Keine Dateinamen bei Bildern oder Sprachnachrichten anzeigen.
  Interne Namen für ausdrücklich erlaubte Exporte erhalten.
- [ ] Deutsch/Englisch, VoiceOver und ausreichenden Kontrast berücksichtigen.

## 2. Bild: Pinch, Zoom und Verschieben

- [ ] Bild möglichst groß, zentriert und anfangs vollständig anzeigen,
  ohne Zuschnitt oder verzerrte Proportionen.
- [ ] Unnötige Ränder und dunkle Zwischenboxen reduzieren; für Hoch-,
  Querformat und sehr schmale Bilder konsistent gestalten.
- [ ] Pinch-to-Zoom und Verschieben im vergrößerten Bild erhalten.
  Doppeltippen zum Vergrößern beziehungsweise Zurücksetzen ergänzen
  oder das vorhandene Verhalten entsprechend vereinheitlichen.
- [ ] Gesten dürfen nicht versehentlich die Ansicht schließen oder
  darunterliegende Nachrichtenaktionen auslösen.
- [ ] Schließen auch bei stark vergrößertem Bild jederzeit erreichbar
  halten. Zoomzustand beim nächsten Öffnen sauber zurücksetzen.
- [ ] Export ausschließlich über die bestehenden erlaubten Aktionen;
  keine zusätzliche automatische Ablage in Fotos oder Dateien.

## 3. Audio: Wiedergabe

- [ ] Bestehende echte Waveform groß und zentral darstellen, nicht nur
  eine generische Animation. Ohne verfügbare Messwerte nichts erfinden.
- [ ] Noch nicht abgespielte Waveform grau; Fortschritt bei eigenen
  Nachrichten grün und bei empfangenen blau.
- [ ] Spielzeit und Gesamtdauer klar, aber ohne Dateiname darstellen.
- [ ] Große zentrale Play-/Pause-Aktion; zum Anfang sowie jeweils
  zehn Sekunden zurück/vor gut erreichbar daneben anordnen.
- [ ] Pause, Fortsetzen, Ende, wiederholtes Abspielen und Seek-Grenzen
  konsistent anzeigen. Keine automatische Wiedergabe durch bloßes Öffnen.
- [ ] Lade- oder Wiedergabefehler kurz und verständlich anzeigen;
  Schließen bleibt auch bei Fehlern möglich.

## 4. Schutzregeln – unverändert erhalten

- [ ] Kein automatischer Qyveil-PIN-Bildschirm mitten im aktiv geöffneten
  Medienmodal. Dies hebt weder manuelle Sperre noch Capture-/Hintergrund-
  Schutz auf.
- [ ] Beim Schließen, Sperren, Hintergrundwechsel oder Widerruf die
  bestehende geschützte Anzeige/Wiedergabe zuverlässig beenden.
- [ ] Native entschlüsselte Bild-/Audiodaten nicht für die Gestaltung
  nach JavaScript, in neue temporäre Dateien oder dauerhafte Caches kopieren.
- [ ] Geschlossene Nachricht bleibt generisch: kein Vorschaubild,
  Medientyp, Dateiname, Waveform oder Dauer vor zulässigem Öffnen.
- [ ] Passwortschutz und explizites Öffnen von Einmal-Nachrichten erhalten.
- [ ] Einmal-Bilder erst nach mindestens einer Sekunde tatsächlicher
  sichtbarer Anzeige als konsumiert behandeln.
- [ ] Einmal-Audio erst nach der bestehenden qualifizierenden Wiedergabe
  verbrauchen: mindestens 95 %, bei weniger als fünf Sekunden vollständig.
  Vorspulen allein zählt nicht als Anhören.
- [ ] Vor der Verbrauchsschwelle abgebrochene Einmal-Medien müssen nach
  den bestehenden Regeln auch nach Sperre/Neustart wieder zu öffnen sein.

## 5. Prüfung und Abnahme

- [ ] Browser-Gegenstücke und native iOS-Ansichten gemeinsam prüfen;
  eine Web-Vorschau ersetzt keinen signierten iPhone-Test.
- [ ] Bilder: Hoch-/Querformat, Pinch, Pan, Doppeltippen, Schließen,
  erneutes Öffnen und geschützte/Einmal-Bilder.
- [ ] Audio: kurze/lange Nachrichten, Play/Pause, Anfang, ±10 Sekunden,
  Ende, Fehler sowie Passwort-/Einmal-Kombinationen.
- [ ] Hintergrund, Sperre, Capture-Schutz und Abbruch auf iPhone 15 und
  iPhone 17 prüfen; keine unbeabsichtigte Fortsetzung oder Klartextreste.
- [ ] Bestehende Lifecycle-, Media-Viewing-, Waveform- und Exporttests
  erhalten und für die geänderten Ansichten gezielt ergänzen.

## Relevante Ausgangspunkte

- `components/ImageMagnifier.tsx`
- `components/BrowserVoicePlayback.tsx`
- `modules/cryptlink-guard/ios/QyveilImageZoom.swift`
- `modules/cryptlink-guard/ios/QyveilVoicePlayback.swift`
- `docs/QYVEIL-STYLE-GUIDE.md`

## Fertig, wenn

Beide Ansichten passen gestalterisch zur übrigen App, lassen sich auf dem
iPhone klar bedienen und behalten sämtliche bestehenden Schutz- und
Verbrauchsregeln. Keine Änderung an Verschlüsselung, Kopplung oder Transport.

