package expo.modules.localserver

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

/**
 * Keeps the process alive (foreground) while the LAN server runs, shows the ongoing
 * "Web portal running · http://ip:port" notification with a Stop action, and holds a Wi-Fi lock and a
 * partial wake lock so the server stays reachable with the screen off.
 */
class LocalServerService : Service() {
  companion object {
    private const val TAG = "LocalServer"
    const val ACTION_STOP = "expo.modules.localserver.STOP"
    private const val CHANNEL_ID = "local_server"
    private const val NOTIFICATION_ID = 0x5e7e // arbitrary, stable
    private const val REFRESH_MS = 10_000L
  }

  private var wifiLock: WifiManager.WifiLock? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private val handler = Handler(Looper.getMainLooper())
  private var lastText: String? = null
  private var lastAddresses: List<LocalAddress> = emptyList()

  private val refresh = object : Runnable {
    override fun run() {
      if (!LocalServerController.isRunning) return
      val addrs = NetworkAddresses.list()
      if (addrs != lastAddresses) {
        lastAddresses = addrs
        updateNotification()
        LocalServerController.emitAddresses(addrs)
      }
      handler.postDelayed(this, REFRESH_MS)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      // Delivered with startService() from the notification, so no startForeground() is needed here.
      LocalServerController.stop("notification")
      stopSelf()
      return START_NOT_STICKY
    }
    if (!LocalServerController.isRunning) {
      // Restarted by the system without a server (process was killed): nothing to serve.
      goForeground()
      stopSelf()
      return START_NOT_STICKY
    }
    lastAddresses = NetworkAddresses.list()
    goForeground()
    acquireLocks()
    handler.removeCallbacks(refresh)
    handler.postDelayed(refresh, REFRESH_MS)
    // Not sticky: if Android kills the process the JS engine is gone too, so a restart could not answer /api.
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    handler.removeCallbacks(refresh)
    releaseLocks()
    // Service stopped by the system (or via stopService from the controller): make sure the server is down.
    if (LocalServerController.isRunning) LocalServerController.stop("stopped")
    super.onDestroy()
  }

  private fun goForeground() {
    val n = buildNotification()
    val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0
    try {
      ServiceCompat.startForeground(this, NOTIFICATION_ID, n, type)
    } catch (e: Exception) {
      Log.e(TAG, "startForeground failed", e)
    }
  }

  private fun updateNotification() {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val n = buildNotification()
    try { nm.notify(NOTIFICATION_ID, n) } catch (_: SecurityException) {}
  }

  private fun buildNotification(): Notification {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL_ID) == null) {
      nm.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Web portal", NotificationManager.IMPORTANCE_LOW).apply {
          description = "Shown while the phone serves the web portal to your laptop"
          setShowBadge(false)
        }
      )
    }
    val port = LocalServerController.port
    val first = lastAddresses.firstOrNull { it.kind != "cellular" } ?: lastAddresses.firstOrNull()
    val url = if (port > 0) "http://${first?.ip ?: "<phone-ip>"}:$port" else ""
    val title = "Web portal running · $url"
    lastText = title
    val others = lastAddresses.filter { it != first && it.kind != "cellular" }
    val body = "Open $url in the laptop's browser." +
      if (others.isEmpty()) "" else " Also: " + others.joinToString(", ") { "http://${it.ip}:$port (${it.iface})" }

    val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val stopIntent = PendingIntent.getService(
      this, 1, Intent(this, LocalServerService::class.java).setAction(ACTION_STOP), piFlags
    )
    val launch = packageManager.getLaunchIntentForPackage(packageName)?.apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
    }
    val contentIntent = launch?.let { PendingIntent.getActivity(this, 0, it, piFlags) }

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_local_server)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setContentIntent(contentIntent)
      .addAction(0, "Stop", stopIntent)
      .build()
  }

  @Suppress("DEPRECATION")
  private fun acquireLocks() {
    if (wifiLock == null) {
      val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
      // LOW_LATENCY (API 29+) disables Wi-Fi power save while we are foreground; HIGH_PERF before that.
      val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) WifiManager.WIFI_MODE_FULL_LOW_LATENCY
      else WifiManager.WIFI_MODE_FULL_HIGH_PERF
      wifiLock = wm.createWifiLock(mode, "CaseDiary:LocalServer").apply {
        setReferenceCounted(false)
        acquire()
      }
    }
    if (wakeLock == null) {
      val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
      wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "CaseDiary:LocalServer").apply {
        setReferenceCounted(false)
        acquire() // released in onDestroy (server stop)
      }
    }
  }

  private fun releaseLocks() {
    try { wifiLock?.takeIf { it.isHeld }?.release() } catch (_: Exception) {}
    try { wakeLock?.takeIf { it.isHeld }?.release() } catch (_: Exception) {}
    wifiLock = null
    wakeLock = null
  }
}
