package org.crabcore.u1control.moonraker

import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.Closeable
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketException
import kotlin.concurrent.thread

class MoonrakerCredentialsTest {
  @Test
  fun sendsApiKeyOnlyToTheApprovedMoonrakerOriginAndPath() {
    val other = EchoServer()
    val printer = EchoServer("${other.base}/printer/objects/query")
    val base = printer.base
    val otherBase = other.base
    try {
      MoonrakerCredentials.replace(mapOf("$base/proxy" to "key-1", otherBase to "key-2"))
      val client = MoonrakerCredentials.protect(OkHttpClient.Builder()).build()
      fun get(url: String): String = client.newCall(Request.Builder().url(url).build()).execute().use {
        assertEquals(200, it.code)
        it.body!!.string()
      }
      assertEquals("key-1", get("$base/proxy/access/oneshot_token"))
      assertEquals("", get("$base/printer/objects/query"))
      assertEquals("", get("$base/proxy/webcam/stream"))
      assertEquals("", get("$base/proxy/server/redirect"))
      assertEquals("key-2", get("$otherBase/printer/objects/query"))
      MoonrakerCredentials.replace(emptyMap())
      assertEquals("", get("$base/proxy/server/info"))
    } finally {
      MoonrakerCredentials.replace(emptyMap())
      printer.close()
      other.close()
    }
  }

  private class EchoServer(redirect: String? = null) : Closeable {
    private val listener = ServerSocket(0, 10, InetAddress.getByName("127.0.0.1"))
    val base = "http://127.0.0.1:${listener.localPort}"

    init {
      thread(isDaemon = true) {
        while (!listener.isClosed) {
          val socket = try {
            listener.accept()
          } catch (_: SocketException) {
            break
          }
          socket.use {
            it.soTimeout = 4000
            val input = it.getInputStream().bufferedReader()
            val path = input.readLine().orEmpty().split(' ').getOrElse(1) { "" }
            val body = generateSequence(input::readLine).takeWhile(String::isNotBlank)
              .firstOrNull { header -> header.startsWith("X-Api-Key:", ignoreCase = true) }
              ?.substringAfter(':')?.trim().orEmpty()
            val response = if (redirect != null && path.endsWith("/redirect")) {
              "HTTP/1.1 302 Found\r\nLocation: $redirect\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            } else {
              "HTTP/1.1 200 OK\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n$body"
            }
            it.getOutputStream().write(response.toByteArray(Charsets.US_ASCII))
          }
        }
      }
    }

    override fun close() = listener.close()
  }
}
