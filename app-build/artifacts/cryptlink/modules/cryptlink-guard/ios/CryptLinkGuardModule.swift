import ExpoModulesCore
import Foundation

public final class CryptLinkGuardModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CryptLinkGuard")
    Function("available") { GuardCrypto.available() }
    AsyncFunction("seal") { (payload: String, id: String) -> String in try GuardCrypto.seal(payload, id: id) }
    AsyncFunction("remove") { (id: String) in try GuardCrypto.remove(id) }
    AsyncFunction("clearKeys") { try GuardCrypto.clearKeys() }
    AsyncFunction("authenticate") { (record: String, promise: Promise) in
      DispatchQueue.main.async {
        GuardSession.authenticate(record, owner: nil) { result in
          switch result {
          case .success(let (payload, token)): promise.resolve(["payload": payload, "token": token])
          case .failure: promise.reject("AUTH_DENIED", "Biometrisch geschützter Schlüsselzugriff wurde nicht freigegeben.")
          }
        }
      }
    }
    AsyncFunction("present") { (token: String, text: String) -> Bool in GuardSession.present(token, text: text) }.runOnQueue(.main)
    AsyncFunction("grantValid") { (token: String, messageID: String) -> Bool in GuardSession.grantValid(token, messageID: messageID) }.runOnQueue(.main)
    AsyncFunction("lockAll") { GuardSession.cancel() }.runOnQueue(.main)
    AsyncFunction("discard") { (token: String) in GuardSession.discard(token) }.runOnQueue(.main)
    AsyncFunction("hideVisible") { GuardSession.hideVisible() }.runOnQueue(.main)
    OnDestroy { DispatchQueue.main.async { GuardSession.cancel() } }
    View(CryptLinkGuardView.self) {
      Events("onUnlockPayload", "onStateChange")
      Prop("record") { (view: CryptLinkGuardView, value: String) in view.record = value }
      Prop("messageID") { (view: CryptLinkGuardView, value: String) in view.messageID = value }
      Prop("resolveInJS") { (view: CryptLinkGuardView, value: Bool) in view.resolveInJS = value }
    }
  }
}