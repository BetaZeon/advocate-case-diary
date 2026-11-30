package expo.modules.localserver

import android.Manifest
import android.os.Build
import android.os.Bundle
import expo.modules.interfaces.permissions.Permissions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class StartOptions : Record {
  @Field val port: Int = 8080
  @Field val assetsDir: String = "web"
  /** Absolute folder with an unpacked web portal (from an OTA update); null → APK assets. */
  @Field val webRootPath: String? = null
}

class RespondOptions : Record {
  @Field val status: Int = 200
  @Field val headers: Map<String, String> = emptyMap()
  @Field val bodyText: String? = null
  @Field val bodyFilePath: String? = null
  @Field val deleteFileAfter: Boolean = false
}

class LocalServerModule : Module(), JsBridge {
  @Volatile private var requestListeners = false

  override fun hasRequestListener(): Boolean = requestListeners
  override fun emitRequest(body: Bundle) = sendEvent("onRequest", body)
  override fun emitState(body: Bundle) = sendEvent("onStateChange", body)

  private fun addressesPayload() = NetworkAddresses.list().map { mapOf("iface" to it.iface, "ip" to it.ip, "kind" to it.kind) }

  override fun definition() = ModuleDefinition {
    Name("LocalServer")

    Events("onRequest", "onStateChange")

    OnCreate {
      LocalServerController.bridge = this@LocalServerModule
    }

    OnStartObserving("onRequest") { requestListeners = true }
    OnStopObserving("onRequest") { requestListeners = false }

    OnDestroy {
      // The JS runtime is going away (reload / app destroyed): nobody can answer /api any more.
      if (LocalServerController.bridge === this@LocalServerModule) LocalServerController.bridge = null
      LocalServerController.stop("destroyed")
    }

    AsyncFunction("start") { options: StartOptions ->
      val ctx = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      LocalServerController.bridge = this@LocalServerModule
      val port = LocalServerController.start(ctx, options.port, options.assetsDir, options.webRootPath)
      mapOf("port" to port, "addresses" to addressesPayload())
    }

    AsyncFunction("stop") {
      LocalServerController.stop("stopped")
    }

    Function("isRunning") { LocalServerController.isRunning }

    Function("getPort") { LocalServerController.port.takeIf { it > 0 } }

    AsyncFunction("getAddresses") { addressesPayload() }

    Function("respond") { id: String, res: RespondOptions ->
      LocalServerController.respond(
        id,
        ResponseSpec(res.status, res.headers, res.bodyText, res.bodyFilePath, res.deleteFileAfter),
      )
    }

    AsyncFunction("requestNotificationPermission") { promise: Promise ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
        promise.resolve(mapOf("status" to "granted", "granted" to true, "canAskAgain" to true, "expires" to "never"))
      } else {
        Permissions.askForPermissionsWithPermissionsManager(appContext.permissions, promise, Manifest.permission.POST_NOTIFICATIONS)
      }
    }
  }
}
