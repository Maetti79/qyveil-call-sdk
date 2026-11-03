import Foundation
import WebRTC

/// Data-only native implementation of peer-session.ts. The only packet sink is
/// the guarded ciphertext inbox. There is deliberately no PIN/import/read API.
@MainActor
final class NativeTransportPeer: NSObject {
    private static let factory: RTCPeerConnectionFactory = {
        // Background launch must not rely on React's WebRTCModule initializer.
        RTCInitializeSSL()
        return RTCPeerConnectionFactory()
    }()
    let contact: NativeTransportContact
    let transfer: NativeTransportSession
    private let api: NativeTransportNetwork
    private let challenge: String
    private var remoteChallenge = ""
    private var started = false
    private(set) var closed = false
    private var localSent = false
    private var seen = Set<String>()
    private var candidates: [RTCIceCandidate] = []
    private var pc: RTCPeerConnection?
    private var channel: RTCDataChannel?
    private var socket: URLSessionWebSocketTask?
    private var hello: Task<Void, Never>?
    private var packets = 0
    private var imageTransfer: (blocks: QyveilImageBlocks, packet: String, digest: String, id: String)?
    var didCommit: (() -> Void)?
    var outgoingPacket: String?
    var didStoreOutgoing: (() -> Void)?
    private var outgoingID: String?
    private let live: () -> Bool

    init(contact: NativeTransportContact, transfer: NativeTransportSession,
         api: NativeTransportNetwork, live: @escaping () -> Bool) throws {
        self.contact = contact; self.transfer = transfer; self.api = api; self.live = live
        challenge = try TransportWire.encode(TransportWire.random(24))
        super.init()
        let config = RTCConfiguration()
        config.sdpSemantics = .unifiedPlan; config.bundlePolicy = .maxBundle
        config.iceServers = transfer.ice.map {
            RTCIceServer(urlStrings: $0["urls"] as! [String],
                username: $0["username"] as? String, credential: $0["credential"] as? String)
        }
        pc = Self.factory.peerConnection(with: config,
            constraints: RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil), delegate: self)
        guard pc != nil else { throw TransportFailure.unavailable }
    }
    private func active() throws {
        try api.active()
        guard !closed, live(), Date().timeIntervalSince1970 * 1000 < transfer.expiresAt,
              let current = try NativeTransportState.load().contacts[contact.connection],
              current.enabled, current.guard == contact.guard, current.key == contact.key,
              current.remote?.address == contact.remote?.address else { throw TransportFailure.stopped }
    }
    func close() {
        if closed { return }
        closed = true; hello?.cancel()
        imageTransfer = nil
        socket?.cancel(with: .goingAway, reason: nil); socket = nil
        channel?.delegate = nil; channel?.close(); channel = nil
        pc?.delegate = nil; pc?.close(); pc = nil
        api.stop()
    }
    private func sendJSON(_ value: [String: Any]) async throws {
        try active()
        guard let socket else { throw TransportFailure.stopped }
        let text = String(decoding: try TransportWire.json(value), as: UTF8.self)
        guard text.utf8.count <= 16384 else { throw TransportFailure.invalid }
        try await socket.send(.string(text))
    }
    private func receiveJSON() async throws -> [String: Any] {
        try active()
        guard let socket else { throw TransportFailure.stopped }
        let message = try await socket.receive()
        try active()
        guard case .string(let text) = message, text.utf8.count <= 16384 else { throw TransportFailure.invalid }
        return try TransportWire.object(Data(text.utf8))
    }
    private func signal(_ value: [String: Any]) async throws {
        let payload = try contact.seal(value, purpose: "signal:\(transfer.id)")
        try await sendJSON(["kind": "signal", "session": transfer.id, "payload": payload])
    }
    private func value(_ kind: String) -> [String: Any] {
        ["kind": kind, "from": challenge, "sender": contact.local.address, "recipient": contact.remote!.address]
    }
    func run() async throws {
        defer { close() }
        socket = try api.socket()
        let first = try await receiveJSON()
        guard first["kind"] as? String == "challenge", let raw = first["challenge"] as? String,
              try TransportWire.decode(raw).count == 32 else { throw TransportFailure.invalid }
        let proof = try api.proof("WSS", TransportWire.prefix + "/signaling", raw)
        try await sendJSON(["kind": "authenticate", "proof": proof])
        let result = try await receiveJSON()
        guard result["kind"] as? String == "authenticated" else { throw TransportFailure.invalid }
        try await api.update(transfer.id, "ready")
        hello = Task { [weak self] in
            do {
                while let self, !Task.isCancelled {
                    try await self.signal(self.value("hello"))
                    try await Task.sleep(nanoseconds: 1_000_000_000)
                }
            } catch { self?.close() }
        }
        while !closed {
            let frame = try await receiveJSON()
            guard frame["kind"] as? String == "signal", frame["session"] as? String == transfer.id,
                  frame["from"] as? String == transfer.peer,
                  let payload = frame["payload"] as? String, payload.utf8.count <= 14000 else { throw TransportFailure.invalid }
            if seen.contains(payload) { continue }
            guard seen.count < 256 else { throw TransportFailure.invalid }
            let decoded = try contact.open(payload, purpose: "signal:\(transfer.id)")
            seen.insert(payload)
            try await receiveSignal(decoded)
        }
    }
    private func receiveSignal(_ value: [String: Any]) async throws {
        try active()
        guard let pc, let from = value["from"] as? String,
              TransportWire.matches(from, "^[A-Za-z0-9_-]{32}$"),
              value["sender"] as? String == contact.remote!.address,
              value["recipient"] as? String == contact.local.address else { throw TransportFailure.invalid }
        let offerer = contact.local.address < contact.remote!.address
        if value["kind"] as? String == "hello" {
            guard remoteChallenge.isEmpty || remoteChallenge == from else { throw TransportFailure.invalid }
            remoteChallenge = from
            if !started && offerer {
                try await signal(self.value("hello")); started = true
                let config = RTCDataChannelConfiguration(); config.isOrdered = true
                guard let dc = pc.dataChannel(forLabel: "qyveil-ciphertext-v1", configuration: config) else { throw TransportFailure.unavailable }
                try attach(dc)
                try await local(offer: true)
            }
            return
        }
        guard from == remoteChallenge, value["to"] as? String == challenge else { throw TransportFailure.invalid }
        if value["kind"] as? String == "candidate" {
            guard pc.remoteDescription != nil, let data = value["candidate"] as? [String: Any],
                  let candidate = data["candidate"] as? String, candidate.utf8.count <= 2048,
                  let index = data["sdpMLineIndex"] as? Int32, index >= 0 else { throw TransportFailure.invalid }
            let ice = RTCIceCandidate(sdp: candidate, sdpMLineIndex: index, sdpMid: data["sdpMid"] as? String)
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                pc.add(ice) { error in
                    if let error { continuation.resume(throwing: error) } else { continuation.resume() }
                }
            }
            return
        }
        guard let sdp = value["sdp"] as? String,
              value["fingerprints"] as? [String] == (try TransportWire.fingerprints(sdp)) else { throw TransportFailure.invalid }
        let isOffer = value["kind"] as? String == "offer"
        guard (isOffer && !offerer && !started)
                || (value["kind"] as? String == "answer" && offerer && pc.signalingState == .haveLocalOffer)
        else { throw TransportFailure.invalid }
        started = true
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            pc.setRemoteDescription(RTCSessionDescription(type: isOffer ? .offer : .answer, sdp: sdp)) { error in
                if let error { continuation.resume(throwing: error) } else { continuation.resume() }
            }
        }
        try active()
        if isOffer { try await local(offer: false) }
    }
    private func local(offer: Bool) async throws {
        guard let pc else { throw TransportFailure.stopped }
        let description: RTCSessionDescription = try await withCheckedThrowingContinuation { continuation in
            let completion: (RTCSessionDescription?, Error?) -> Void = { sdp, error in
                if let error { continuation.resume(throwing: error) }
                else if let sdp { continuation.resume(returning: sdp) }
                else { continuation.resume(throwing: TransportFailure.unavailable) }
            }
            let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
            if offer { pc.offer(for: constraints, completionHandler: completion) }
            else { pc.answer(for: constraints, completionHandler: completion) }
        }
        try active()
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            pc.setLocalDescription(description) { error in
                if let error { continuation.resume(throwing: error) } else { continuation.resume() }
            }
        }
        var payload = value(offer ? "offer" : "answer")
        payload["to"] = remoteChallenge; payload["sdp"] = description.sdp
        payload["fingerprints"] = try TransportWire.fingerprints(description.sdp)
        try await signal(payload); localSent = true
        for ice in candidates { try await sendCandidate(ice) }
        candidates.removeAll()
    }
    private func sendCandidate(_ candidate: RTCIceCandidate) async throws {
        var payload = value("candidate")
        payload["to"] = remoteChallenge
        payload["candidate"] = ["candidate": candidate.sdp, "sdpMLineIndex": candidate.sdpMLineIndex,
                                "sdpMid": candidate.sdpMid as Any? ?? NSNull()]
        try await signal(payload)
    }
    private func attach(_ dc: RTCDataChannel) throws {
        guard channel == nil, dc.label == "qyveil-ciphertext-v1", dc.isOrdered,
              !dc.isNegotiated, dc.maxRetransmits == UInt16.max, dc.maxPacketLifeTime == UInt16.max else {
            dc.close(); throw TransportFailure.invalid
        }
        channel = dc; dc.delegate = self
    }
    private func packet(_ buffer: RTCDataBuffer, channel dc: RTCDataChannel) throws {
        try active()
        if buffer.isBinary {
            guard channel === dc, let image = imageTransfer else { throw TransportFailure.invalid }
            if let bytes = try image.blocks.accept(buffer.data) {
                imageTransfer = nil
                let raw = try QyveilImageWire.wrap(packet: image.packet, digest: image.digest, image: bytes)
                _ = try CiphertextInbox.shared.enqueue(raw, token: contact.guard)
                packets += 1; didCommit?()
                try active()
                let ack = try TransportWire.json(["kind": "stored", "id": image.id, "session": transfer.id,
                    "from": challenge, "to": remoteChallenge])
                guard dc.sendData(RTCDataBuffer(data: ack, isBinary: false)) else { throw TransportFailure.unavailable }
            }
            return
        }
        guard channel === dc, !buffer.isBinary, buffer.data.count <= 30000,
              let text = String(data: buffer.data, encoding: .utf8) else { throw TransportFailure.invalid }
        let frame = try TransportWire.object(Data(text.utf8))
        guard !remoteChallenge.isEmpty, frame["session"] as? String == transfer.id,
              frame["from"] as? String == remoteChallenge, frame["to"] as? String == challenge else { throw TransportFailure.invalid }
        // Receive-only native window: no vault/outbox access is authorized.
        if frame["kind"] as? String == "stored" {
            if let outgoingID, frame["id"] as? String == outgoingID {
                didStoreOutgoing?()
                close()
            }
            return
        }
        if frame["kind"] as? String == "image-start" {
            guard imageTransfer == nil, packets < 32, let packet = frame["packet"] as? String,
                  try QyveilImageWire.inner(packet) == contact.connection,
                  let digest = frame["digest"] as? String, digest.count == 64,
                  let id = frame["id"] as? String, id == TransportWire.hash(Data(packet.utf8)),
                  let size = frame["size"] as? Int else { throw TransportFailure.invalid }
            imageTransfer = (try QyveilImageBlocks(size: size), packet, digest, id)
            return
        }
        guard packets < 128, frame["kind"] as? String == "packet", let raw = frame["packet"] as? String,
              raw.utf8.count <= 24576, let id = frame["id"] as? String,
              TransportWire.hash(Data(raw.utf8)) == id,
              try TransportWire.object(Data(raw.utf8))["connection"] as? String == contact.connection
        else { throw TransportFailure.invalid }
        // The consent token is checked IN the SQLite transaction. COMMIT/FULL
        // must succeed before any receipt bytes are sent on the DTLS channel.
        _ = try CiphertextInbox.shared.enqueue(raw, token: contact.guard)
        packets += 1; didCommit?()
        try active()
        let ack = try TransportWire.json(["kind": "stored", "id": id, "session": transfer.id,
                                         "from": challenge, "to": remoteChallenge])
        guard dc.readyState == .open, dc.bufferedAmount <= 65536,
              dc.sendData(RTCDataBuffer(data: ack, isBinary: false)) else { throw TransportFailure.unavailable }
    }
}

extension NativeTransportPeer: RTCPeerConnectionDelegate, RTCDataChannelDelegate {
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    nonisolated func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {
        // A handover retires the old ICE path; a later receive window obtains
        // a new authenticated session. Never acknowledge an unusable channel.
        if newState == .disconnected || newState == .failed || newState == .closed {
            Task { @MainActor in self.close() }
        }
    }
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {
        Task { @MainActor in
            do {
                try self.active()
                if self.localSent { try await self.sendCandidate(candidate) }
                else if self.candidates.count < 32 { self.candidates.append(candidate) }
                else { throw TransportFailure.invalid }
            } catch { self.close() }
        }
    }
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {
        Task { @MainActor in
            do { try self.active(); try self.attach(dataChannel) } catch { dataChannel.close(); self.close() }
        }
    }
    nonisolated func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {
        Task { @MainActor in
            if dataChannel.readyState == .closed { self.close() }
            if dataChannel.readyState == .open && self.remoteChallenge.isEmpty { self.close() }
            if dataChannel.readyState == .open, let packet = self.outgoingPacket, self.outgoingID == nil {
                do {
                    try self.active()
                    guard self.channel === dataChannel, packet.utf8.count <= 24576,
                          try TransportWire.object(Data(packet.utf8))["connection"] as? String == self.contact.connection
                    else { throw TransportFailure.invalid }
                    let id = TransportWire.hash(Data(packet.utf8))
                    self.outgoingID = id
                    let frame = try TransportWire.json(["kind": "packet", "id": id, "packet": packet,
                        "session": self.transfer.id, "from": self.challenge, "to": self.remoteChallenge])
                    guard dataChannel.sendData(RTCDataBuffer(data: frame, isBinary: false)) else { throw TransportFailure.unavailable }
                } catch { self.close() }
            }
        }
    }
    nonisolated func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
        Task { @MainActor in
            do { try self.packet(buffer, channel: dataChannel) } catch { self.close() }
        }
    }
}
