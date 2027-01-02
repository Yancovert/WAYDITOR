package __PACKAGE__

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class ApkUpdaterBridge(
  private val activity: Activity,
  private val webView: WebView
) {
  private val executor = Executors.newSingleThreadExecutor()
  private val running = AtomicBoolean(false)

  @JavascriptInterface
  fun isAvailable(): Boolean = true

  @JavascriptInterface
  fun startUpdate(apkUrl: String?, sha256Url: String?, assetName: String?) {
    if (!running.compareAndSet(false, true)) {
      emit("error", message = "An update is already in progress.")
      return
    }
    val cleanApkUrl = apkUrl?.trim().orEmpty()
    val cleanSumsUrl = sha256Url?.trim().orEmpty()
    val cleanName = assetName?.trim().orEmpty()

    if (!isAllowedInitialUrl(cleanApkUrl) || !isAllowedInitialUrl(cleanSumsUrl)) {
      running.set(false)
      emit("error", message = "Blocked untrusted update URL.")
      return
    }
    if (!ASSET_NAME_REGEX.matches(cleanName)) {
      running.set(false)
      emit("error", message = "Invalid APK asset name.")
      return
    }

    executor.execute {
      try {
        if (needsInstallPermission()) {
          openUnknownSourcesSettings()
          emit(
            "permission",
            message = "Allow installing apps from WAYDITOR in Settings, then tap Update again."
          )
          return@execute
        }

        emit("checksum", message = "Fetching SHA-256 checksum...")
        val expectedHash = fetchExpectedSha256(cleanSumsUrl, cleanName)

        val updatesDir = File(activity.applicationContext.cacheDir, "updates")
        if (!updatesDir.exists() && !updatesDir.mkdirs()) {
          throw IllegalStateException("Could not create update cache directory.")
        }
        updatesDir.listFiles()?.forEach { file ->
          if (file.isFile && (file.name.endsWith(".apk") || file.name.endsWith(".part"))) {
            file.delete()
          }
        }

        val partFile = File(updatesDir, "update.apk.part")
        val apkFile = File(updatesDir, "update.apk")

        val actualHash = downloadAndHash(cleanApkUrl, partFile)
        emit("verifying", message = "Verifying SHA-256 checksum...")

        if (!MessageDigest.isEqual(
            actualHash.toByteArray(Charsets.US_ASCII),
            expectedHash.toByteArray(Charsets.US_ASCII)
          )
        ) {
          partFile.delete()
          throw SecurityException("SHA-256 mismatch - download discarded.")
        }

        if (apkFile.exists()) apkFile.delete()
        if (!partFile.renameTo(apkFile)) {
          partFile.delete()
          throw IllegalStateException("Could not finalize downloaded APK.")
        }

        if (needsInstallPermission()) {
          openUnknownSourcesSettings()
          emit(
            "permission",
            message = "Allow installing apps from WAYDITOR in Settings, then tap Update again."
          )
          return@execute
        }

        launchInstaller(apkFile)
      } catch (e: Exception) {
        val msg = e.message?.takeIf { it.isNotBlank() } ?: "Android update failed."
        emit("error", message = msg)
      } finally {
        running.set(false)
      }
    }
  }

  private fun needsInstallPermission(): Boolean {
    return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
      !activity.packageManager.canRequestPackageInstalls()
  }

  private fun openUnknownSourcesSettings() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    activity.runOnUiThread {
      if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
      val intent = Intent(
        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
        Uri.parse("package:${activity.packageName}")
      ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        activity.startActivity(intent)
      } catch (_: Exception) {
        emit("error", message = "Could not open Android install permission settings.")
      }
    }
  }

  private fun launchInstaller(apkFile: File) {
    activity.runOnUiThread {
      if (activity.isFinishing || activity.isDestroyed) {
        emit("error", message = "App closed before opening installer.")
        return@runOnUiThread
      }
      try {
        val authority = "${activity.packageName}.updater.fileprovider"
        val uri = FileProvider.getUriForFile(activity, authority, apkFile)
        val intent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(uri, "application/vnd.android.package-archive")
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        activity.startActivity(intent)
        emit("installing", message = "Installer opened. Confirm to update.")
      } catch (e: Exception) {
        val msg = e.message?.takeIf { it.isNotBlank() } ?: "Could not launch Android installer."
        emit("error", message = msg)
      }
    }
  }

  private fun openConnectionFollowingRedirects(rawUrl: String): HttpURLConnection {
    var current = URL(rawUrl)
    for (hop in 0..MAX_REDIRECTS) {
      if (!current.protocol.equals("https", ignoreCase = true)) {
        throw SecurityException("Only HTTPS update URLs are allowed.")
      }
      val host = current.host.lowercase(Locale.US)
      if (hop == 0 && !isAllowedInitialHost(host)) {
        throw SecurityException("Blocked untrusted update host: $host")
      }
      if (!isAllowedRedirectHost(host)) {
        throw SecurityException("Blocked untrusted redirect host: $host")
      }

      val conn = (current.openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = 15_000
        readTimeout = 30_000
        requestMethod = "GET"
        setRequestProperty("User-Agent", "WAYDITOR-Android-Updater")
      }

      val code = conn.responseCode
      if (code in listOf(301, 302, 303, 307, 308)) {
        val location = conn.getHeaderField("Location")
        conn.disconnect()
        if (location.isNullOrBlank()) {
          throw IllegalStateException("Redirect missing Location header.")
        }
        current = URL(current, location)
        continue
      }
      if (code !in 200..299) {
        conn.disconnect()
        throw IllegalStateException("Download failed (HTTP $code).")
      }
      return conn
    }
    throw IllegalStateException("Too many redirects while downloading update.")
  }

  private fun fetchExpectedSha256(sumsUrl: String, assetName: String): String {
    val conn = openConnectionFollowingRedirects(sumsUrl)
    try {
      val body = ByteArrayOutputStream()
      BufferedInputStream(conn.inputStream).use { input ->
        val buf = ByteArray(4096)
        var total = 0
        while (true) {
          val n = input.read(buf)
          if (n == -1) break
          total += n
          if (total > MAX_SUMS_BYTES) {
            throw IllegalStateException("SHA256SUMS.txt exceeded size limit.")
          }
          body.write(buf, 0, n)
        }
      }
      val text = body.toString("UTF-8")
      for (line in text.lineSequence()) {
        val match = SUM_LINE_REGEX.matchEntire(line.trim()) ?: continue
        if (match.groupValues[2] == assetName) {
          return match.groupValues[1].lowercase(Locale.US)
        }
      }
      throw IllegalStateException("Checksum for $assetName not found in SHA256SUMS.txt.")
    } finally {
      conn.disconnect()
    }
  }

  private fun downloadAndHash(apkUrl: String, destFile: File): String {
    val conn = openConnectionFollowingRedirects(apkUrl)
    try {
      val total = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        conn.contentLengthLong
      } else {
        conn.contentLength.toLong()
      }
      if (total > MAX_APK_BYTES) {
        throw IllegalStateException("APK exceeds safety size limit.")
      }
      val digest = MessageDigest.getInstance("SHA-256")
      var downloaded = 0L
      var lastEmitMs = 0L

      emit("downloading", downloaded = 0L, total = total)

      BufferedInputStream(conn.inputStream).use { input ->
        FileOutputStream(destFile).use { output ->
          val buf = ByteArray(16 * 1024)
          while (true) {
            val n = input.read(buf)
            if (n == -1) break
            downloaded += n
            if (downloaded > MAX_APK_BYTES) {
              throw IllegalStateException("APK exceeds safety size limit.")
            }
            output.write(buf, 0, n)
            digest.update(buf, 0, n)

            val now = System.currentTimeMillis()
            if (now - lastEmitMs >= 120L) {
              lastEmitMs = now
              emit("downloading", downloaded = downloaded, total = total)
            }
          }
          output.fd.sync()
        }
      }

      emit("downloading", downloaded = downloaded, total = if (total > 0L) total else downloaded)
      return toHex(digest.digest())
    } finally {
      conn.disconnect()
    }
  }

  private fun emit(event: String, downloaded: Long = 0L, total: Long = -1L, message: String = "") {
    val payload = JSONObject()
      .put("event", event)
      .put("downloaded", downloaded)
      .put("total", total)
      .put("message", message)
      .toString()
      .replace("\u2028", "\\u2028")
      .replace("\u2029", "\\u2029")
    webView.post {
      webView.evaluateJavascript(
        "window.__wayditorAndroidUpdateEvent && window.__wayditorAndroidUpdateEvent($payload);",
        null
      )
    }
  }

  companion object {
    private const val MAX_REDIRECTS = 6
    private const val MAX_SUMS_BYTES = 64 * 1024
    private const val MAX_APK_BYTES = 300L * 1024L * 1024L
    private const val RELEASE_PATH_PREFIX = "/Yancovert/WAYDITOR/releases/download/"
    private val ASSET_NAME_REGEX = Regex("^[A-Za-z0-9._-]+\\.apk$")
    private val SUM_LINE_REGEX = Regex("^([0-9a-fA-F]{64})\\s+\\*?(.+)$")
    private val HEX_CHARS = "0123456789abcdef".toCharArray()

    private fun isAllowedInitialHost(host: String): Boolean = host == "github.com"

    private fun isAllowedRedirectHost(host: String): Boolean {
      return host == "github.com" || host.endsWith(".githubusercontent.com")
    }

    private fun isAllowedInitialUrl(raw: String): Boolean {
      return try {
        val url = URL(raw)
        url.protocol.equals("https", ignoreCase = true) &&
          isAllowedInitialHost(url.host.lowercase(Locale.US)) &&
          url.path.startsWith(RELEASE_PATH_PREFIX)
      } catch (_: Exception) {
        false
      }
    }

    private fun toHex(bytes: ByteArray): String {
      val out = CharArray(bytes.size * 2)
      for (i in bytes.indices) {
        val v = bytes[i].toInt() and 0xff
        out[i * 2] = HEX_CHARS[v ushr 4]
        out[i * 2 + 1] = HEX_CHARS[v and 0x0f]
      }
      return String(out)
    }
  }
}
