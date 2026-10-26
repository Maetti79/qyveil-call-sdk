import Foundation
import CryptoKit

// Ciphertext only. Neither this transport parser nor the locked inbox sees keys.
enum QyveilImageWire {
    static let maximum = 1_048_592
    static let wrapperMaximum = 1_450_000
    static func b64(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    static func decode(_ text: String) throws -> Data {
        guard text.count <= 1_398_123,
              let data = Data(base64Encoded: text.replacingOccurrences(of: "-", with: "+")
                .replacingOccurrences(of: "_", with: "/") + String(repeating: "=", count: (4 - text.count % 4) % 4)),
              b64(data) == text else { throw TransportFailure.invalid }
        return data
    }
    static func inner(_ packet: String) throws -> String {
        guard packet.utf8.count <= 24576,
              let object = try JSONSerialization.jsonObject(with: Data(packet.utf8)) as? [String: Any],
              Set(object.keys) == Set(["body", "connection", "domain", "suite", "version"]),
              object["domain"] as? String == "qyveil-messages-mls3", object["version"] as? Int == 3,
              object["suite"] as? Int == 82,
              let connection = object["connection"] as? String,
              connection.range(of: "^[a-f0-9]{32}$", options: .regularExpression) != nil,
              let body = object["body"] as? String, body.count <= 22528, !body.isEmpty,
              body.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil
        else { throw TransportFailure.invalid }
        return connection
    }
    static func wrap(packet: String, digest: String, image: Data) throws -> String {
        let connection = try inner(packet)
        guard image.count >= 16, image.count <= maximum,
              b64(Data(SHA384.hash(data: image))) == digest else { throw TransportFailure.invalid }
        let data = try JSONSerialization.data(withJSONObject: [
            "kind": "qyveil-image-v1", "connection": connection, "packet": packet,
            "digest": digest, "image": b64(image)
        ], options: [.sortedKeys, .withoutEscapingSlashes])
        guard let text = String(data: data, encoding: .utf8) else { throw TransportFailure.invalid }
        return text
    }
    static func parse(_ raw: String) throws -> (packet: String, digest: String, image: Data, connection: String) {
        guard raw.utf8.count <= wrapperMaximum,
              let object = try JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
              Set(object.keys) == Set(["kind", "connection", "packet", "digest", "image"]),
              object["kind"] as? String == "qyveil-image-v1",
              let packet = object["packet"] as? String, let digest = object["digest"] as? String,
              let encoded = object["image"] as? String else { throw TransportFailure.invalid }
        let connection = try inner(packet)
        guard object["connection"] as? String == connection else { throw TransportFailure.invalid }
        let image = try decode(encoded)
        _ = try wrap(packet: packet, digest: digest, image: image)
        return (packet, digest, image, connection)
    }
    // Local reliable MultipeerConnectivity transfers carry raw bytes, not base64.
    static func binary(_ raw: String) throws -> Data {
        let value = try parse(raw)
        let header = try JSONSerialization.data(withJSONObject: ["packet": value.packet, "digest": value.digest])
        var out = Data([0x51, 0x56, 0x49, 0x50])
        var size = UInt32(header.count).bigEndian
        withUnsafeBytes(of: &size) { out.append(contentsOf: $0) }
        out.append(header); out.append(value.image)
        return out
    }
    static func fromBinary(_ data: Data) throws -> String {
        guard data.count >= 9, data.count <= maximum + 30000,
              Array(data.prefix(4)) == [0x51, 0x56, 0x49, 0x50] else { throw TransportFailure.invalid }
        let length = data[4..<8].reduce(0) { ($0 << 8) | Int($1) }
        guard length <= 30000, length > 0, data.count > 8 + length,
              let header = try JSONSerialization.jsonObject(with: data.subdata(in: 8..<(8 + length))) as? [String: Any],
              let packet = header["packet"] as? String, let digest = header["digest"] as? String
        else { throw TransportFailure.invalid }
        return try wrap(packet: packet, digest: digest, image: data.subdata(in: (8 + length)..<data.count))
    }
}

final class QyveilImageBlocks {
    let size: Int
    let until = Date().addingTimeInterval(45)
    private var blocks: [Int: Data] = [:]
    init(size: Int) throws {
        guard size >= 16, size <= QyveilImageWire.maximum else { throw TransportFailure.invalid }
        self.size = size
    }
    func accept(_ frame: Data) throws -> Data? {
        guard Date() < until, frame.count >= 13, frame.count <= 16396,
              Array(frame.prefix(4)) == [0x51, 0x56, 0x49, 0x31] else { throw TransportFailure.invalid }
        let total = frame[4..<8].reduce(0) { ($0 << 8) | Int($1) }
        let index = frame[8..<12].reduce(0) { ($0 << 8) | Int($1) }
        guard total == size, index < (size + 16383) / 16384,
              frame.count - 12 == min(16384, size - index * 16384) else { throw TransportFailure.invalid }
        let bytes = frame.subdata(in: 12..<frame.count)
        if let previous = blocks[index], previous != bytes { throw TransportFailure.invalid }
        blocks[index] = bytes
        guard blocks.count == (size + 16383) / 16384 else { return nil }
        var image = Data(capacity: size)
        for i in 0..<blocks.count { image.append(blocks[i]!) }
        blocks.removeAll()
        return image
    }
}
