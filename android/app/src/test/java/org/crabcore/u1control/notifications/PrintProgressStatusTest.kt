package org.crabcore.u1control.notifications

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PrintProgressStatusTest {
  @Test fun u1PreparationShowsTheReportedAction() {
    val status = JSONObject("""{
      "print_stats":{"state":"printing","filename":"folder/Bench.gcode"},
      "virtual_sdcard":{"progress":0.04},
      "machine_state_manager":{"action_code":1}
    }""")
    assertEquals(PrintProgressStatus("Bench.gcode", "Homing", null), PrintProgressStatus.fromMoonraker(status))
    status.getJSONObject("machine_state_manager").put("action_code", 322)
    assertEquals("Calibrating flow", PrintProgressStatus.fromMoonraker(status)?.detail)
  }

  @Test fun layersAndPauseKeepTheNativeProgressValue() {
    val status = JSONObject("""{
      "print_stats":{"state":"printing","filename":"Bench.gcode","info":{"current_layer":4,"total_layer":10}},
      "virtual_sdcard":{"progress":0.42}
    }""")
    assertEquals(PrintProgressStatus("Bench.gcode", "Layer 4/10", 42), PrintProgressStatus.fromMoonraker(status))
    status.getJSONObject("print_stats").put("state", "paused")
    assertEquals(PrintProgressStatus("Bench.gcode", "Paused · Layer 4/10", 42), PrintProgressStatus.fromMoonraker(status))
    status.getJSONObject("print_stats").put("state", "complete")
    assertNull(PrintProgressStatus.fromMoonraker(status))
  }
}
