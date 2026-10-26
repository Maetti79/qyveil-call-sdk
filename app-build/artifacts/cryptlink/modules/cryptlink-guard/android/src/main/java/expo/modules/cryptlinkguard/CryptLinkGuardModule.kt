package expo.modules.cryptlinkguard

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues

class CryptLinkGuardModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("CryptLinkGuard")
    Function("available") { GuardCrypto.available(requireNotNull(appContext.reactContext)) }
    AsyncFunction("seal") { payload: String, id: String -> GuardCrypto.seal(requireNotNull(appContext.reactContext), payload, id) }
    AsyncFunction("remove") { id: String -> GuardCrypto.remove(id) }
    AsyncFunction("clearKeys") { GuardCrypto.clearKeys() }
    AsyncFunction("authenticate") { record: String, promise: Promise ->
      GuardSession.authenticate(appContext.currentActivity, record, null) { payload, token ->
        if (payload != null && token != null) promise.resolve(mapOf("payload" to payload, "token" to token))
        else promise.reject("AUTH_DENIED", "Biometrisch geschützter Schlüsselzugriff wurde nicht freigegeben.", null)
      }
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("present") { token: String, text: String -> GuardSession.present(token, text) }.runOnQueue(Queues.MAIN)
    AsyncFunction("grantValid") { token: String, messageID: String -> GuardSession.grantValid(token, messageID) }.runOnQueue(Queues.MAIN)
    AsyncFunction("lockAll") { GuardSession.cancel() }.runOnQueue(Queues.MAIN)
    AsyncFunction("discard") { token: String -> GuardSession.discard(token) }.runOnQueue(Queues.MAIN)
    AsyncFunction("hideVisible") { GuardSession.hideVisible() }.runOnQueue(Queues.MAIN)
    OnDestroy { appContext.currentActivity?.runOnUiThread { GuardSession.cancel() } }
    View(CryptLinkGuardView::class) {
      Events("onUnlockPayload", "onStateChange")
      Prop("record") { view: CryptLinkGuardView, value: String -> view.record = value }
      Prop("messageID") { view: CryptLinkGuardView, value: String -> view.messageID = value }
      Prop("resolveInJS") { view: CryptLinkGuardView, value: Boolean -> view.resolveInJS = value }
    }
  }
}