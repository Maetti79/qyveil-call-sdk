package expo.modules.cryptlinkguard

import android.content.Context
import android.app.KeyguardManager
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Button
import android.widget.ScrollView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import expo.modules.kotlin.viewevent.EventDispatcher
import org.json.JSONObject
import kotlin.math.ceil

class CryptLinkGuardView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  val onUnlockPayload by EventDispatcher()
  val onStateChange by EventDispatcher()
  var record = ""
  var resolveInJS = false
  var messageID = ""
    set(value) { if (field != value) cancelIfOwner(); field = value }
  private val status = TextView(context)
  private val content = TextView(context)
  private val action = Button(context)
  private val column = LinearLayout(context)
  private val scroll = ScrollView(context)
  private val handler = Handler(Looper.getMainLooper())
  private var deadline: Long? = null
  private var opening = false
  private var generation = 0
  private var everOpened = false
  private val ticker = object : Runnable {
    override fun run() { checkDeadline(); if (deadline != null) handler.postDelayed(this, 50) }
  }
  init {
    setBackgroundColor(Color.BLACK)
    setWillNotDraw(false)
    column.orientation = LinearLayout.VERTICAL
    val padding = (8 * resources.displayMetrics.density).toInt()
    column.setPadding(padding, padding, padding, padding)
    status.setTextColor(Color.rgb(89, 255, 64)); status.textSize = 12f
    content.setTextColor(Color.WHITE); content.textSize = 15f
    status.typeface = Typeface.MONOSPACE; content.typeface = Typeface.MONOSPACE; action.typeface = Typeface.MONOSPACE
    content.isSaveEnabled = false; scroll.isSaveEnabled = false; isSaveEnabled = false
    action.setTextColor(Color.rgb(89, 255, 64))
    action.setBackgroundColor(Color.rgb(10, 22, 10)); action.isAllCaps = false
    scroll.addView(content)
    column.addView(status)
    column.addView(scroll, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))
    column.addView(action)
    addView(column, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    action.setOnClickListener { tapped() }
    conceal()
  }
  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    appContext.currentActivity?.let {
      GuardSession.install(it)
      // Keep FLAG_SECURE for the activity lifetime: no gap while switching messages.
      it.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
  }
  override fun onDetachedFromWindow() { cancelIfOwner(); super.onDetachedFromWindow() }
  override fun onWindowFocusChanged(focus: Boolean) {
    if (!focus && deadline != null) cancelIfOwner()
    super.onWindowFocusChanged(focus)
  }
  override fun onDraw(canvas: Canvas) { checkDeadline(); super.onDraw(canvas) }
  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    checkDeadline(); column.layout(0, 0, right - left, bottom - top)
  }
  fun isDeviceLocked() = (context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isKeyguardLocked
  private fun cancelIfOwner() {
    generation++; opening = false
    if (GuardSession.view.get() === this) GuardSession.cancel()
    conceal()
  }
  private fun tapped() {
    if (deadline != null) { cancelIfOwner(); return }
    if (opening || GuardSession.busy || record.isEmpty()) return
    opening = true; generation++
    val request = generation; val selected = messageID
    action.isEnabled = false; status.text = "BIOMETRIE · SCHLÜSSELZUGRIFF"
    GuardSession.authenticate(appContext.currentActivity, record, this) { payload, token ->
      opening = false; action.isEnabled = true
      if (generation != request || selected != messageID || !isAttachedToWindow) return@authenticate
      if (payload == null || token == null) { conceal(); status.text = "GESPERRT · BIOMETRIE NICHT FREIGEGEBEN"; return@authenticate }
      if (resolveInJS) onUnlockPayload(mapOf("payload" to payload, "token" to token))
      else {
        try {
          if (!GuardSession.present(token, JSONObject(payload).getString("text"))) { conceal() }
        } catch (_: Exception) { GuardSession.cancel(); status.text = "GESPERRT · INHALT NICHT FREIGEGEBEN" }
      }
    }
  }
  fun reveal(text: String) {
    deadline = SystemClock.elapsedRealtime() + 15000 // before assigning plaintext to the UI
    everOpened = true; content.text = text; content.contentDescription = null
    scroll.scrollTo(0, 0); action.text = "Jetzt verbergen"
    handler.removeCallbacks(ticker); handler.post(ticker)
    checkDeadline()
    onStateChange(mapOf("visible" to true))
  }
  fun conceal() {
    handler.removeCallbacks(ticker); deadline = null
    content.text = "🔒 Verschlüsselte Nachricht"; content.contentDescription = "Verschlüsselte Nachricht"
    status.text = if (everOpened) "GESPERRT · ERNEUT AUTHENTIFIZIEREN" else "ENCRYPTED"
    action.text = "Für 15 Sekunden öffnen"; action.isEnabled = !opening
    onStateChange(mapOf("visible" to false))
    invalidate()
  }
  private fun checkDeadline() {
    val until = deadline ?: return
    if (SystemClock.elapsedRealtime() >= until || !hasWindowFocus() || isDeviceLocked()) { cancelIfOwner(); return }
    status.text = "SICHTBAR · ${ceil((until - SystemClock.elapsedRealtime()) / 1000.0).toInt()} s"
  }
}