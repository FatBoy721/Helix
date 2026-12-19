package org.crabcore.u1control.notifications

import org.json.JSONObject
import kotlin.math.roundToInt

internal data class PrintProgressStatus(val file: String, val detail: String, val percent: Int?) {
  companion object {
    fun fromMoonraker(status: JSONObject): PrintProgressStatus? {
      val stats = status.getJSONObject("print_stats")
      val state = stats.getString("state")
      if (state != "printing" && state != "paused") return null

      val file = stats.optString("filename").substringAfterLast('/').ifBlank { "Print job" }
      val info = stats.optJSONObject("info")
      val layer = info?.optInt("current_layer", -1) ?: -1
      val total = info?.optInt("total_layer") ?: 0
      val layerLabel = if (total > 0 && layer in 1..total) "Layer $layer/$total" else null
      val display = status.optJSONObject("display_status")
      val phase = phase(status.optJSONObject("machine_state_manager"))
      val starting = state == "printing" && layerLabel == null && (phase != null ||
        (stats.optDouble("print_duration") == 0.0 && stats.optDouble("filament_used") == 0.0))
      val ratio = status.optJSONObject("virtual_sdcard")?.optDouble("progress")
        ?.takeIf { it.isFinite() && it in 0.0..1.0 }
        ?: display?.optDouble("progress")?.takeIf { it.isFinite() && it in 0.0..1.0 }
        ?: layerLabel?.let { layer.toDouble() / total }
      val percent = if (starting) null else ratio?.let { (it * 100).roundToInt().coerceIn(0, 99) }
      val detail = when {
        state == "paused" -> layerLabel?.let { "Paused · $it" } ?: "Paused"
        phase != null -> phase
        starting -> display?.takeUnless { it.isNull("message") }?.optString("message")
          ?.trim()?.takeIf(String::isNotEmpty) ?: "Preparing print"
        layerLabel != null -> layerLabel
        percent != null -> "$percent% complete"
        else -> "Printing"
      }
      return PrintProgressStatus(file, detail, percent)
    }

    // Snapmaker's U1 exposes numeric ActionCode values through Klipper's machine_state_manager.
    private fun phase(machine: JSONObject?): String? = when (machine?.optInt("action_code") ?: 0) {
      1 -> "Homing"
      2, 136 -> "Checking the build plate"
      3 -> "Preheating the chamber"
      128 -> "Restoring print"
      130 -> "Resuming print"
      131, 133 -> "Loading filament"
      132 -> "Checking filament"
      134 -> "Purging filament"
      135 -> "Unloading filament"
      in 196..199 -> "Calibrating tool offsets"
      200 -> "Cleaning the nozzle"
      201 -> "Cooling the nozzle"
      256, 258 -> "Leveling the bed"
      257 -> "Preheating the bed"
      in 320..323 -> "Calibrating flow"
      384 -> "Calibrating vibration"
      else -> null
    }
  }
}
