# TODO: Post-Quantum-Schutz für Textnachrichten weiter erhöhen

Stand: 28. Oktober 2026. Planung, keine Änderung an Kryptografie oder Bewertung.

## Ausgangslage

Der aktive Textpfad verwendet die OpenMLS-Suite
`MLS_128_MLKEM768X25519_CHACHA20POLY1305_SHA384_MLDSA44`.
Sie kombiniert hybriden ML-KEM-768/X25519-Schlüsselaustausch,
ML-DSA-44-Signaturen und ChaCha20-Poly1305 mit 256-Bit-Schlüsseln.
Die AES-256-GCM-Speicherverschlüsselung ist eine separate Schutzschicht.

„Mittel“ ist auf der Website eine konservative interne Bewertung der Integration,
kein standardisierter PQ-Sicherheitsgrad und kein Hinweis auf unverschlüsselten
Text. Die dort erwähnte fehlende frische KEM je Anruf ist ein Anrufthema und
darf nicht als unmittelbare Schwäche des Textpfads übernommen werden.
Ein Wechsel von ChaCha20-Poly1305 zu AES-256-GCM allein rechtfertigt kein „Hoch“.

## Priorität 1: Frisches PQ-Schlüsselmaterial und Wiederherstellung qualifizieren

- [ ] Für den tatsächlichen MLS-Pfad nachweisen, wann neue hybride KEM-Geheimnisse
  in den Epochenschlüssel eingehen. Nachrichtenschlüssel-Ratchet und frischen
  asymmetrischen PQ-Schlüsselaustausch ausdrücklich unterscheiden.
- [ ] Vorhandene Erneuerung mit bestätigtem Epochenwechsel prüfen: Ein passiv
  kopierter alter Sitzungszustand darf nach erfolgreicher, frisch gespeister
  Erneuerung keine neuen Textnachrichten entschlüsseln.
- [ ] Anschließend eine optionale automatische, bestätigte Erneuerung planen:
  bei beidseitig verfügbarer P2P-Verbindung oder an geeigneten Grenzen.
  Keine stille einseitige Erneuerung für ungeordnete Offline-Träger.
- [ ] Gleichzeitige Erneuerung, verlorene Bestätigung, Duplikate, alte Epochen,
  verspätete Nachrichten, App-Abbruch und Rücksetzen des Speichers prüfen.
  Keine Ausgabe von Klartext oder ausgehenden Paketen vor sicherem Commit.
- [ ] Keine selbst erfundene PQ-Ratchet oder eigene KEM-Kombination ergänzen.
  Nur einen passenden etablierten, überprüften Protokollpfad übernehmen.

Grenze: Frische Schlüssel allein beheben weder fortgesetzten Gerätezugriff
noch gestohlene Identitätsschlüssel. Dafür bleiben Gerätesicherung und
erneute persönliche Identitätsprüfung bzw. Neukopplung erforderlich.

## Priorität 2: Protokoll und Implementierung belastbar qualifizieren

- [ ] Aktuellen Normierungsstand der im Projekt als Entwurf gekennzeichneten
  MLS-PQ-Suite prüfen; geeignete stabilisierte Upstream-Version evaluieren.
  Keine eigenständige Suite erfinden, um eine stärkere Bezeichnung zu erreichen.
- [ ] Getrennte technische Prüfung von Schlüsselaufbau, PQ-Authentisierung,
  Transkript-/Kontaktbindung, Ratchet, Persistenz und Fehlerpfaden durchführen.
  Umfang, Versionen, Befunde und Grenzen jeder Prüfung ausdrücklich dokumentieren.
- [ ] Parser, manipulierte Pakete, Replay, Kontaktverwechslung, Nonces,
  RNG-Ausfall, Wiederherstellung alter Zustände und Abstürze mit Negativtests
  und geeigneten Fuzz-Tests prüfen. Fehler müssen geschlossen scheitern.
- [ ] Browser↔iPhone und iPhone↔iPhone mit derselben Protokollversion prüfen;
  native Sicherheitsnachweise nicht aus Browser- oder Hosttests ableiten.
- [ ] Geheimnislebensdauer, temporäre Kopien, Protokollierung und native
  Speichergrenzen prüfen. Überschreiben einzelner Puffer ist kein Nachweis
  vollständiger Löschung aller Kopien.

## Priorität 3: Stärkere Parameter nur bei belegtem Bedarf

- [ ] Prüfen, ob ein etabliertes kompatibles Protokollprofil mit höherer
  KEM-/Signatur-Sicherheitskategorie verfügbar und sinnvoll ist.
  Nicht lediglich ML-KEM-1024 oder ML-DSA-87 in die bestehende Suite einsetzen.
- [ ] Paketgröße, QR-Anzahl, Audioübertragungszeit, Laufzeit, Energiebedarf und
  Interoperabilität messen. Größere Schlüssel sind kein Ersatz für richtige
  Authentisierung, frisches Schlüsselmaterial oder zuverlässige Speicherung.

## Abnahme vor einer internen Bewertung „Hoch“

- Bedrohungsmodell und Kriterien für „Hoch“ schriftlich festlegen.
- Die erforderlichen technischen Nachweise und signierten Gerätetests bestehen.
- Keine offenen kritischen/hohen Befunde im bewerteten Textpfad.
- Status und Restgrenzen im Tech-/Trust Center nachvollziehbar veröffentlichen.
- Die Wortwahl bleibt eine begründete interne Bewertung: keine Zertifizierung,
  keine absolute „quantum-proof“-Garantie und kein automatisches Aufwerten.

Die bestehende Bewertung bleibt bis dahin unverändert.
