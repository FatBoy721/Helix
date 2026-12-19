package org.crabcore.u1control.notifications

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import org.crabcore.u1control.MainActivity
import org.crabcore.u1control.R
import org.crabcore.u1control.moonraker.MoonrakerCredentials
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class PrintProgressService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private val worker = Executors.newSingleThreadExecutor()
  private val notifications by lazy { getSystemService(NotificationManager::class.java) }
  private var endpoints = emptyList<String>()
  private var preferredEndpoint: String? = null
  private var generation = 0
  private var lastContact = 0L
  private var lastStatus: PrintProgressStatus? = null
  private var lastShown: PrintProgressStatus? = null
  private var printerName = "Printer"

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val urls = intent?.getStringArrayListExtra(EXTRA_ENDPOINTS).orEmpty().distinct()
    if (urls.isEmpty()) {
      stopSelf()
      return START_NOT_STICKY
    }
    val printerId = intent?.getStringExtra(EXTRA_PRINTER_ID)
    if (printerId == trackedPrinterId && urls == endpoints) return START_NOT_STICKY
    trackedPrinterId = printerId
    endpoints = urls
    preferredEndpoint = null
    printerName = intent?.getStringExtra(EXTRA_PRINTER_NAME).orEmpty().ifBlank { "Printer" }
    val initial = PrintProgressStatus(
      intent?.getStringExtra(EXTRA_FILENAME).orEmpty().substringAfterLast('/').ifBlank { "Print job" },
      "Connecting to printer",
      null,
    )
    lastStatus = null
    lastShown = initial
    lastContact = SystemClock.elapsedRealtime()
    generation += 1
    handler.removeCallbacksAndMessages(null)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      notifications.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Live print progress", NotificationManager.IMPORTANCE_LOW),
      )
    }
    startForeground(NOTIFICATION_ID, notification(initial))
    poll()
    return START_NOT_STICKY
  }

  private fun poll() {
    val currentGeneration = generation
    val candidates = (listOfNotNull(preferredEndpoint) + endpoints).distinct()
    worker.execute {
      val result = candidates.firstNotNullOfOrNull { base -> fetchStatus(base)?.let { base to it } }
      handler.post {
        if (currentGeneration != generation) return@post
        val now = SystemClock.elapsedRealtime()
        if (result != null) {
          val (endpoint, json) = result
          preferredEndpoint = endpoint
          lastContact = now
          val status = PrintProgressStatus.fromMoonraker(json)
          if (status == null) {
            stopSelf()
            return@post
          }
          lastStatus = status
          show(status)
        } else if (now - lastContact >= CONNECTION_TIMEOUT_MS) {
          stopSelf()
          return@post
        } else {
          val previous = lastStatus ?: lastShown
          if (previous != null) show(previous.copy(detail = "Reconnecting to printer"))
        }
        handler.postDelayed(::poll, POLL_INTERVAL_MS)
      }
    }
  }

  private fun fetchStatus(base: String): JSONObject? = runCatching {
    val url = "${base.trimEnd('/')}/printer/objects/query?$STATUS_QUERY"
    val connection = URL(url)
      .openConnection() as HttpURLConnection
    try {
      connection.connectTimeout = 4000
      connection.readTimeout = 4000
      connection.instanceFollowRedirects = false
      url.toHttpUrlOrNull()?.let(MoonrakerCredentials::keyFor)?.let {
        connection.setRequestProperty(MoonrakerCredentials.HEADER, it)
      }
      if (connection.responseCode != 200) return null
      JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
        .getJSONObject("result").getJSONObject("status").takeIf {
          !it.optJSONObject("print_stats")?.optString("state").isNullOrBlank()
        }
    } finally {
      connection.disconnect()
    }
  }.getOrNull()

  private fun show(status: PrintProgressStatus) {
    if (status == lastShown) return
    lastShown = status
    notifications.notify(NOTIFICATION_ID, notification(status))
  }

  @Suppress("DEPRECATION")
  private fun notification(status: PrintProgressStatus): Notification {
    val openApp = PendingIntent.getActivity(
      this, 0, Intent(this, MainActivity::class.java),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      Notification.Builder(this).setPriority(Notification.PRIORITY_LOW)
    }
    return builder
      .setSmallIcon(R.drawable.ic_print)
      .setContentTitle(status.file)
      .setContentText(status.detail)
      .setSubText(printerName)
      .setContentIntent(openApp)
      .setCategory(Notification.CATEGORY_PROGRESS)
      .setOnlyAlertOnce(true)
      .setOngoing(true)
      .setShowWhen(false)
      .setProgress(100, status.percent ?: 0, status.percent == null)
      .build()
  }

  override fun onDestroy() {
    trackedPrinterId = null
    generation += 1
    handler.removeCallbacksAndMessages(null)
    worker.shutdownNow()
    stopForeground(STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }

  companion object {
    const val EXTRA_PRINTER_ID = "printerId"
    const val EXTRA_PRINTER_NAME = "printerName"
    const val EXTRA_FILENAME = "filename"
    const val EXTRA_ENDPOINTS = "endpoints"
    @Volatile var trackedPrinterId: String? = null
      private set
    private const val CHANNEL_ID = "live-print-progress"
    private const val NOTIFICATION_ID = 7213
    private const val POLL_INTERVAL_MS = 5000L
    private const val CONNECTION_TIMEOUT_MS = 15 * 60_000L
    private const val STATUS_QUERY = "print_stats&virtual_sdcard&display_status&machine_state_manager"
  }
}
