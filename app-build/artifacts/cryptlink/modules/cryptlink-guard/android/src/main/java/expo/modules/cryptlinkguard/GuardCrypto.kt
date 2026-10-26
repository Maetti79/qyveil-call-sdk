package expo.modules.cryptlinkguard

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.biometric.BiometricManager
import org.json.JSONObject
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.KeyFactory
import java.security.SecureRandom
import java.security.spec.X509EncodedKeySpec
import java.security.spec.MGF1ParameterSpec
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource

object GuardCrypto {
  private const val PREFIX = "cryptlink.history.v1."
  private fun store() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
  fun available(context: Context) = BiometricManager.from(context).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS
  private fun id(value: String): String {
    require(Regex("^[A-Za-z0-9_.-]{1,120}$").matches(value)) { "Ungültige geschützte Referenz." }
    return PREFIX + value
  }
  private fun b64(value: ByteArray) = Base64.encodeToString(value, Base64.NO_WRAP)
  private fun bytes(value: String) = Base64.decode(value, Base64.NO_WRAP)
  private val oaep = OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT)
  fun seal(context: Context, payload: String, messageID: String): String {
    check(available(context)) { "Starke Biometrie muss eingerichtet sein. Kein Geräte-PIN-Fallback." }
    val alias = id(messageID)
    check(!store().containsAlias(alias)) { "Die geschützte Referenz existiert bereits." }
    val plain = payload.toByteArray(Charsets.UTF_8)
    require(plain.size <= 65536)
    val key = ByteArray(32).also { SecureRandom().nextBytes(it) }
    try {
      val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_DECRYPT)
        .setKeySize(2048)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
        .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA1)
        .setUserAuthenticationRequired(true)
        .setInvalidatedByBiometricEnrollment(true)
      if (Build.VERSION.SDK_INT >= 30) spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
      else spec.setUserAuthenticationValidityDurationSeconds(-1)
      val pair = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore").apply { initialize(spec.build()) }.generateKeyPair()
      // Public-key wrapping is deliberately outside Keystore; private-key unwrapping requires a fresh CryptoObject authentication.
      val publicKey = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(pair.public.encoded))
      val wrap = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding")
      wrap.init(Cipher.ENCRYPT_MODE, publicKey, oaep)
      val wrapped = wrap.doFinal(key)
      val aes = Cipher.getInstance("AES/GCM/NoPadding")
      aes.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"))
      aes.updateAAD(("CryptLink/history/v1/" + messageID).toByteArray())
      val encrypted = aes.doFinal(plain)
      return JSONObject().put("v", 1).put("platform", "android").put("id", messageID)
        .put("cipher", b64(encrypted)).put("nonce", b64(aes.iv)).put("wrappedKey", b64(wrapped)).toString()
    } catch (error: Exception) { store().deleteEntry(alias); throw error }
    finally { key.fill(0); plain.fill(0) }
  }
  fun cipher(record: String): Pair<JSONObject, Cipher> {
    val value = JSONObject(record)
    require(value.getInt("v") == 1 && value.getString("platform") == "android")
    val privateKey = store().getKey(id(value.getString("id")), null)
    val cipher = Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding")
    cipher.init(Cipher.DECRYPT_MODE, privateKey, oaep)
    return Pair(value, cipher)
  }
  fun decrypt(value: JSONObject, authenticatedCipher: Cipher): String {
    val key = authenticatedCipher.doFinal(bytes(value.getString("wrappedKey")))
    var plain: ByteArray? = null
    try {
      val aes = Cipher.getInstance("AES/GCM/NoPadding")
      aes.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, bytes(value.getString("nonce"))))
      aes.updateAAD(("CryptLink/history/v1/" + value.getString("id")).toByteArray())
      plain = aes.doFinal(bytes(value.getString("cipher")))
      return String(plain, Charsets.UTF_8)
    } finally { key.fill(0); plain?.fill(0) }
  }
  fun remove(messageID: String) { store().deleteEntry(id(messageID)) }
  fun clearKeys() {
    val keys = store()
    java.util.Collections.list(keys.aliases()).filter { it.startsWith(PREFIX) }.forEach { keys.deleteEntry(it) }
  }
}