package expo.modules.localserver

import android.content.Context
import android.content.res.AssetManager
import android.os.Bundle
import android.util.Log
import fi.iki.elonen.NanoHTTPD
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.Socket
import java.net.URLDecoder
import java.util.Collections
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicInteger

/**
 * The phone's LAN web server.
 *  - Host header check (anti DNS-rebinding) before anything else → 421.
 *  - `/api` and `/api/…` → forwarded to JS (LocalServerController.dispatchToJs), 60 s timeout → 504.
 *  - everything else → static files (GET/HEAD only) from [webRoot] when given (a web portal folder delivered by an
 *    over-the-air update and unpacked by JS), else from APK assets `<assetsDir>/`.
 */
class LocalHttpServer(
  context: Context,
  port: Int,
  private val assetsDir: String,
  private val uploadDir: File,
  webRootPath: String? = null,
) : NanoHTTPD("0.0.0.0", port) {

  /** Filesystem web root (OTA portal), used only when it looks complete. */
  private val webRoot: File? = webRootPath?.let { File(it).canonicalFile }?.takeIf { File(it, "index.html").isFile && File(it, "_headers.json").isFile }

  companion object {
    private const val TAG = "LocalServer"
    const val SOCKET_READ_TIMEOUT_MS = 15_000 // idle keep-alive connections give their worker back after 15 s
    const val MAX_UPLOAD_BYTES = 25L * 1024 * 1024 + 1 // the JS router produces the exact 25 MB error itself
    const val MAX_TEXT_BODY_BYTES = 1L * 1024 * 1024
    private const val MAX_WORKERS = 32
    private const val MAX_QUEUED_CONNECTIONS = 64

    private val HOST_RE = Regex(
      "^(?:(?:\\d{1,3}\\.){3}\\d{1,3}|localhost|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+local)(?::\\d{1,5})?$",
      RegexOption.IGNORE_CASE,
    )

    private val MIME = mapOf(
      "html" to "text/html; charset=utf-8",
      "htm" to "text/html; charset=utf-8",
      "js" to "text/javascript; charset=utf-8",
      "mjs" to "text/javascript; charset=utf-8",
      "css" to "text/css; charset=utf-8",
      "json" to "application/json; charset=utf-8",
      "map" to "application/json; charset=utf-8",
      "webmanifest" to "application/manifest+json; charset=utf-8",
      "txt" to "text/plain; charset=utf-8",
      "xml" to "application/xml; charset=utf-8",
      "svg" to "image/svg+xml",
      "png" to "image/png",
      "jpg" to "image/jpeg",
      "jpeg" to "image/jpeg",
      "gif" to "image/gif",
      "webp" to "image/webp",
      "avif" to "image/avif",
      "ico" to "image/x-icon",
      "woff2" to "font/woff2",
      "woff" to "font/woff",
      "ttf" to "font/ttf",
      "otf" to "font/otf",
      "pdf" to "application/pdf",
      "wasm" to "application/wasm",
    )

    private val DEFAULT_SECURITY_HEADERS = linkedMapOf(
      "X-Content-Type-Options" to "nosniff",
      "Referrer-Policy" to "no-referrer",
      "X-Frame-Options" to "DENY",
    )

    // Hop-by-hop / framing headers NanoHTTPD writes itself; never copy them from JS.
    private val SKIP_FROM_JS = setOf("content-length", "transfer-encoding", "connection", "keep-alive", "content-type", "date")

    private val REASONS = mapOf(
      100 to "Continue", 200 to "OK", 201 to "Created", 202 to "Accepted", 204 to "No Content",
      206 to "Partial Content", 301 to "Moved Permanently", 302 to "Found", 303 to "See Other",
      304 to "Not Modified", 307 to "Temporary Redirect", 308 to "Permanent Redirect", 400 to "Bad Request",
      401 to "Unauthorized", 403 to "Forbidden", 404 to "Not Found", 405 to "Method Not Allowed",
      408 to "Request Timeout", 409 to "Conflict", 410 to "Gone", 411 to "Length Required",
      412 to "Precondition Failed", 413 to "Payload Too Large", 415 to "Unsupported Media Type",
      421 to "Misdirected Request", 422 to "Unprocessable Entity", 423 to "Locked", 429 to "Too Many Requests",
      500 to "Internal Server Error", 501 to "Not Implemented", 502 to "Bad Gateway",
      503 to "Service Unavailable", 504 to "Gateway Timeout",
    )

    fun errorJson(code: String, message: String): String =
      JSONObject().put("error", JSONObject().put("code", code).put("message", message)).toString()
  }

  private class Status(private val code: Int) : Response.IStatus {
    override fun getDescription(): String = "$code ${REASONS[code] ?: "Status"}"
    override fun getRequestStatus(): Int = code
  }

  private val assets: AssetManager = context.applicationContext.assets

  /** Opens a portal file by relative name from the web root or the APK assets; FileNotFoundException when missing. */
  private fun openWeb(name: String): InputStream {
    val root = webRoot ?: return assets.open("$assetsDir/$name", AssetManager.ACCESS_STREAMING)
    val f = File(root, name).canonicalFile
    if (!f.path.startsWith(root.path + File.separator) || !f.isFile) throw FileNotFoundException(name)
    return FileInputStream(f)
  }

  private val pathHeaders: Map<String, Map<String, String>> = loadHeadersJson()

  init {
    setAsyncRunner(BoundedRunner())
  }

  // ---------------------------------------------------------------------------------------------------------
  // Bounded worker pool. NanoHTTPD's default runner starts one unbounded thread per connection.

  private class BoundedRunner : AsyncRunner {
    private val running = Collections.synchronizedSet(HashSet<ClientHandler>())
    private val counter = AtomicInteger()
    private val pool = ThreadPoolExecutor(
      MAX_WORKERS, MAX_WORKERS, 30, TimeUnit.SECONDS, LinkedBlockingQueue(MAX_QUEUED_CONNECTIONS),
    ) { r -> Thread(r, "local-server-" + counter.incrementAndGet()).apply { isDaemon = true } }
      .apply { allowCoreThreadTimeOut(true) }

    override fun exec(code: ClientHandler) {
      running.add(code)
      try {
        pool.execute(code)
      } catch (e: RejectedExecutionException) {
        Log.w(TAG, "too many connections; dropping one")
        running.remove(code)
        code.close()
      }
    }

    override fun closed(clientHandler: ClientHandler) {
      running.remove(clientHandler)
    }

    override fun closeAll() {
      val copy = synchronized(running) { running.toList() }
      for (h in copy) h.close()
      pool.shutdownNow()
    }
  }

  /**
   * NanoHTTPD writes the status/headers and the body in separate socket writes; with Nagle's algorithm on, the
   * body then waits for the client's delayed ACK (~40 ms per keep-alive request). Disable Nagle.
   */
  override fun createClientHandler(finalAccept: Socket, inputStream: InputStream): ClientHandler {
    try { finalAccept.tcpNoDelay = true } catch (_: Exception) {}
    return super.createClientHandler(finalAccept, inputStream)
  }

  // ---------------------------------------------------------------------------------------------------------

  override fun serve(session: IHTTPSession): Response {
    val response = try {
      route(session)
    } catch (e: Exception) {
      Log.e(TAG, "error serving ${session.method} ${session.uri}", e)
      json(500, errorJson("UNKNOWN", "Something went wrong on the phone.")).closeConnection()
    }
    for ((k, v) in DEFAULT_SECURITY_HEADERS) if (response.getHeader(k) == null && response.getHeader(k.lowercase()) == null) response.addHeader(k, v)
    return response
  }

  private fun route(session: IHTTPSession): Response {
    val headers = session.headers // NanoHTTPD lower-cases header names
    val host = headers["host"]
    if (host == null || !HOST_RE.matches(host.trim())) {
      // Same body as the engine router's own Host check.
      return json(421, errorJson("VALIDATION", "Misdirected request: open the portal by the phone\u2019s IP address.")).closeConnection()
    }
    val uri = session.uri ?: "/"
    return if (uri == "/api" || uri.startsWith("/api/")) serveApi(session, uri, headers) else serveStatic(session, uri, headers)
  }

  // ---------------------------------------------------------------------------------------------------------
  // /api → JS

  private fun serveApi(session: IHTTPSession, uri: String, headers: Map<String, String>): Response {
    val method = session.method?.name ?: "GET"
    val id = LocalServerController.newRequestId()
    val contentLength = headers["content-length"]?.trim()?.toLongOrNull()
    val hasBody = (contentLength ?: 0L) > 0L
    if (headers["transfer-encoding"]?.contains("chunked", ignoreCase = true) == true) {
      return json(411, errorJson("VALIDATION", "Send the request with a Content-Length header.")).closeConnection()
    }
    if (!(LocalServerController.bridge?.hasRequestListener() ?: false)) {
      // Not ready: answer before reading any body.
      return notReady().apply { if (hasBody) closeConnection() }
    }

    val isUpload = method == "POST" && uri == "/api/upload"
    var bodyText: String? = null
    var bodyFile: File? = null
    if (isUpload) {
      if (contentLength == null) {
        return json(411, errorJson("VALIDATION", "Send the file with a Content-Length header.")).closeConnection()
      }
      if (contentLength > MAX_UPLOAD_BYTES) {
        return json(413, errorJson("VALIDATION", "File is too large. Maximum is 25 MB.")).closeConnection()
      }
      sendContinueIfExpected(session, headers)
      val f = File(uploadDir, "upload-$id.bin")
      try {
        f.outputStream().buffered(64 * 1024).use { out -> copyExactly(session.inputStream, out, contentLength) }
      } catch (e: IOException) {
        f.delete()
        Log.w(TAG, "upload aborted: ${e.message}")
        return json(400, errorJson("VALIDATION", "The upload did not complete.")).closeConnection()
      }
      bodyFile = f
    } else if (hasBody) {
      if (contentLength!! > MAX_TEXT_BODY_BYTES) {
        return json(413, errorJson("VALIDATION", "Request body is too large.")).closeConnection()
      }
      sendContinueIfExpected(session, headers)
      val buf = ByteArray(contentLength.toInt())
      try {
        readFully(session.inputStream, buf)
      } catch (e: IOException) {
        return json(400, errorJson("VALIDATION", "The request body did not complete.")).closeConnection()
      }
      bodyText = String(buf, Charsets.UTF_8)
    }

    val req = Bundle().apply {
      putString("id", id)
      putString("method", method)
      putString("path", uri)
      putBundle("query", Bundle().apply { for ((k, v) in parseQuery(session.queryParameterString)) putString(k, v) })
      putBundle("headers", Bundle().apply {
        for ((k, v) in headers) {
          // NanoHTTPD injects these two pseudo headers; the real peer address is remoteAddress.
          if (k == "remote-addr" || k == "http-client-ip") continue
          putString(k.lowercase(), v)
        }
      })
      putString("remoteAddress", session.remoteIpAddress ?: "")
      if (bodyText != null) putString("bodyText", bodyText)
      if (bodyFile != null) putString("bodyFilePath", bodyFile.absolutePath)
    }

    try {
      val spec = try {
        LocalServerController.dispatchToJs(id, req)
      } catch (e: TimeoutException) {
        Log.w(TAG, "JS did not answer $method $uri within ${LocalServerController.RESPONSE_TIMEOUT_SECONDS}s")
        return json(504, errorJson("UNKNOWN", "The phone took too long to answer."))
      } catch (e: Exception) {
        return notReady()
      } ?: return notReady()
      return buildApiResponse(spec)
    } finally {
      // The engine moves the upload only on success; whatever is left after respond()/timeout is deleted here.
      bodyFile?.delete()
    }
  }

  private fun notReady() = json(503, errorJson("UNKNOWN", "The phone app is not ready. Open Case Diary on the phone and try again."))

  private fun buildApiResponse(spec: ResponseSpec): Response {
    val contentType = spec.headers.entries.firstOrNull { it.key.equals("content-type", true) }?.value
    val status = Status(spec.status)
    val r: Response = when {
      spec.bodyFilePath != null -> {
        val f = File(spec.bodyFilePath.removePrefix("file://").let { if (it != spec.bodyFilePath) URLDecoder.decode(it, "UTF-8") else it })
        if (!f.isFile) {
          json(500, errorJson("UNKNOWN", "The file to send is missing on the phone."))
        } else {
          val input: InputStream = if (spec.deleteFileAfter) DeleteOnCloseInputStream(f) else FileInputStream(f)
          newFixedLengthResponse(status, contentType ?: "application/octet-stream", input, f.length())
        }
      }
      spec.bodyText != null -> {
        val bytes = spec.bodyText.toByteArray(Charsets.UTF_8)
        newFixedLengthResponse(status, contentType ?: "text/plain; charset=utf-8", bytes.inputStream(), bytes.size.toLong())
      }
      else -> newFixedLengthResponse(status, contentType, null as InputStream?, 0)
    }
    for ((k, v) in spec.headers) {
      if (k.lowercase() in SKIP_FROM_JS) continue
      r.addHeader(k, v)
    }
    if (spec.headers.keys.none { it.equals("cache-control", true) }) r.addHeader("Cache-Control", "no-store")
    if (spec.headers["connection"]?.equals("close", true) == true || spec.headers["Connection"]?.equals("close", true) == true) {
      r.closeConnection()
    }
    return r
  }

  // ---------------------------------------------------------------------------------------------------------
  // Static files from APK assets

  private fun serveStatic(session: IHTTPSession, uri: String, headers: Map<String, String>): Response {
    val method = session.method
    if (method != Method.GET && method != Method.HEAD) {
      val cl = headers["content-length"]?.toLongOrNull() ?: 0L
      return json(405, errorJson("NOT_FOUND", "Method not allowed.")).apply {
        addHeader("Allow", "GET, HEAD")
        if (cl > 0) closeConnection()
      }
    }
    val path = normalize(uri) ?: return notFound()
    val candidates = if (path.endsWith("/")) listOf(path + "index.html")
    else listOf(path, "$path.html", "$path/index.html")
    for (c in candidates) {
      val r = openAsset(c, 200) ?: continue
      return r
    }
    return notFound()
  }

  private fun notFound(): Response = openAsset("/404.html", 404) ?: text(404, "Not found")

  /** Returns null when the asset does not exist (or is a directory). [rel] starts with "/". */
  private fun openAsset(rel: String, code: Int): Response? {
    val name = rel.trimStart('/')
    if (name.isEmpty()) return null
    val stream = try {
      openWeb(name)
    } catch (e: FileNotFoundException) {
      return null
    } catch (e: IOException) {
      return null
    }
    val length = try { stream.available().toLong() } catch (e: IOException) { -1L }
    val ext = name.substringAfterLast('.', "").lowercase()
    val mime = MIME[ext] ?: "application/octet-stream"
    val r = if (length >= 0) newFixedLengthResponse(Status(code), mime, stream, length)
    else newChunkedResponse(Status(code), mime, stream)

    val isHtml = ext == "html" || ext == "htm"
    val cache = when {
      rel.startsWith("/_next/static/") -> "public, max-age=31536000, immutable"
      else -> "no-cache"
    }
    r.addHeader("Cache-Control", cache)
    if (isHtml) {
      pathHeaders[routeOf(rel)]?.forEach { (k, v) -> r.addHeader(k, v) }
    }
    return r
  }

  /** "/index.html" → "/", "/cases/index.html" → "/cases/", "/cases.html" → "/cases/", "/404.html" → "/404/". */
  private fun routeOf(rel: String): String {
    var p = rel
    p = if (p.endsWith("/index.html")) p.removeSuffix("index.html") else p.removeSuffix(".html").removeSuffix(".htm") + "/"
    return p
  }

  /** Returns a clean absolute path, or null for anything suspicious (traversal, NUL, backslash, hidden files). */
  private fun normalize(uri: String): String? {
    if (!uri.startsWith("/") || uri.contains('\u0000') || uri.contains('\\')) return null
    val parts = uri.split('/')
    for (seg in parts) {
      if (seg == ".." || seg == ".") return null
    }
    // NanoHTTPD already URL-decoded the path; reject double-encoded tricks too.
    if (uri.contains("%2e", ignoreCase = true) || uri.contains("%2f", ignoreCase = true)) return null
    val collapsed = uri.replace(Regex("/{2,}"), "/")
    // _headers.json is configuration, not content.
    if (collapsed == "/_headers.json") return null
    return collapsed
  }

  private fun loadHeadersJson(): Map<String, Map<String, String>> {
    return try {
      val txt = openWeb("_headers.json").use { it.readBytes().toString(Charsets.UTF_8) }
      val root = JSONObject(txt)
      val out = HashMap<String, Map<String, String>>()
      for (route in root.keys()) {
        val obj = root.optJSONObject(route) ?: continue
        val m = LinkedHashMap<String, String>()
        for (h in obj.keys()) m[h] = obj.optString(h)
        val key = if (route.endsWith("/")) route else "$route/"
        out[key] = m
      }
      out
    } catch (e: FileNotFoundException) {
      emptyMap()
    } catch (e: Exception) {
      Log.w(TAG, "bad $assetsDir/_headers.json: ${e.message}")
      emptyMap()
    }
  }

  // ---------------------------------------------------------------------------------------------------------
  // helpers

  private fun text(code: Int, body: String): Response {
    val bytes = body.toByteArray(Charsets.UTF_8)
    return newFixedLengthResponse(Status(code), "text/plain; charset=utf-8", bytes.inputStream(), bytes.size.toLong())
  }

  private fun json(code: Int, body: String): Response {
    val bytes = body.toByteArray(Charsets.UTF_8)
    return newFixedLengthResponse(Status(code), "application/json; charset=utf-8", bytes.inputStream(), bytes.size.toLong())
      .apply { addHeader("Cache-Control", "no-store") }
  }

  /** Tells NanoHTTPD to close the socket after this response (used whenever the request body was not read). */
  private fun Response.closeConnection(): Response = apply { addHeader("Connection", "close") }

  /**
   * NanoHTTPD 2.3.1 ignores `Expect: 100-continue`; clients such as curl then stall ~1 s before sending the body.
   * We reach the session's socket output stream (private field) and send the interim response ourselves, only
   * once we have decided to read the body. Rejections (413/411/503) are sent as a final response instead,
   * with Connection: close, so the client never sends the body.
   */
  private fun sendContinueIfExpected(session: IHTTPSession, headers: Map<String, String>) {
    if (headers["expect"]?.equals("100-continue", ignoreCase = true) != true) return
    try {
      // Kept by proguard-rules.pro; fall back to "the only OutputStream field" if the name ever changes.
      val field = session.javaClass.declaredFields.firstOrNull { it.name == "outputStream" }
        ?: session.javaClass.declaredFields.single { OutputStream::class.java.isAssignableFrom(it.type) }
      field.isAccessible = true
      val out = field.get(session) as OutputStream
      out.write("HTTP/1.1 100 Continue\r\n\r\n".toByteArray(Charsets.US_ASCII))
      out.flush()
    } catch (e: Exception) {
      Log.w(TAG, "could not send 100 Continue: ${e.message}")
    }
  }

  private fun copyExactly(input: InputStream, out: OutputStream, length: Long) {
    val buf = ByteArray(64 * 1024)
    var remaining = length
    while (remaining > 0) {
      val n = input.read(buf, 0, minOf(buf.size.toLong(), remaining).toInt())
      if (n < 0) throw IOException("client closed after ${length - remaining} of $length bytes")
      out.write(buf, 0, n)
      remaining -= n
    }
  }

  private fun readFully(input: InputStream, buf: ByteArray) {
    var off = 0
    while (off < buf.size) {
      val n = input.read(buf, off, buf.size - off)
      if (n < 0) throw IOException("client closed after $off of ${buf.size} bytes")
      off += n
    }
  }

  private fun parseQuery(q: String?): Map<String, String> {
    if (q.isNullOrEmpty()) return emptyMap()
    val out = LinkedHashMap<String, String>()
    for (pair in q.split('&')) {
      if (pair.isEmpty()) continue
      val i = pair.indexOf('=')
      val k = if (i >= 0) pair.substring(0, i) else pair
      val v = if (i >= 0) pair.substring(i + 1) else ""
      try {
        out[URLDecoder.decode(k, "UTF-8")] = URLDecoder.decode(v, "UTF-8")
      } catch (_: Exception) {
        // malformed %-escape: keep it raw
        out[k] = v
      }
    }
    return out
  }

  private class DeleteOnCloseInputStream(private val file: File) : FilterInputStream(FileInputStream(file)) {
    override fun close() {
      try { super.close() } finally { file.delete() }
    }
  }
}
