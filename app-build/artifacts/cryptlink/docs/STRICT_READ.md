# Strenge Nachrichten-Lesesperre

**Historische Schutzstufe, nicht der aktuelle PIN-/Expo-Go-Pfad.** Der Nutzer hat verpflichtende Biometrie pro Nachricht durch PIN beim App-Öffnen und optionale Biometrie ersetzt. Diese Datei beschreibt ausschließlich den aufbewahrten nativen Vorgänger; aktuelle Schutzgrenzen stehen in `../README.md`.

## Implementierung und noch keine native Abnahme

Quellcode für ein lokales Expo-Modul in Swift/Kotlin ist vorhanden. Es wurde hier **nicht nativ kompiliert, signiert oder auf einem Gerät ausgeführt**. TypeScript-, Node-, Autolinking- und Browserchecks beweisen keine Keychain-/Keystore-Wirkung, keinen Countdown und keinen Snapshot-Schutz auf realen Plattformen. Vor sensibler Verwendung sind native Builds, die folgenden Gerätetests und eine unabhängige Sicherheitsprüfung nötig.

## Öffnungsablauf

- Jede Verlaufszeile enthält nur Metadaten und Ciphertext; es gibt weder Nachrichtentext im React-Zustand noch einen versteckten Klartext-Baum. Auch die Kontaktliste zeigt keine Klartext-Vorschau.
- Native Ansicht: Schloss, „Verschlüsselte Nachricht“, `ENCRYPTED`, „Für 15 Sekunden öffnen“.
- Jede Auswahl verlangt einen frischen tatsächlichen Schlüsselzugriff. Die native Koordination erlaubt nur eine laufende Biometrieabfrage bzw. eine sichtbare Nachricht. Eine andere Freigabe sperrt die vorherige.
- Das System muss starke Biometrie bereitstellen. Abbruch, Fehlschlag, fehlender Schlüssel, geänderte Biometrie oder nicht verfügbarer nativer Build geben keinen Text frei. Kein Geräte-PIN-Fallback.
- Eingehende Links werden vor dem Lesen **nicht entschlüsselt**. Das Paket ist als nicht authentifiziert gekennzeichnet. Nach geschütztem Schlüsselzugriff prüft Noble die AEAD-Authentifizierung, Version, Zuordnung und das 1.000-Zeichen-Limit.
- Danach wird eine eigene verschlüsselte lokale Historienkopie erzeugt und das Transportpaket aus dieser Verlaufszeile entfernt. Erneutes Öffnen verlangt neue Biometrie und entschlüsselt die Historie direkt nativ, ohne React-Klartext.
- Ausgehende Texte werden beim Erstellen nativ als Historie geschützt; der Transport-Schlüssel verlangt auch zum Verschlüsseln einen geschützten Zugriff. Diese Freigabe autorisiert kein späteres Lesen.

## Tatsächliche Schlüsselablage

**iOS:** Ein zufälliger AES-256-Schlüssel pro lokalem Datensatz wird als Keychain Generic Password mit `biometryCurrentSet`, `WhenUnlockedThisDeviceOnly` und ohne Synchronisierung abgelegt. Jeder Lesezugriff verwendet einen neuen `LAContext`, keine Touch-ID-Wiederverwendungsdauer und keinen Fallback-Button. `SecItemCopyMatching` muss den biometrisch geschützten Wert freigeben, bevor AES-GCM entschlüsselt wird. Änderungen der eingerichteten Biometrie können vorhandene Datensätze unlesbar machen.

**Android:** Pro Datensatz ein nicht exportierbarer RSA-Keystore-Schlüssel; Authentifizierung pro Verwendung (Timeout 0, `AUTH_BIOMETRIC_STRONG` ab API 30; auth-per-use auf älteren unterstützten APIs). Der öffentliche Schlüssel verpackt einen zufälligen AES-256-Datensatzschlüssel mit RSA-OAEP. Nur `BiometricPrompt` mit `BIOMETRIC_STRONG` und dem **konkreten `CryptoObject`-Entschlüsselungscipher** kann diesen Schlüssel entpacken. Erst dann folgt die AES-GCM-Authentifizierung. Enrollment-Invalidierung ist angefordert, Unterstützung/Wirkung ist auf Zielgeräten noch zu prüfen. Hardware-/StrongBox-Backing wird nicht behauptet.

**Transport-Schlüssel:** X25519-Werte sind exportierbare Software-Schlüssel, keine Secure-Enclave-X25519-Schlüssel. Sie werden in den oben geschützten lokalen Datensätzen gespeichert, nicht ungeschützt beim Start geladen. Nach einer Freigabe zum ersten Verarbeiten einer Nachricht bzw. zum Senden gelangen sie kurzzeitig in JavaScript, da das vorhandene Noble-Protokoll weiterhin JS verwendet.

**Metadaten:** Kontakte, verschlüsselte Records, Paket-/Duplikat-IDs und Einstellungen sind zusätzlich im verschlüsselten Vault v2. Dessen SecureStore-Masterkey benötigt keine Biometrie, kann aber allein weder einen privaten Transport-Schlüssel noch lokale Nachrichtentexte öffnen.

## Zeit, Lifecycle und Aufnahmen

- Native Deadline wird vor der Klartext-Zuweisung gesetzt: 15 Sekunden, nicht verlängerbar durch Touch/Scroll.
- iOS: `mach_continuous_time` (monoton, einschließlich Schlaf); Android: `SystemClock.elapsedRealtime`.
- Native Timer (50 ms) sowie Lifecycle-, Layout-/Render- und Fensterprüfungen verwenden dieselbe Deadline. Es gibt keinen JS-Lesetimer.
- iOS `willResignActive` setzt eine native schwarze Abdeckung und entfernt den Text; Hintergrundwechsel verwirft den Kontext. Android Fensterfokusverlust/Activity-Pause verbergen sichtbaren Text; Stop/Abbau verwirft ausstehende Freigaben.
- Eine laufende Biometrieabfrage hat noch keinen sichtbaren Text und wird beim bloßen Fokus-/Aktivitätsverlust durch die Systemabfrage nicht als bereits geöffnete Nachricht behandelt. Echte Hintergrundwechsel brechen den Vorgang ab. Android wartet nach erfolgreicher Biometrie auf wiederhergestellten Fensterfokus, bevor etwas gerendert wird.
- Zurückkehren stellt keinen Text wieder her. Verlassen/Unmount und „Jetzt verbergen“ sperren; nach Ablauf `GESPERRT · ERNEUT AUTHENTIFIZIEREN`.
- Android setzt `FLAG_SECURE`, sobald eine geschützte Nachrichtenansicht angebunden ist, und hält es für die Activity-Lebensdauer. iOS sperrt bei erkannten Bildschirmaufnahmen/Screen Recording. Ein iOS-Einzelscreenshot wird **nicht** zuverlässig verhindert; keine Secure-Textfield-Hacks.
- Normaler OS-/UI-Scheduling-Betrieb ist vorausgesetzt. Gegen eingefrorene/kompromittierte Prozesse oder externe Kameras wird keine 15-Sekunden-/Aufnahmegarantie behauptet.

## Bereinigung und Speicherung

Nach dem Verbergen werden UI-Text, Accessibility-Inhalt, Timer, Freigabe-Token und Kontext entfernt. Native temporäre Byte-/Data-Puffer sowie JS-Schlüssel-Bytearrays werden bestmöglich überschrieben. Strings, CryptoKit-/JCA-interne Kopien, GC-, Bridge- und UI-Caches können nicht garantiert gelöscht werden. Keine entsprechende Garantie für JavaScript-Strings.

Die JS-Schlüsselbytes werden unmittelbar nach der synchronen Noble-Verarbeitung überschrieben, nicht erst nach lokalen Schreibaktionen. Auch bei ungültigem Schlüsselinhalt wird die Bridge-Payload-Referenz geleert. Fehler eines alten Vorgangs verwerfen nur dessen eigenen Token und brechen keine neuere Freigabe ab. Eine native bereits akzeptierte Anzeige bleibt für die native Fokus-/Lifecycle-Prüfung verantwortlich; JS erteilt keine Verlängerung.

Keine automatischen Clipboard-Aktionen, Nachrichtenbenachrichtigungen oder Inhalt-Logs. Es werden keine Analytics-/Crash-Reporting-Dienste hinzugefügt. Android Backup bleibt deaktiviert, iOS-Schlüssel sind gerätegebunden und nicht synchronisiert. Vorschau/Development-Diagnostik ist kein produktionssicherer Laufzeitmodus.

Historie löschen entfernt ihre nativen Schlüssel, behält aber Kontakt-/Duplikat-/Nonce-Daten. Alte Dateisystemkopien sind nicht garantiert physisch löschbar.

## Bestandsformat und Forward Secrecy

Vault v1 bleibt ungeöffnet erhalten; er ist **nicht** nachträglich streng biometrisch geschützt. Keine automatische Löschung und keine verdeckte Massenentschlüsselung beim App-Start. Ein ausdrücklicher getrennter Neustart in den Einstellungen erzeugt v2 und benötigt neue Kontaktverbindungen. Sichere Bestandsmigration steht aus.

Das vorhandene Transportprotokoll verwendet dauerhafte X25519-Schlüssel und bietet **keine Forward Secrecy**. Hier wurde kein eigenes Ratchet gebaut und kein Signal-äquivalenter Schutz behauptet. Ein etabliertes Ratchet muss separat integriert/versioniert werden. Die lokalen AES-Historienrecords sind bereits von der Transport-Schlüsselablage getrennt; sie benötigen zum erneuten Lesen keine Wiederherstellung verbrauchter zukünftiger Ratchet-Schlüssel. Der heutige statische Transport-Schlüssel bleibt kontaktbezogen erhalten.

## Abnahme auf echten Geräten – alle Ergebnisse noch offen

Jeweils Gerät, OS, App-Build, Biometrieart und Messmethode festhalten; iOS Face ID/Touch ID und Android starke Fingerprint-/Face-Biometrie getrennt prüfen:

| Test | Erwartung | iOS / Android |
|---|---|---|
| Biometrie abbrechen / fehlschlagen lassen | Kein Klartext, kein freigegebener Schlüsselzugriff | Nicht getestet |
| Keine / schwache Biometrie, Enrollment geändert | Verständliche Sperre, kein PIN-Fallback | Nicht getestet |
| A öffnen, B öffnen, A erneut öffnen | Jede Aktion neue Biometrie; nie zwei Texte sichtbar | Nicht getestet |
| Mehrfach schnell tippen | Keine parallelen Prompts/Freigaben | Nicht getestet |
| Alte Biometrieantwort / verzögerte JS-Fehler nach neuer Auswahl | Alte Vorgänge können eine neuere Freigabe nicht abbrechen oder deren Inhalt zeigen | Nicht getestet |
| 15 Sekunden, dabei Touch/Scroll | Bis spätestens 15 s verborgen, Frist nicht verlängert | Nicht getestet |
| App-Wechsel / Geräte-Bildschirmsperre | Sofort nativ verdeckt; Switcher zeigt keinen Text | Nicht getestet |
| Biometrie-Prompt unterbrechen | Kein Text; Rückkehr bleibt gesperrt | Nicht getestet |
| Zurück / Navigation / Jetzt verbergen | Sofort verborgen; neue Authentifizierung notwendig | Nicht getestet |
| Neustart nach sichtbarer Nachricht | Nur Ciphertext/gesperrte Zeilen | Nicht getestet |
| Ciphertext / AAD / Wrapped Key manipulieren | Authentifizierung/AEAD verweigert Anzeige | Nicht getestet |
| Authentifizierte Historie später erneut öffnen | Neue Biometrie, Inhalt wieder verfügbar | Nicht getestet |
| Accessibility vor Freigabe / nach Sperre | Kein Nachrichtentext | Nicht getestet |
| Screenshot / Recording / Switcher | Verfügbare Schutzmaßnahmen, dokumentierte iOS-Grenzen | Nicht getestet |
| Lokale Historie / Schlüssel löschen / Backup | Keine ungeschützte Wiederherstellung | Nicht getestet |

Native Tests lassen sich nicht mit der Browser-Vorschau abnehmen. Fehlende native Kompilierung und alle Geräteergebnisse sind offene Abnahmebedingungen, keine bereits belegten Sicherheitszusagen.