package expo.modules.cryptlinkguard

import android.app.Activity
import android.app.Application
import android.app.KeyguardManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.content.Context
import androidx.biometric.BiometricPrompt
import androidx.biometric.BiometricManager
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import java.lang.ref.WeakReference
import java.util.UUID

object GuardSession : Application.ActivityLifecycleCallbacks {
  var view = WeakReference<CryptLinkGuardView>(null)
  private var token: String? = null
  var busy = false
    private set
  private var prompt: BiometricPrompt? = null
  private var grantedAt = 0L
  private var foreground = true
  private var installed = false
  private var pendingText: String? = null
  private val displayHandler = Handler(Looper.getMainLooper())
  fun install(activity: Activity) {
    if (!installed) { activity.application.registerActivityLifecycleCallbacks(this); installed = true }
  }
  fun hideVisible() { view.get()?.conceal() }
  fun discard(nonce: String) { if (token == nonce) cancel() }
  fun cancel() {
    token = null; busy = false
    pendingText = null; displayHandler.removeCallbacksAndMessages(null)
    prompt?.cancelAuthentication(); prompt = null
    view.get()?.conceal(); view.clear()
  }
  private fun locked(activity: Activity) = (activity.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isKeyguardLocked
  fun authenticate(activity: Activity?, record: String, owner: CryptLinkGuardView?, result: (String?, String?) -> Unit) {
    val host = activity as? FragmentActivity
    if (host == null || busy || !foreground || locked(host) || !GuardCrypto.available(host)) { result(null, null); return }
    install(host); cancel()
    val nonce = UUID.randomUUID().toString()
    token = nonce; busy = true; view = WeakReference(owner)
    try {
      val (value, cipher) = GuardCrypto.cipher(record)
      prompt = BiometricPrompt(host, ContextCompat.getMainExecutor(host), object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationError(code: Int, message: CharSequence) {
          if (token != nonce) { result(null, null); return }
          cancel(); result(null, null)
        }
        override fun onAuthenticationSucceeded(authentication: BiometricPrompt.AuthenticationResult) {
          if (token != nonce) { result(null, null); return }
          if (!foreground || locked(host)) { discard(nonce); result(null, null); return }
          try {
            val authorized = authentication.cryptoObject?.cipher ?: throw IllegalStateException()
            val payload = GuardCrypto.decrypt(value, authorized)
            prompt = null; busy = false; grantedAt = SystemClock.elapsedRealtime()
            result(payload, nonce)
          } catch (_: Exception) { cancel(); result(null, null) }
        }
        // Failed attempts never release keys or plaintext; the system prompt remains in control.
      })
      val info = BiometricPrompt.PromptInfo.Builder().setTitle("CryptLink · geschützter Schlüsselzugriff")
        .setSubtitle("Nur diese Nachricht freigeben")
        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
        .setNegativeButtonText("Abbrechen").build()
      prompt!!.authenticate(info, BiometricPrompt.CryptoObject(cipher))
    } catch (_: Exception) { cancel(); result(null, null) }
  }
  fun present(nonce: String, text: String): Boolean {
    val owner = view.get()
    if (token != nonce || owner == null || busy || pendingText != null || !foreground || SystemClock.elapsedRealtime() - grantedAt > 10000 ||
      text.codePointCount(0, text.length) > 1000 || text.isBlank() || owner.isDeviceLocked()) {
      if (token == nonce) cancel()
      return false
    }
    pendingText = text
    // System biometrics may close before window focus is restored. Never render beneath the prompt.
    val show = object : Runnable {
      override fun run() {
        if (token != nonce || view.get() !== owner || !foreground || owner.isDeviceLocked() ||
          SystemClock.elapsedRealtime() - grantedAt > 10000) {
          if (token == nonce) cancel()
          return
        }
        if (!owner.hasWindowFocus()) { displayHandler.postDelayed(this, 40); return }
        val value = pendingText ?: return
        pendingText = null; token = null // one shot, not a reusable biometric login
        owner.reveal(value)
      }
    }
    displayHandler.post(show)
    return true
  }
  fun grantValid(nonce: String, messageID: String): Boolean =
    token == nonce && view.get()?.messageID == messageID && !busy && pendingText == null &&
      foreground && SystemClock.elapsedRealtime() - grantedAt <= 10000 &&
      view.get()?.isDeviceLocked() == false
  override fun onActivityPaused(activity: Activity) { foreground = false; hideVisible(); if (!busy) cancel() }
  override fun onActivityStopped(activity: Activity) { cancel() }
  override fun onActivityResumed(activity: Activity) { foreground = true }
  override fun onActivityDestroyed(activity: Activity) { cancel() }
  override fun onActivityCreated(activity: Activity, state: Bundle?) {}
  override fun onActivityStarted(activity: Activity) {}
  override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) {}
}