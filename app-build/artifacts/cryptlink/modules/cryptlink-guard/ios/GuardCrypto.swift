import Foundation
import CryptoKit
import LocalAuthentication
import Security
import UIKit
import Darwin

enum GuardClock {
  private static let scale: Double = {
    var info = mach_timebase_info_data_t()
    mach_timebase_info(&info)
    return Double(info.numer) / Double(info.denom) / 1_000_000_000
  }()
  static var now: TimeInterval { Double(mach_continuous_time()) * scale }
}

enum GuardError: Error { case unavailable, invalid, failed, interrupted }
enum GuardCrypto {
  static let service = "app.cryptlink.strict-history.v1"
  static func validateID(_ id: String) throws {
    guard id.range(of: "^[A-Za-z0-9_.-]{1,120}$", options: .regularExpression) != nil else { throw GuardError.invalid }
  }
  static func available() -> Bool {
    let context = LAContext()
    defer { context.invalidate() }
    return context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
  }
  static func seal(_ payload: String, id: String) throws -> String {
    try validateID(id)
    guard available(), payload.utf8.count <= 65536 else { throw GuardError.unavailable }
    var rawKey = Data(count: 32)
    guard rawKey.withUnsafeMutableBytes({ SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!) }) == errSecSuccess else { throw GuardError.failed }
    defer { rawKey.resetBytes(in: 0..<rawKey.count) }
    guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .biometryCurrentSet, nil) else { throw GuardError.unavailable }
    let item: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
      kSecAttrAccount as String: id, kSecValueData as String: rawKey,
      kSecAttrAccessControl as String: access, kSecAttrSynchronizable as String: false
    ]
    guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw GuardError.failed }
    do {
      var plain = Data(payload.utf8)
      defer { plain.resetBytes(in: 0..<plain.count) }
      let box = try AES.GCM.seal(plain, using: SymmetricKey(data: rawKey), authenticating: Data(("CryptLink/history/v1/" + id).utf8))
      let record: [String: Any] = ["v": 1, "platform": "ios", "id": id, "cipher": box.combined!.base64EncodedString()]
      return String(data: try JSONSerialization.data(withJSONObject: record), encoding: .utf8)!
    } catch { try? remove(id); throw GuardError.failed }
  }
  static func remove(_ id: String) throws {
    try validateID(id)
    let status = SecItemDelete([kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: id] as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw GuardError.failed }
  }
  static func clearKeys() throws {
    let status = SecItemDelete([kSecClass: kSecClassGenericPassword, kSecAttrService: service] as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw GuardError.failed }
  }
  // The actual key read is protected by the Keychain access control, not by a JS flag.
  static func open(_ raw: String, context: LAContext) throws -> String {
    guard available(), let data = raw.data(using: .utf8),
      let record = try JSONSerialization.jsonObject(with: data) as? [String: Any],
      record["v"] as? Int == 1, record["platform"] as? String == "ios",
      let id = record["id"] as? String, let encoded = record["cipher"] as? String,
      let cipher = Data(base64Encoded: encoded) else { throw GuardError.invalid }
    try validateID(id)
    context.localizedFallbackTitle = ""
    context.touchIDAuthenticationAllowableReuseDuration = 0
    var result: CFTypeRef?
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
      kSecAttrAccount as String: id, kSecReturnData as String: true,
      kSecUseAuthenticationContext as String: context,
      kSecUseOperationPrompt as String: "Diese Nachricht für maximal 15 Sekunden öffnen"
    ]
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
      var key = result as? Data else { throw GuardError.failed }
    defer { key.resetBytes(in: 0..<key.count); result = nil }
    var plain = try AES.GCM.open(AES.GCM.SealedBox(combined: cipher), using: SymmetricKey(data: key), authenticating: Data(("CryptLink/history/v1/" + id).utf8))
    defer { plain.resetBytes(in: 0..<plain.count) }
    guard let payload = String(data: plain, encoding: .utf8) else { throw GuardError.invalid }
    return payload
  }
}

// Main-thread coordinator: one operation/view, fresh context for every protected read.
enum GuardSession {
  static weak var view: CryptLinkGuardView?
  static var token: String?
  static var busy = false
  static var context: LAContext?
  static var grantTime: TimeInterval = 0
  static var observers: [NSObjectProtocol] = []
  static func install() {
    guard observers.isEmpty else { return }
    let center = NotificationCenter.default
    observers.append(center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { _ in
      hideVisible()
      if !busy { cancel() } // revoke a pending display, but do not mistake the system biometric prompt for an unlocked message
    })
    observers.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in cancel() })
    observers.append(center.addObserver(forName: UIScreen.capturedDidChangeNotification, object: nil, queue: .main) { _ in
      if UIScreen.main.isCaptured { cancel() }
    })
  }
  static func hideVisible() { view?.conceal() }
  static func discard(_ nonce: String) { if token == nonce { cancel() } }
  static func cancel() {
    token = nil; busy = false
    context?.invalidate(); context = nil
    view?.conceal(); view = nil
  }
  static func authenticate(_ record: String, owner: CryptLinkGuardView?, completion: @escaping (Result<(String, String), Error>) -> Void) {
    install()
    guard !busy, UIApplication.shared.applicationState == .active, !UIScreen.main.isCaptured else {
      completion(.failure(GuardError.interrupted)); return
    }
    cancel()
    let nonce = UUID().uuidString
    let auth = LAContext()
    busy = true; token = nonce; context = auth; view = owner
    DispatchQueue.global(qos: .userInitiated).async {
      let result = Result { try GuardCrypto.open(record, context: auth) }
      DispatchQueue.main.async {
        auth.invalidate()
        guard token == nonce else { completion(.failure(GuardError.interrupted)); return }
        context = nil; busy = false
        guard UIApplication.shared.applicationState == .active, !UIScreen.main.isCaptured else {
          cancel(); completion(.failure(GuardError.interrupted)); return
        }
        switch result {
        case .success(let payload): grantTime = GuardClock.now; completion(.success((payload, nonce)))
        case .failure: cancel(); completion(.failure(GuardError.failed))
        }
      }
    }
  }
  static func present(_ nonce: String, text: String) -> Bool {
    guard token == nonce, let owner = view, !busy,
      UIApplication.shared.applicationState == .active, !UIScreen.main.isCaptured,
      GuardClock.now - grantTime <= 10,
      text.unicodeScalars.count <= 1000, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      if token == nonce { cancel() }; return false
    }
    token = nil // one-shot display grant; never reusable for another message
    owner.reveal(text)
    return true
  }
  static func grantValid(_ nonce: String, messageID: String) -> Bool {
    token == nonce && view?.messageID == messageID && !busy &&
      UIApplication.shared.applicationState == .active && !UIScreen.main.isCaptured &&
      GuardClock.now - grantTime <= 10
  }
}