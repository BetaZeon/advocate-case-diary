package expo.modules.localserver

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.util.Log
import androidx.core.content.ContextCompat
import java.io.File
import java.io.IOException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicLong

/** What JS answers with `respond(id, …)`. */
data class ResponseSpec(
  val status: Int,
  val headers: Map<String, String>,
  val bodyText: String? = null,
  val bodyFilePath: String? = null,
  val deleteFileAfter: Boolean = false,
)

/** Connection between the Kotlin server and the JS side (implemented by LocalServerModule). */
interface JsBridge {
  fun hasRequestListener(): Boolean
  fun emitRequest(body: Bundle)
  fun emitState(body: Bundle)
}

/**
 * Process-wide owner of the running server. The module (JS calls) and the foreground service
 * (notification Stop action) both go through here.
 */
object LocalServerController {
  private const val TAG = "LocalServer"
  const val RESPONSE_TIMEOUT_SECONDS = 60L
  private const val PORT_ATTEMPTS = 11 // requested port + the next 10

  @Volatile var bridge: JsBridge? = null
  @Volatile private var server: LocalHttpServer? = null
  @Volatile private var appContext: Context? = null

  private val pending = ConcurrentHashMap<String, CompletableFuture<ResponseSpec>>()
  private val nextId = AtomicLong(1)

  val isRunning: Boolean get() = server?.isAlive == true
  val port: Int get() = server?.listeningPort ?: -1

  @Synchronized
  fun start(context: Context, requestedPort: Int, assetsDir: String, webRootPath: String? = null): Int {
    val ctx = context.applicationContext
    appContext = ctx
    server?.let { if (it.isAlive) return it.listeningPort }

    val uploadDir = File(ctx.cacheDir, "local-server-uploads")
    uploadDir.deleteRecursively() // leftovers from a crash
    uploadDir.mkdirs()

    var lastError: IOException? = null
    var started: LocalHttpServer? = null
    for (p in requestedPort until requestedPort + PORT_ATTEMPTS) {
      val s = LocalHttpServer(ctx, p, assetsDir.trim('/'), uploadDir, webRootPath)
      try {
        s.start(LocalHttpServer.SOCKET_READ_TIMEOUT_MS, false)
        started = s
        break
      } catch (e: IOException) {
        Log.w(TAG, "port $p unavailable: ${e.message}")
        lastError = e
        try { s.stop() } catch (_: Exception) {}
      }
    }
    val s = started ?: throw IOException(
      "Ports $requestedPort–${requestedPort + PORT_ATTEMPTS - 1} are all in use", lastError
    )
    server = s
    try {
      ContextCompat.startForegroundService(ctx, Intent(ctx, LocalServerService::class.java))
    } catch (e: Exception) {
      // e.g. ForegroundServiceStartNotAllowedException when called from the background.
      Log.e(TAG, "could not start foreground service", e)
      s.stop()
      server = null
      throw e
    }
    Log.i(TAG, "listening on 0.0.0.0:${s.listeningPort}")
    return s.listeningPort
  }

  /** Stops the server and the foreground service. [reason]: "stopped" (JS), "notification", "destroyed", "error". */
  fun stop(reason: String) {
    val s: LocalHttpServer?
    synchronized(this) {
      s = server
      server = null
    }
    if (s == null) return
    try { s.stop() } catch (e: Exception) { Log.w(TAG, "stop", e) }
    // Release worker threads still waiting for JS.
    for ((_, f) in pending) f.completeExceptionally(IllegalStateException("server stopped"))
    pending.clear()
    appContext?.let { ctx ->
      try { ctx.stopService(Intent(ctx, LocalServerService::class.java)) } catch (_: Exception) {}
    }
    Log.i(TAG, "stopped ($reason)")
    bridge?.emitState(Bundle().apply {
      putBoolean("running", false)
      putString("reason", reason)
    })
  }

  fun emitAddresses(addresses: List<LocalAddress>) {
    val p = port
    if (p < 0) return
    bridge?.emitState(Bundle().apply {
      putBoolean("running", true)
      putString("reason", "addresses")
      putInt("port", p)
      putParcelableArrayList("addresses", ArrayList(addresses.map { it.toBundle() }))
    })
  }

  fun newRequestId(): String = "r" + nextId.getAndIncrement()

  /**
   * Called on a server worker thread: hands the request to JS and blocks until respond() or timeout.
   * Returns null when no JS listener is registered.
   */
  fun dispatchToJs(id: String, request: Bundle): ResponseSpec? {
    val b = bridge ?: return null
    if (!b.hasRequestListener()) return null
    val future = CompletableFuture<ResponseSpec>()
    pending[id] = future
    try {
      b.emitRequest(request)
      return future.get(RESPONSE_TIMEOUT_SECONDS, TimeUnit.SECONDS)
    } catch (e: TimeoutException) {
      throw e
    } finally {
      pending.remove(id)
    }
  }

  /** From JS. Returns false when the request is unknown (already timed out / answered). */
  fun respond(id: String, spec: ResponseSpec): Boolean {
    val f = pending.remove(id) ?: return false
    return f.complete(spec)
  }
}

fun LocalAddress.toBundle(): Bundle = Bundle().apply {
  putString("iface", iface)
  putString("ip", ip)
  putString("kind", kind)
}
