import ExpoModulesCore
import Foundation
import CoreFoundation
import CryptoKit
import SQLite3

/// Ciphertext storage only. Does not import the Rust vault, PIN or read APIs.
/// A future authenticated transport must call enqueue only after authorisation.
/// Successful enqueue means durable local storage, NOT authenticated MLS plaintext.
final class CiphertextInbox {
    static let shared = CiphertextInbox()
    private let queue = DispatchQueue(label: "app.qyveil.ciphertext-inbox")
    private let maximum = 512
    private let perContact = 128
    private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    private func failure() -> NSError {
        NSError(domain: "QyveilTransportInbox", code: 1,
                userInfo: [NSLocalizedDescriptionKey: "Encrypted inbox unavailable or full. Retry later."])
    }
    private func execute(_ db: OpaquePointer, _ sql: String) throws {
        guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw failure() }
    }
    private func prepare(_ db: OpaquePointer, _ sql: String) throws -> OpaquePointer {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK, let statement else { throw failure() }
        return statement
    }
    private func bind(_ statement: OpaquePointer, _ index: Int32, _ text: String) throws {
        guard sqlite3_bind_text(statement, index, text, -1, transient) == SQLITE_OK else { throw failure() }
    }
    private func open<T>(_ work: (OpaquePointer) throws -> T) throws -> T {
        let files = FileManager.default
        var folder = try files.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                   appropriateFor: nil, create: true).appendingPathComponent("QyveilCiphertextInbox", isDirectory: true)
        try files.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [
            .protectionKey: FileProtectionType.completeUntilFirstUserAuthentication
        ])
        var attributes = URLResourceValues()
        attributes.isExcludedFromBackup = true
        try folder.setResourceValues(attributes)
        let file = folder.appendingPathComponent("inbox.sqlite")
        var handle: OpaquePointer?
        guard sqlite3_open_v2(file.path, &handle, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nil) == SQLITE_OK,
              let db = handle else {
            if let handle { sqlite3_close(handle) }
            throw failure()
        }
        defer { sqlite3_close(db) }
        sqlite3_busy_timeout(db, 2000)
        // Ciphertext is already MLS encrypted. This protection intentionally
        // permits storage after the first device unlock, never vault access.
        try files.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: file.path)
        // DELETE journal, rather than WAL: no independently backed-up sidecars.
        try execute(db, "PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA fullfsync=ON; PRAGMA secure_delete=ON;")
        try execute(db, """
            CREATE TABLE IF NOT EXISTS packets (
              id TEXT PRIMARY KEY NOT NULL, connection TEXT NOT NULL,
              packet TEXT NOT NULL, received_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS packets_connection ON packets(connection);
            CREATE TABLE IF NOT EXISTS transport_authorizations(connection TEXT PRIMARY KEY NOT NULL, token TEXT NOT NULL);
            """)
        return try work(db)
    }
    private func read(_ statement: OpaquePointer) throws -> [String: Any] {
        guard let id = sqlite3_column_text(statement, 0),
              let connection = sqlite3_column_text(statement, 1),
              let packet = sqlite3_column_text(statement, 2) else { throw failure() }
        return ["id": String(cString: id), "connection": String(cString: connection),
                "packet": String(cString: packet), "receivedAt": sqlite3_column_int64(statement, 3)]
    }
    private func canonical(_ raw: String) throws -> (String, String) {
        if raw.utf8.count <= QyveilImageWire.wrapperMaximum && raw.contains("\"qyveil-image-v1\"") {
            return (raw, try QyveilImageWire.parse(raw).connection)
        }
        guard raw.utf8.count <= 24576, let data = raw.data(using: .utf8),
              let value = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              Set(value.keys) == Set(["domain", "version", "suite", "connection", "body"]),
              value["domain"] as? String == "qyveil-messages-mls3",
              let version = value["version"] as? NSNumber, CFGetTypeID(version) != CFBooleanGetTypeID(), version.doubleValue == 3,
              let suite = value["suite"] as? NSNumber, CFGetTypeID(suite) != CFBooleanGetTypeID(), suite.doubleValue == 82,
              let connection = value["connection"] as? String, connection.utf8.count == 32,
              connection.range(of: "^[a-f0-9]{32}$", options: .regularExpression) != nil,
              let body = value["body"] as? String, !body.isEmpty, body.count <= 22528,
              body.range(of: "[^A-Za-z0-9_-]", options: .regularExpression) == nil,
              body.count % 4 != 1 else { throw failure() }
        // Preserve bytes for the engine's authoritative strict decoder.
        return (raw, connection)
    }
    func enqueue(_ raw: String, token: String? = nil) throws -> [String: Any] {
        try queue.sync {
            let (packet, connection) = try canonical(raw)
            let id = SHA256.hash(data: Data(packet.utf8)).map { String(format: "%02x", $0) }.joined()
            return try open { db in
                try execute(db, "BEGIN IMMEDIATE")
                var committed = false
                defer { if !committed { try? execute(db, "ROLLBACK") } }
                if let token {
                    let auth = try prepare(db, "SELECT token FROM transport_authorizations WHERE connection=?")
                    defer { sqlite3_finalize(auth) }
                    try bind(auth, 1, connection)
                    guard sqlite3_step(auth) == SQLITE_ROW, let saved = sqlite3_column_text(auth, 0),
                          String(cString: saved) == token else { throw failure() }
                }
                let lookup = try prepare(db, "SELECT id,connection,packet,received_at FROM packets WHERE id=?")
                defer { sqlite3_finalize(lookup) }
                try bind(lookup, 1, id)
                let step = sqlite3_step(lookup)
                if step == SQLITE_ROW {
                    let row = try read(lookup)
                    try execute(db, "COMMIT"); committed = true
                    return row // Preserve the FIRST receive time on duplicates.
                }
                guard step == SQLITE_DONE else { throw failure() }
                let count = try prepare(db, "SELECT COUNT(*),COALESCE(SUM(CASE WHEN connection=? THEN 1 ELSE 0 END),0),COALESCE(SUM(length(packet)),0) FROM packets")
                defer { sqlite3_finalize(count) }
                try bind(count, 1, connection)
                guard sqlite3_step(count) == SQLITE_ROW,
                      Int(sqlite3_column_int(count, 0)) < maximum,
                      Int(sqlite3_column_int(count, 1)) < perContact,
                      Int(sqlite3_column_int64(count, 2)) + packet.utf8.count <= 32 * 1024 * 1024 else { throw failure() }
                let receivedAt = Int64(Date().timeIntervalSince1970 * 1000)
                let insert = try prepare(db, "INSERT INTO packets(id,connection,packet,received_at) VALUES(?,?,?,?)")
                defer { sqlite3_finalize(insert) }
                try bind(insert, 1, id); try bind(insert, 2, connection); try bind(insert, 3, packet)
                guard sqlite3_bind_int64(insert, 4, receivedAt) == SQLITE_OK,
                      sqlite3_step(insert) == SQLITE_DONE else { throw failure() }
                try execute(db, "COMMIT"); committed = true
                return ["id": id, "connection": connection, "packet": packet, "receivedAt": receivedAt]
            }
        }
    }
    func list() throws -> [[String: Any]] {
        try queue.sync {
            try open { db in
                let statement = try prepare(db, "SELECT id,connection,packet,received_at FROM packets ORDER BY received_at,id LIMIT 512")
                defer { sqlite3_finalize(statement) }
                var rows: [[String: Any]] = []
                while true {
                    let result = sqlite3_step(statement)
                    if result == SQLITE_DONE { break }
                    guard result == SQLITE_ROW else { throw failure() }
                    rows.append(try read(statement))
                }
                return rows
            }
        }
    }
    func remove(_ id: String) throws {
        guard id.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else { throw failure() }
        try queue.sync {
            try open { db in
                let statement = try prepare(db, "DELETE FROM packets WHERE id=?")
                defer { sqlite3_finalize(statement) }
                try bind(statement, 1, id)
                guard sqlite3_step(statement) == SQLITE_DONE else { throw failure() }
            }
        }
    }
    func clear(_ connection: String?) throws {
        try queue.sync {
            try open { db in
                try execute(db, "BEGIN IMMEDIATE")
                var committed = false
                defer { if !committed { try? execute(db, "ROLLBACK") } }
                if let connection {
                    let auth = try prepare(db, "DELETE FROM transport_authorizations WHERE connection=?")
                    defer { sqlite3_finalize(auth) }
                    try bind(auth, 1, connection)
                    guard sqlite3_step(auth) == SQLITE_DONE else { throw failure() }
                    let statement = try prepare(db, "DELETE FROM packets WHERE connection=?")
                    defer { sqlite3_finalize(statement) }
                    try bind(statement, 1, connection)
                    guard sqlite3_step(statement) == SQLITE_DONE else { throw failure() }
                } else { try execute(db, "DELETE FROM packets; DELETE FROM transport_authorizations") }
                try execute(db, "COMMIT"); committed = true
            }
        }
    }
    func grant(_ connection: String, _ token: String) throws {
        guard connection.range(of: "^[a-f0-9]{32}$", options: .regularExpression) != nil,
              token.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else { throw failure() }
        try queue.sync {
            try open { db in
                let statement = try prepare(db, "INSERT INTO transport_authorizations VALUES(?,?) ON CONFLICT(connection) DO UPDATE SET token=excluded.token")
                defer { sqlite3_finalize(statement) }
                try bind(statement, 1, connection); try bind(statement, 2, token)
                guard sqlite3_step(statement) == SQLITE_DONE else { throw failure() }
            }
        }
    }
    func revoke(_ connection: String) throws {
        try queue.sync {
            try open { db in
                let statement = try prepare(db, "DELETE FROM transport_authorizations WHERE connection=?")
                defer { sqlite3_finalize(statement) }
                try bind(statement, 1, connection)
                guard sqlite3_step(statement) == SQLITE_DONE else { throw failure() }
            }
        }
    }
}

public class QyveilTransportInboxModule: Module {
    public func definition() -> ModuleDefinition {
        Name("QyveilTransportInbox")
        Function("inboxVersion") { 1 }
        Function("transportInboxVersion") { 1 }
        AsyncFunction("inboxEnqueue") { (packet: String) -> [String: Any] in try CiphertextInbox.shared.enqueue(packet) }
        AsyncFunction("inboxList") { () -> [[String: Any]] in try CiphertextInbox.shared.list() }
        AsyncFunction("inboxRemove") { (id: String) in try CiphertextInbox.shared.remove(id) }
        AsyncFunction("inboxClear") { (connection: String?) in try CiphertextInbox.shared.clear(connection) }
        AsyncFunction("inboxGrant") { (connection: String, token: String) in try CiphertextInbox.shared.grant(connection, token) }
        AsyncFunction("inboxRevoke") { (connection: String) in try CiphertextInbox.shared.revoke(connection) }
        AsyncFunction("inboxReceive") { (packet: String, token: String) -> [String: Any] in try CiphertextInbox.shared.enqueue(packet, token: token) }
    }
}
