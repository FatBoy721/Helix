package org.crabcore.u1control.notifications

import android.app.NotificationManager
import android.content.Intent
import androidx.core.content.ContextCompat
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.uimanager.ViewManager

class PrintProgressModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {
  override fun getName() = "HelixPrintProgress"

  @ReactMethod
  fun start(printerId: String, printerName: String, filename: String, endpoints: ReadableArray) {
    if (!context.getSystemService(NotificationManager::class.java).areNotificationsEnabled()) return
    val urls = ArrayList((0 until endpoints.size()).mapNotNull(endpoints::getString))
    val intent = Intent(context, PrintProgressService::class.java)
      .putExtra(PrintProgressService.EXTRA_PRINTER_ID, printerId)
      .putExtra(PrintProgressService.EXTRA_PRINTER_NAME, printerName)
      .putExtra(PrintProgressService.EXTRA_FILENAME, filename)
      .putStringArrayListExtra(PrintProgressService.EXTRA_ENDPOINTS, urls)
    try {
      ContextCompat.startForegroundService(context, intent)
    } catch (_: IllegalStateException) {
      // Android can move the app into the background before this call reaches the native thread.
    }
  }

  @ReactMethod
  fun stopUnlessTracking(printerId: String) {
    if (PrintProgressService.trackedPrinterId != printerId || printerId.isBlank()) {
      context.stopService(Intent(context, PrintProgressService::class.java))
    }
  }
}

class PrintProgressPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(PrintProgressModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
