# Prüfstand

## Aktuelle PIN-/Expo-Go-Version

### Browser-Testmodus

- Einzelnes lokales Löschen: Browserprüfung bestätigt Textverbergen vor Bestätigung, Abbrechen ohne Datenverlust, Löschen mit erhaltener Verbindung, Persistenz nach Neuladen und unveränderte Kopie beim anderen Teilnehmer.
- Wiederimport nach Löschen: Provider-Tests für Browser/native Plattform bestanden — gelesene und ungelesene Pakete erneut importierbar und entschlüsselbar, vorhandene Kopien weiterhin als Duplikate erkannt, unverändert nach Neustart. Ältere v3-Datensätze ohne Paketfingerprint werden beim expliziten Öffnen auf authentifizierte Duplikate geprüft; kein Entschlüsseln beim Import oder App-Start.

- Zwei isolierte Browserkontexte: DE/EN-Auswahl, PIN-Setup einschließlich abweichender Bestätigung, falsche PIN, manuelle Sperre, Neuladen mit erneutem Entsperren, PIN-Änderung und Ablehnung der alten PIN bestanden.
- Gegenseitiger Austausch öffentlicher Verbindungscodes, echter verschlüsselter Nachrichtenlink, Import, authentifizierte Anzeige und Verbergen nach 15 Sekunden bestanden. Verlauf blieb nach Neuladen erhalten; identischer Import wurde als Duplikat erkannt.
- TypeScript sowie Provider-Integrationstests mit nativer und Browser-Plattform bestanden. Browserprüfung ohne Konsolenfehler; nicht blockierende Warnungen zu veralteten Schatten-Stilen und Passwortfeldern ohne HTML-Formular.
- Browser-Schlüssel liegen absichtlich in separat benanntem Browserspeicher. Dies ist ausschließlich ein Funktionstestmodus, keine sichere native Schlüsselverwaltung. Kamera, Biometrie und native Share Sheets wurden damit nicht geprüft.

- DE/EN: Browserprüfung in Handygröße bestanden — Sprachauswahl vor App-Inhalt, englische Start-/Kontakt-/Scan-/Import-/Einstellungsseiten, Wechsel zu Deutsch und zurück mit persistenter Auswahl nach Neuladen. Geräte-PIN und Biometrie nicht im Browser getestet.
- Erweiterter Provider-Test mit simulierten Geräte-APIs: ohne Sprache kein PIN-Screen; gespeicherte Sprache bleibt erhalten; Upgrade mit bestehender PIN und fehlender Sprache fordert nur die Sprache an, erhält PIN und Nachrichten. Bestanden.

- TypeScript und Expo Doctor (21/21) sowie Expo-Abhängigkeiten: bestanden.
- `scripts/app-lock-check.mjs`: PIN-Verifikation einschließlich führender Nullen, falsche PIN/anderes Gerätegeheimnis, begrenzte Fehlversuchswartezeit, eine aktive Lesefreigabe, 15-Sekunden-Frist und rückwärts laufende Uhr: bestanden.
- `scripts/provider-check.mjs`: echte React-Provider mit simulierten Geräte-APIs: PIN anlegen, Hintergrund sperrt, falsche PIN abweisen, PIN ändern, Kontakte gegenseitig verbinden, verschlüsseln/entschlüsseln, eingehenden Text wiederholt lesen, Duplikate verhindern, Verlauf löschen, vollständiger Reset und alte Archive unverändert behalten: bestanden.
- Protokoll-, History- und bisherige Secret-Cleanup-Tests: bestanden. Der letzte Test betrifft den historischen nativen Bridge-Pfad.
- Verwalteter Expo-Start mit erfolgreicher Anmeldung, iOS-Manifest und vollständigem iOS-JavaScript-Bundle: bestanden. Kontaktseite in mobiler Browsergröße sichtbar und ohne alte Vorschau-Banner. Das ist kein kompilierter/signierter iOS-Build und kein Test auf einem echten Handy.
- **Nicht belegt:** tatsächliche iPhone-/Android-SecureStore-, Kamera-, Share-Sheet-, Hintergrund-/Snapshot- und biometrische Abläufe. Simulierte Geräte-APIs sind kein Gerätecheck. Face ID in iPhone-Expo-Go wird nicht angeboten; optionaler eigener Build noch nicht erstellt.
- Die folgenden Angaben zur strengen nativen Erweiterung sind historisch. Aktuell gilt PIN am App-Zugang, optionaler biometrischer Ersatz und bestmögliche JavaScript-Lesesperre, nicht Hardware-Biometrie pro Nachricht.

## In dieser Umgebung belegbar

- **Bestanden:** `pnpm --filter @workspace/cryptlink run typecheck`.
- **Bestanden:** Expo-Abhängigkeitsprüfung (`expo install --check`).
- **Bestanden:** `scripts/history-check.mjs`: Verlaufsformat verweigert Klartext-/versteckte Inhaltsfelder und ungeschützte Datensätze; überprüft getrennte Pending-/Historienformen. Keine native Kryptografie-/Biometrieprüfung.
- **Bestanden:** Expo Autolinking erkennt `cryptlink-guard` für Apple und Android. Dies beweist nur Moduleinbindung, nicht native Kompilierung oder Ausführung.
- **Bestanden:** Expo Doctor: 21/21 Projektkonfigurationschecks. Der native Modulquellcode wird nicht mehr durch allgemeine `ios/`-/`android/`-Ignore-Regeln ausgeschlossen.
- **Bestanden:** `scripts/secret-cleanup-check.mjs`: Bridge-Payload-Referenz wird bei erfolgreichem Zugriff und sämtlichen geprüften Parse-/Decode-Fehlern geleert; falsche Schlüssellängen werden abgelehnt und deren Bytepuffer überschrieben. Kein Nachweis vollständiger Speicherlöschung oder nativer Freigaben.
- **Bestanden:** `node --experimental-strip-types scripts/protocol-check.mjs`: Roundtrip A → B und Antwort B → A; falsche private/öffentliche Schlüssel; veränderter Ciphertext, Nonce und Verbindung; ungültige/übergroße Links; QR enthält nur öffentliche Informationen; lokaler Vault authentifiziert und ohne Klartext persistierbar.
- **Bestanden:** Metro-Web-Bundle und visuelle Startoberfläche. Das dient ausschließlich der Oberflächenprüfung, nicht als nativer Funktionsnachweis.
- Das optionale React-Native-DevTools-Programm konnte wegen fehlendem `libglib-2.0.so.0` nicht installiert werden; der Expo-Bundler und die App-Vorschau laufen unabhängig davon.
- `scripts/protocol-check.mjs` prüft in Node die gleiche reine Protokollimplementierung wie die native App: Verschlüsselungs-Roundtrip, falsche Schlüssel, veränderte Pakete/Nonces/Zuordnung, ungültige/zu große Links, öffentliche QR-Payloads und verschlüsselten lokalen Vault.
- Diese Checks ersetzen **keine** Geräte-, Keychain-/Keystore-, Kamera-, Share-Sheet- oder native Deep-Link-Tests.

## Noch nicht auf echten Geräten geprüft

Die strenge Erweiterung enthält native Swift-/Kotlin-Quellen, die hier **noch nicht kompiliert oder auf Geräten ausgeführt** wurden. TypeScript-/Node-/Vorschauchecks beweisen keine biometrisch geschützte Schlüsselfreigabe. Ablauf, Grenzen, Bestandsformat und vollständige offene Abnahmematrix: [docs/STRICT_READ.md](docs/STRICT_READ.md).

| Kombination / Verhalten | Ergebnis |
|---|---|
| iOS ↔ iOS, QR, WhatsApp, Empfang, Antwort | Nicht getestet |
| Android ↔ Android, QR, WhatsApp, Empfang, Antwort | Nicht getestet |
| iOS ↔ Android, beide Richtungen | Nicht getestet |
| WhatsApp: `cryptlink://` antippbar | Auf keiner Plattform nachgewiesen |
| Universal Links / Android App Links | Domain und gültige Zuordnung noch nicht konfiguriert |
| Deep Link bei beendeter / offener App | Router-Code vorhanden, native Tests offen |
| Keychain/Keystore, Neustart, Backup, Löschung | Native Tests offen |
| Persistente Duplikaterkennung / Schlüsselwechsel-UI | Implementiert, native Ablaufprüfung offen |
| Native Signierung / installierbare Binaries | Hier nicht erstellt |
| Unabhängige Sicherheitsprüfung / Ratchet | Nicht erfolgt / nicht im MVP |
| CryptLinkGuard: Swift-/Kotlin-Kompilierung | Nicht ausgeführt |
| Face ID / Touch ID, Keychain-Zugriff pro Nachricht | Nicht auf Geräten nachgewiesen |
| Starke Android-Biometrie, CryptoObject, auth-per-use | Nicht auf Geräten nachgewiesen |
| 15-s-Limit, manuelles Verbergen, App-/Bildschirmsperre | Native Deadline/Lifecycle-Code vorhanden; Geräteergebnisse offen |
| Neue Freigabe je Nachricht, erneut lesbare Historie | Native Implementierung vorhanden; Geräteergebnisse offen |
| Native Aufnahme-/Switcher-/Accessibility-Maßnahmen | Echte Plattformtests offen; kein vollständiger Schutz behauptet |
| Sichere Migration vorhandener Vault-v1-Historie | Nicht implementiert; ungeöffnet erhalten, getrennte v2-Neuanlage opt-in |

## Abnahme auf zwei Geräten

Die Tester dokumentieren OS-Version, CryptLink-Build, WhatsApp-Version, Linkformat und Linklänge. Nach gegenseitigem Scan je eine Nachricht und Antwort austauschen. Dann prüfen:

1. Nachricht bei beendeter App öffnen; anschließend bei geöffneter App.
2. Dasselbe Paket zweimal importieren und nach App-Neustart erneut importieren: keine zweite Nachricht.
3. Mit einem falschen Kontakt/Schlüssel sowie manipuliertem Ciphertext, Nonce, Version, Verbindung und Empfängerschlüssel importieren: kein vertrauenswürdiger Inhalt.
4. Leere, malformed und übergroße Links; Unicode, Zeilenumbrüche und Text-/Linkgrenzen.
5. Bereits gespeicherten Kontakt mit verändertem QR-Schlüssel scannen: kein Überschreiben ohne sichtbare Bestätigung.
6. Share Sheet abbrechen: nie „Zugestellt“/„Gelesen“. Verlauf löschen und vollständige Schlüssellöschung separat prüfen.
7. Prüfen, ob WhatsApp Custom-Scheme-Links überhaupt klickbar macht. Falls nicht, gültige HTTPS-Domain-Zuordnung auf beiden Plattformen einrichten und wiederholen.

## Vorläufiges Nachrichtenlimit

Gemäß Nutzeranforderung maximal **1.000 Zeichen** (Unicode-Codepoints) pro Nachricht. Die technische Paket-/Linkgrenze ist **12.000 Zeichen**. Der Protokollcheck misst 1.000 ASCII-Zeichen, 1.000 einfache Emojis sowie 1.000 JSON-escape-pflichtige Zeichen und weist 1.001 ASCII-/Emoji-Zeichen ab. Die tatsächliche HTTPS-Länge hängt vom Domainnamen ab. Die Messungen sind **keine Behauptung einer getesteten WhatsApp-Grenze**.

| Text mit jeweils 1.000 Zeichen | Custom-Scheme-Link | HTTPS mit `app.example.org` |
|---|---:|---:|
| ASCII | 2.313 Zeichen | 2.314 Zeichen |
| Einfaches Emoji (4.000 UTF-8-Bytes) | 7.647 Zeichen | 7.648 Zeichen |
| JSON-escape-pflichtige Zeichen | 11.203 Zeichen | 11.204 Zeichen |

Alle Varianten wurden lokal erfolgreich authentifiziert und entschlüsselt. 1.001 ASCII-Zeichen und 1.001 einfache Emojis wurden vor der Verschlüsselung abgewiesen.

Die aktuelle Umgebung ist Linux; `adb`, `java` und `xcodebuild` sind nicht installiert. Es wurden keine native Signierung, Builds oder physischen Gerätetests ausgeführt.