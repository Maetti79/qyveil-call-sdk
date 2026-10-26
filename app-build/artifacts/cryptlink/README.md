# CryptLink — PIN-Version für Expo Go

React Native, Expo SDK 57 und TypeScript. Keine Konten, Telefonnummern, Werbung, Tracking-SDKs, Cloud-Backups oder Nachrichten-API. Der gemeinsame API-Server des Projekt-Templates wird von CryptLink nicht verwendet.

## Bedienung auf zwei Geräten

### Browser-Test

Die Web-Vorschau unterstützt denselben PIN-, Kontakt- und Verschlüsselungsablauf als **Testmodus**. Schlüssel liegen dabei im Browserspeicher, nicht im geschützten Systemspeicher. Die Browser-PIN ist kein Schutz gegen Skripte, Entwicklertools oder Zugriff auf das Browserprofil. Ausschließlich Testdaten verwenden.

1. Vorschau öffnen, gegebenenfalls Sprache wählen und eine sechsstellige Test-PIN einrichten.
2. Für den zweiten Teilnehmer dieselbe Vorschau in einem **getrennten Browserprofil** öffnen, beispielsweise einem privaten Fenster. Zwei normale Tabs teilen denselben Speicher und sind keine zwei Teilnehmer.
3. Im ersten Profil eine Verbindung anlegen. Den öffentlichen Verbindungscode im zweiten Profil unter „Verbindungscode einfügen“ prüfen. Den dort erzeugten Code zurück ins erste Profil übernehmen.
4. Nachricht schreiben und „Verschlüsseln & teilen“ wählen. Der Browser zeigt einen kopierbaren verschlüsselten Link statt des nativen Share Sheets.
5. Im zweiten Profil unter „Nachricht empfangen“ einfügen, importieren und für 15 Sekunden öffnen.

Sprache, PIN und Testdaten bleiben beim Neuladen erhalten; erneut entsperren ist erforderlich. Unter Einstellungen lassen sich PIN ändern, App sperren, Verlauf oder alle Testdaten nach Bestätigung löschen. Die Sprache bleibt beim Löschen der Daten erhalten. Ein privates Browserprofil verliert seine Daten beim Schließen. Kamera-QR-Scanning, Biometrie und native Share Sheets bleiben Gerätetests.

Beim ersten Start ohne gespeicherte Sprache zuerst **Deutsch** oder **English** auswählen. Das gilt auch beim ersten Start nach diesem Update. Anschließend wird nur dann eine PIN eingerichtet, wenn noch keine vorhanden ist; vorhandene PINs bleiben gültig. Die Sprache lässt sich später in den Einstellungen ändern und bleibt beim App-Neustart erhalten. Kontaktbezeichnungen und Nachrichten werden niemals übersetzt.

1. Auf beiden Handys in Replit **Preview on your phone** öffnen und den QR-Code mit Expo Go scannen. Eventuelle Anmeldeschritte im Replit-Panel befolgen. Beim ersten Start eine sechsstellige PIN zweimal eingeben. Ein eigener nativer Build ist für die Kernfunktionen nicht erforderlich.
2. Gerät A: „Kontakt verbinden“ → Namen eingeben → „Meinen QR-Code erstellen“.
3. Gerät B: „QR-Code der anderen Person scannen“. B legt für diese Verbindung ebenfalls ein eigenes Schlüsselpaar an und zeigt seinen öffentlichen QR-Code.
4. A scannt B. B muss seinen QR-Code tatsächlich von A scannen lassen; die App kann den Gegenscan auf dem anderen Gerät ohne Nachrichtenserver nicht automatisch bestätigen.
5. Beide vergleichen die vollständigen Fingerprints persönlich oder über einen vertrauenswürdigen Kanal.
6. Gespräch öffnen → kurzen Text schreiben → „Verschlüsseln & teilen“ → WhatsApp wählen → Empfänger und Versand in WhatsApp bestätigen.
7. Empfänger kopiert den Link und fügt ihn in „Nachricht empfangen“ ein. In Expo Go startet ein cryptlink-Link keine eigene installierte App. Im Gespräch „Für 15 Sekunden öffnen“ wählen. Nach dem App-Entsperren ist keine zusätzliche Biometrie pro Nachricht nötig.

Die App sperrt beim Hintergrundwechsel. Face ID/Biometrie ist freiwillig, standardmäßig aus und unter Einstellungen nach PIN-Prüfung aktivierbar. Auf iPhones ist Face ID in Expo Go nicht verfügbar; dort bleibt die PIN nutzbar. Ein späterer eigener iOS-Build kann über Replits Launch-/Cloud-Flow erfolgen, ohne eigenen Mac/Xcode. Es wurde noch kein solcher Build erstellt.

Ein geändertes Kontakt-Schlüsselmaterial wird niemals unbemerkt ersetzt. Die UI fordert eine ausdrückliche Bestätigung des neuen vollständigen Fingerprints.

## Kryptografie und lokale Speicherung

- Etablierte, gepflegte Noble-Bibliotheken: X25519-Schlüsselaustausch, HKDF-SHA256 mit protokoll- und richtungsspezifischem Kontext, XChaCha20-Poly1305 für authentifizierte Verschlüsselung.
- Die Zusammensetzung des CryptLink-Protokolls ist **kein unabhängig geprüftes Sicherheitsprotokoll**. Vor sensibler realer Nutzung ist eine unabhängige Sicherheitsprüfung erforderlich. Es wird keine Signal-äquivalente Sicherheit behauptet.
- Ein zufälliges X25519-Schlüsselpaar je Kontakt; 24-Byte-Nonces und 16-Byte-Nachrichten-/Verbindungs-IDs aus `expo-crypto`, niemals `Math.random`.
- Jede Nachricht bindet Protokollversion, Verbindung, Absender- und Empfängerschlüssel und Nonce über AEAD-AAD. Das authentifizierte Innere enthält Version, Nachrichten-ID, Verbindung, Zeit und Text.
- Vault v3 ist mit einem zufälligen 32-Byte-Geräteschlüssel verschlüsselt in AsyncStorage abgelegt. Der Schlüssel liegt in Expo SecureStore (WHEN_UNLOCKED_THIS_DEVICE_ONLY). Private Kontaktschlüssel und gelesene Texte sind zusätzlich einzeln mit diesem Schlüssel versiegelt. Sie werden nicht gesammelt im Klartext geladen.
- Die PIN ist eine App-Sperre, keine hardwaregebundene Einzelfreigabe und kein Schlüssel zur Nachrichtenverschlüsselung. Der Verifikator verwendet PBKDF2-SHA256 mit 210.000 Iterationen, zufälligem Salt und separatem SecureStore-Geheimnis. Fehlversuche werden vor der Prüfung gespeichert; ab fünf Versuchen gilt eine steigende Wartezeit bis fünf Minuten. Vergessene PIN: nur ausdrücklich bestätigte vollständige Löschung, kein Bypass.
- Eine geöffnete Nachricht steht kurzzeitig im lokalen React-Zustand. Ein globaler Lesevorgang verhindert parallele Anzeige; nach 15 Sekunden sowie bei Navigation, Unterbrechung und manuellem Verbergen wird der Inhalt entfernt. Dies ist eine bestmögliche JS-Sperre, keine harte native Frist oder Screenshot-Sperre. Schlüssel-Bytearrays werden bestmöglich überschrieben; JS-Strings und UI-Kopien sind nicht garantiert löschbar.
- Dauerhafte Schlüssel bieten **keine Forward Secrecy**. Ein späteres Ratchet-Protokoll braucht eine neue Protokollversion und Migration; `lib/protocol.ts` kapselt die Paketverarbeitung.
- Ausgehende 192-Bit-Nonces werden zusätzlich in einem verschlüsselten Wiederverwendungsregister gespeichert; ein zufälliger Wiederholungswert wird vor der Verschlüsselung abgelehnt/neu erzeugt. Dieses Register bleibt beim Löschen des Verlaufs erhalten.
- Sensible Inhalte werden nicht geloggt. Android-System-Backup ist deaktiviert. Private Schlüssel werden nie in QR-Codes oder Share-Payloads geschrieben.
- „Verlauf löschen“ behält Duplikat-IDs. „Alle Daten & Schlüssel löschen“ entfernt auch den geschützten Geräteschlüssel. Das Entfernen einzelner Kontakte garantiert keine physische Löschung alter Dateisystemkopien.

## Nachrichten und Links

Primär: `cryptlink://message?data=BASE64URL_PACKET`

Optional: `https://APP_DOMAIN/m#BASE64URL_PACKET`

Das Fragment wird nicht als HTTP-Anfrage zum Server übertragen. Die statische Installationsseite liest es nur lokal, hat keine externen Ressourcen und öffnet das App-Schema ausschließlich nach einem Tippen.

Das Öffnen/Schließen des Share Sheets bestätigt keinen Versand. Der Status lautet höchstens **„Zum Teilen übergeben“**, nie „Zugestellt“ oder „Gelesen“. Bei abgebrochenem Share Sheet bleibt diese Formulierung korrekt: sie besagt nicht, dass der Messenger versendet hat.

Das Nachrichtenlimit ist **1.000 Zeichen** (Unicode-Codepoints, nicht UTF-8-Bytes; ein einfaches Emoji zählt als ein Zeichen). Zusammengesetzte Emojis und kombinierte Schriftzeichen können aus mehreren Codepoints bestehen. Die Eingabe, Verschlüsselung und Entschlüsselung erzwingen dieses Limit. Die technische Linkgrenze beträgt **12.000 Zeichen**, um auch Mehrbytezeichen und JSON-Escapes zu unterstützen. Diese Paketgrenze ist **keine durch WhatsApp-Gerätetests freigegebene Transportgrenze**; lange Links müssen dort auf echten Geräten geprüft werden.

## Development Builds

Voraussetzungen auf einem lokalen Rechner:

- Node.js und pnpm; `pnpm install` am Repository-Root.
- Android: Android Studio/SDK, unterstütztes JDK, ein Gerät mit USB-Debugging (oder Emulator).
- iOS: macOS mit Xcode, Apple-Entwicklerteam und für physische Geräte eine passende Signierung/Provisionierung.

Im Verzeichnis `artifacts/cryptlink`:

```sh
pnpm exec expo run:android --device
# auf macOS:
pnpm exec expo run:ios --device
```

Diese optionalen lokalen Befehle erzeugen native Debug-Projekte. Sie sind nicht Voraussetzung für Handytests in Expo Go. Der bevorzugte spätere iOS-Build-Weg für dieses Projekt ist Replits verwalteter Cloud-Build.

Das frühere lokale Modul `CryptLinkGuard` ist für den aktuellen PIN-/Expo-Go-Pfad nicht erforderlich. Seine Swift-/Kotlin-Quellen bleiben als historischer Bestand erhalten und sind nicht nativ abgenommen. Die alte Beschreibung in [docs/STRICT_READ.md](docs/STRICT_READ.md) gilt nur für diese frühere Schutzstufe.

Vorhandene Vaults v1/v2 werden nicht geöffnet oder automatisch migriert. In den Einstellungen kann ausdrücklich ein **getrennter PIN-Speicher** gestartet werden; neue Kontaktverbindungen sind nötig, alte verschlüsselte Daten und Geräteschlüssel bleiben unverändert archiviert. Der alte Bestand ist nicht über die neue UI lesbar. „Alle Daten & Schlüssel löschen“ umfasst nach ausdrücklicher Bestätigung auch diesen alten Bestand.

Nach Änderungen an `app.json` (Schema, Domains, Plugins, Bundle-ID/Package-Konfiguration) ist ein **neuer nativer Build** erforderlich. Die initialen IDs sind `app.cryptlink.mobile`; ändere sie nicht für spätere Updates eines bereits installierten/veröffentlichten Produkts.

In dieser Umgebung wurden keine iOS-/Android-Binaries gebaut oder signiert und keine echten Geräte verbunden. Replit kann einen späteren iOS-Build in der Cloud übernehmen. Siehe `VERIFICATION.md` für belegte und offene Prüfungen.

## HTTPS-Domain später konfigurieren

Die Universal-/App-Link-Konfiguration ist zunächst deaktiviert. Die Dateien unter `link-site/.well-known` sind **Vorlagen**, nicht bereits gültige Zuordnungen.

1. Domain, Apple Team-ID und tatsächlichen Android-Signaturzertifikat-SHA256-Fingerprint bestimmen (alles öffentliche Zuordnungsdaten).
2. Aus `artifacts/cryptlink`:

```sh
node scripts/configure-domain.mjs \
  --domain=app.example.org \
  --team=APPLE_TEAM_ID \
  --certificate=AA:BB:...:FF
```

Der Fingerprint muss 32 durch Doppelpunkte getrennte Bytepaare enthalten; `...` ist nur ein Dokumentationsplatzhalter. Der Befehl schreibt die statische `app.json` und generiert passende Dateien.

3. `link-site` am **Domain-Root** hosten. `/.well-known/apple-app-site-association` ohne Endung sowie `/.well-known/assetlinks.json` müssen mit `Content-Type: application/json`, gültigem HTTPS und ohne Umleitung erreichbar sein. `/m` bzw. `/m/` liefert die Installationsseite; nicht zum Backend oder zu Analytics weiterleiten.
4. Beide nativen Apps neu bauen/installieren. Android-Zertifikat muss exakt dem installierten Build entsprechen; Debug-/Release-/Store-Signaturen können verschieden sein.
5. In den App-Einstellungen HTTPS und genau diese Domain auswählen. Ein Runtime-Domainwechsel allein ändert die Betriebssystem-Zuordnung nicht.
6. Universal Links / App Links auf iOS und Android bei geschlossener und offener App testen. Installations-/Store-Links auf der statischen Seite erst mit tatsächlichen Ziel-URLs ergänzen.

## Checks und Quellcode

```sh
pnpm --filter @workspace/cryptlink run typecheck
cd artifacts/cryptlink
node --experimental-strip-types scripts/protocol-check.mjs
node --experimental-strip-types scripts/history-check.mjs
node --experimental-strip-types scripts/secret-cleanup-check.mjs
node --experimental-strip-types scripts/app-lock-check.mjs
# vom Repository-Root:
node artifacts/cryptlink/scripts/provider-check.mjs
```

- `lib/protocol.ts`: Kryptografie, QR-/Linkformate, Größen- und Versionsprüfung.
- `providers/VaultProvider.tsx`: geschützter lokaler Vault, serialisierte Schreibaktionen, Duplikaterkennung.
- `app`: native Screens und Expo-Router-Linkeingang (`+native-intent.tsx`).
- `link-site`: rein statische Installationsseite und Zuordnungsdateien.

Keine Gruppen, Anhänge, zentrale Zustellnachweise oder Cloud-Backups im MVP.