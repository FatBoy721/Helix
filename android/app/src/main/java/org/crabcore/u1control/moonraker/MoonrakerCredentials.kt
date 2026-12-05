package org.crabcore.u1control.moonraker

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.uimanager.ViewManager
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.util.concurrent.TimeUnit

internal object MoonrakerCredentials {
  const val HEADER = "X-Api-Key"
  private val apiPaths = setOf("access", "machine", "printer", "server")
  @Volatile private var routes = emptyMap<HttpUrl, String>()

  fun replace(keys: Map<String, String>) {
    routes = keys.mapNotNull { (base, key) ->
      val url = base.toHttpUrlOrNull() ?: return@mapNotNull null
      if (url.username.isNotEmpty() || url.password.isNotEmpty() || url.query != null || url.fragment != null ||
        key.isEmpty() || key.length > 256 || key.any { it !in '!'..'~' }) return@mapNotNull null
      url to key
    }.toMap()
  }

  fun keyFor(url: HttpUrl): String? {
    val route = routes.entries.filter { (base, _) ->
      base.scheme == url.scheme && base.host == url.host && base.port == url.port &&
        url.encodedPath.startsWith(base.encodedPath.trimEnd('/') + "/") &&
        url.encodedPath.removePrefix(base.encodedPath.trimEnd('/') + "/").substringBefore('/') in apiPaths
    }.maxByOrNull { (base, _) -> base.encodedPath.length }
    return route?.value
  }

  fun protect(builder: OkHttpClient.Builder): OkHttpClient.Builder =
    builder.addNetworkInterceptor(Interceptor { chain ->
      val request = chain.request()
      // Re-evaluate each network hop. A redirect to a new route must never receive a key.
      val key = keyFor(request.url).takeIf { request.url == chain.call().request().url }
      chain.proceed(if (key == null) request else request.newBuilder().header(HEADER, key).build())
    })
}

class MoonrakerCredentialsModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {
  override fun getName() = "HelixMoonrakerCredentials"

  @ReactMethod
  fun replaceRoutes(routes: ReadableMap, promise: Promise) {
    val iterator = routes.keySetIterator()
    val keys = buildMap {
      while (iterator.hasNextKey()) {
        val route = iterator.nextKey()
        routes.getString(route)?.let { put(route, it) }
      }
    }
    MoonrakerCredentials.replace(keys)
    promise.resolve(null)
  }

  @ReactMethod
  fun download(url: String, localUri: String, promise: Promise) {
    Thread({
      try {
        val validatedUrl = requireNotNull(url.toHttpUrlOrNull())
        require(MoonrakerCredentials.keyFor(validatedUrl) != null)
        val target = File(java.net.URI(localUri)).canonicalFile
        require(target.parentFile == context.cacheDir.canonicalFile)
        val temporary = File.createTempFile("moonraker-", ".download", context.cacheDir)
        try {
          val request = Request.Builder().url(validatedUrl).build()
          downloadClient.newCall(request).execute().use { response ->
            check(response.isSuccessful) { "Moonraker download failed (HTTP ${response.code})." }
            val body = checkNotNull(response.body)
            body.byteStream().use { input -> temporary.outputStream().use { output -> input.copyTo(output) } }
          }
          check(temporary.renameTo(target)) { "Could not save the Moonraker file." }
        } finally {
          temporary.delete()
        }
        promise.resolve(localUri)
      } catch (error: Exception) {
        promise.reject("moonraker-download-failed", error.message ?: "Moonraker download failed.")
      }
    }, "helix-moonraker-download").start()
  }

  private val downloadClient by lazy {
    MoonrakerCredentials.protect(OkHttpClient.Builder())
      .followRedirects(false)
      .connectTimeout(10, TimeUnit.SECONDS)
      .readTimeout(30, TimeUnit.SECONDS)
      .build()
  }
}

class MoonrakerCredentialsPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(MoonrakerCredentialsModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
