import ExpoModulesCore
import Foundation
import MultipeerConnectivity
import CryptoKit
import UIKit

public class QyveilNearbyModule: Module {
    private let transport = NearbyMessageTransport()
    public func definition() -> ModuleDefinition {
        Name("QyveilNearby")
        Function("imageTransportVersion") { 1 }
        Events("change")
        OnCreate {
            self.transport.emit = { [weak self] event in self?.sendEvent("change", event) }
        }
        OnDestroy { DispatchQueue.main.async { self.transport.stop() } }
        AsyncFunction("start") { (receiving: Bool) -> String in
            self.transport.start(receiving: receiving)
        }.runOnQueue(.main)
        AsyncFunction("startPairing") { (receiving: Bool) -> String in
            self.transport.start(receiving: receiving, pairing: true)
        }.runOnQueue(.main)
        AsyncFunction("stop") { self.transport.stop() }.runOnQueue(.main)
        AsyncFunction("send") { (peer: String, packet: String, promise: Promise) in
            self.transport.send(peer: peer, packet: packet, promise: promise)
        }.runOnQueue(.main)
    }
}

/** Local, foreground-only ciphertext transport, not peer identity authentication.
 * No plaintext, contact names, private-key export, server, file transfer or persistence.
 * Pairing bundles use a separate discovery service and event, never the message importer.
 * Neither transport mode authenticates peer identity.
 * Receipt means bytes arrived, NOT that MLS import or explicit Read succeeded.
 */
private final class NearbyMessageTransport: NSObject, MCSessionDelegate,
    MCNearbyServiceBrowserDelegate, MCNearbyServiceAdvertiserDelegate {
    var emit: (([String: Any]) -> Void)?
    private var pairing = false
    private var service: String { pairing ? "qyveil-pair" : "qyveil-msg" }
    private var session: MCSession?
    private var browser: MCNearbyServiceBrowser?
    private var advertiser: MCNearbyServiceAdvertiser?
    private var peers: [String: MCPeerID] = [:]
    private var receiving = false
    private var remote: MCPeerID?
    private var outgoing: String?
    private var receipt: Data?
    private var pending: Promise?
    private var consumed = false
    private var expiry: DispatchWorkItem?
    private var sendExpiry: DispatchWorkItem?
    private var background: NSObjectProtocol?

    override init() {
        super.init()
        background = NotificationCenter.default.addObserver(
            forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.stop() }
    }
    deinit { if let background { NotificationCenter.default.removeObserver(background) } }

    func start(receiving: Bool, pairing: Bool = false) -> String {
        stop()
        self.pairing = pairing
        self.receiving = receiving
        let name = "Qyveil-" + String(UUID().uuidString.prefix(6))
        let me = MCPeerID(displayName: name)
        let connection = MCSession(peer: me, securityIdentity: nil, encryptionPreference: .required)
        connection.delegate = self
        session = connection
        if receiving {
            let advertising = MCNearbyServiceAdvertiser(peer: me, discoveryInfo: nil, serviceType: service)
            advertising.delegate = self
            advertiser = advertising
            advertising.startAdvertisingPeer()
        } else {
            let browsing = MCNearbyServiceBrowser(peer: me, serviceType: service)
            browsing.delegate = self
            browser = browsing
            browsing.startBrowsingForPeers()
        }
        let timeout = DispatchWorkItem { [weak self, weak connection] in
            guard let self, let connection, self.session === connection else { return }
            self.fail()
        }
        expiry = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + 180, execute: timeout)
        return name
    }

    func stop() {
        expiry?.cancel(); expiry = nil
        sendExpiry?.cancel(); sendExpiry = nil
        browser?.stopBrowsingForPeers(); browser?.delegate = nil; browser = nil
        advertiser?.stopAdvertisingPeer(); advertiser?.delegate = nil; advertiser = nil
        session?.delegate = nil; session?.disconnect(); session = nil
        pending?.reject("NEARBY_STOPPED", "Nearby transfer stopped.")
        pending = nil; receipt = nil; outgoing = nil; remote = nil
        consumed = false; peers.removeAll()
    }
    private func fail() {
        stop()
        emit?(["kind": "error"])
    }
    private func publishPeers() {
        emit?(["kind": "peers", "peers": peers.map { ["id": $0.key, "name": $0.value.displayName] }])
    }
    // Structural bounds only. Pairing requires a camera-verified fingerprint
    // before the existing engine's Join/Answer/signature/transcript checks.
    private func valid(_ text: String) -> Bool {
        if !pairing && text.contains("\"qyveil-image-v1\"") {
            return (try? QyveilImageWire.parse(text)) != nil
        }
        guard text.utf8.count <= 32768,
              let u = URLComponents(string: text), u.scheme == "cryptlink", u.host == "message",
              u.user == nil, u.password == nil, u.port == nil, u.fragment == nil,
              u.path.isEmpty || u.path == "/",
              let fields = u.queryItems, fields.count == 1, fields[0].name == "packet",
              let raw = fields[0].value, let data = raw.data(using: .utf8),
              let value = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        else { return false }
        guard value["domain"] as? String == "qyveil-messages-mls3",
              value["version"] as? Int == 3 else { return false }
        if pairing {
            guard let role = value["role"] as? String, role == "offer" || role == "answer",
                  let id = value["connection"] as? String, id.count == 32,
                  id.allSatisfy({ "0123456789abcdef".contains($0) }) else { return false }
            return true
        }
        return value["suite"] as? Int == 0x0052
            && value["body"] is String && value["role"] == nil
    }
    private func ack(_ text: String) -> Data {
        let binding = (try? QyveilImageWire.parse(text).packet) ?? text
        let hash = SHA256.hash(data: Data(binding.utf8)).map { String(format: "%02x", $0) }.joined()
        return Data(("QVRECEIVED1:" + hash).utf8)
    }
    func send(peer: String, packet: String, promise: Promise) {
        guard !receiving, pending == nil, let session, let browser, let target = peers[peer],
              valid(packet) else {
            promise.reject("NEARBY_UNAVAILABLE", "Select an available iPhone and an encrypted message.")
            return
        }
        pending = promise; outgoing = packet; receipt = ack(packet); remote = target
        browser.invitePeer(target, to: session, withContext: nil, timeout: 20)
        let timeout = DispatchWorkItem { [weak self, weak session] in
            guard let self, let session, self.session === session, self.pending != nil else { return }
            self.fail()
        }
        sendExpiry = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + 30, execute: timeout)
    }
    func browser(_ browser: MCNearbyServiceBrowser, foundPeer peerID: MCPeerID, withDiscoveryInfo info: [String: String]?) {
        DispatchQueue.main.async {
            guard self.browser === browser, self.peers.count < 12,
                  !self.peers.values.contains(peerID) else { return }
            self.peers[UUID().uuidString] = peerID; self.publishPeers()
        }
    }
    func browser(_ browser: MCNearbyServiceBrowser, lostPeer peerID: MCPeerID) {
        DispatchQueue.main.async {
            guard self.browser === browser else { return }
            self.peers = self.peers.filter { $0.value != peerID }; self.publishPeers()
        }
    }
    func browser(_ browser: MCNearbyServiceBrowser, didNotStartBrowsingForPeers error: Error) {
        DispatchQueue.main.async { if self.browser === browser { self.fail() } }
    }
    func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didNotStartAdvertisingPeer error: Error) {
        DispatchQueue.main.async { if self.advertiser === advertiser { self.fail() } }
    }
    func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didReceiveInvitationFromPeer peerID: MCPeerID,
                    withContext context: Data?, invitationHandler: @escaping (Bool, MCSession?) -> Void) {
        DispatchQueue.main.async {
            guard self.advertiser === advertiser, self.receiving, !self.consumed,
                  self.remote == nil, let session = self.session else { invitationHandler(false, nil); return }
            // The user explicitly opened Receive. Never accept outside that window.
            self.remote = peerID
            invitationHandler(true, session)
        }
    }
    func session(_ session: MCSession, peer peerID: MCPeerID, didChange state: MCSessionState) {
        DispatchQueue.main.async {
            guard self.session === session, self.remote == peerID else { return }
            if state == .connected, !self.receiving, let packet = self.outgoing {
                do {
                    let data = packet.contains("\"qyveil-image-v1\"") ? try QyveilImageWire.binary(packet) : Data(packet.utf8)
                    try session.send(data, toPeers: [peerID], with: .reliable)
                }
                catch { self.fail() }
            } else if state == .notConnected, self.pending != nil || (self.receiving && !self.consumed) {
                self.fail()
            }
        }
    }
    func session(_ session: MCSession, didReceive data: Data, fromPeer peerID: MCPeerID) {
        // Bound untrusted input before handing it to the main queue.
        guard data.count <= QyveilImageWire.maximum + 30000 else { return }
        DispatchQueue.main.async {
            guard self.session === session, self.remote == peerID else { return }
            if !self.receiving {
                guard self.pending != nil, data == self.receipt else { return }
                self.pending?.resolve(nil); self.pending = nil
                self.outgoing = nil; self.receipt = nil; self.sendExpiry?.cancel()
                self.expiry?.cancel()
                self.browser?.stopBrowsingForPeers()
                return
            }
            let decoded = Array(data.prefix(4)) == [0x51, 0x56, 0x49, 0x50]
                ? (try? QyveilImageWire.fromBinary(data))
                : (data.count <= 32768 ? String(data: data, encoding: .utf8) : nil)
            guard !self.consumed, let packet = decoded, self.valid(packet) else { return }
            do { try session.send(self.ack(packet), toPeers: [peerID], with: .reliable) }
            catch { self.fail(); return }
            self.consumed = true
            self.expiry?.cancel()
            self.advertiser?.stopAdvertisingPeer()
            self.emit?(["kind": self.pairing ? "pairing" : "packet", "packet": packet])
        }
    }
    func session(_ session: MCSession, didReceive stream: InputStream, withName name: String, fromPeer peerID: MCPeerID) {
        stream.close()
    }
    func session(_ session: MCSession, didStartReceivingResourceWithName name: String, fromPeer peerID: MCPeerID,
                 with progress: Progress) { progress.cancel() }
    func session(_ session: MCSession, didFinishReceivingResourceWithName name: String, fromPeer peerID: MCPeerID,
                 at localURL: URL?, withError error: Error?) {
        if let localURL { try? FileManager.default.removeItem(at: localURL) }
    }
}
