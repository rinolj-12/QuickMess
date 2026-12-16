package com.rinol.quickmess.nativeapp

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

class QuickMessNativeModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("React context unavailable")

  private fun emitToJs(name: String, body: Map<String, Any?>) {
    try {
      sendEvent(name, body)
    } catch (_: Throwable) {
      // JS runtime may not be attached yet
    }
  }

  override fun definition() = ModuleDefinition {
    Name("QuickMessNative")

    Events("onApkDownloadProgress")

    AsyncFunction("updateWidgetState") {
      dailyAllowanceText: String,
      walletBalanceText: String,
      slotStatusText: String,
      updatedAtText: String ->
      QuickMessWidgetState.save(
        context,
        dailyAllowanceText,
        walletBalanceText,
        slotStatusText,
        updatedAtText,
      )
      QuickMessWidgetState.refreshAllWidgets(context)
      return@AsyncFunction true
    }

    AsyncFunction("setAppIconAccent") { accentId: String ->
      val pm = context.packageManager
      val pkg = context.packageName
      val aliasMap = mapOf(
        "orange" to "$pkg.MainActivityAliasOrange",
        "blue" to "$pkg.MainActivityAliasBlue",
        "emerald" to "$pkg.MainActivityAliasEmerald",
        "rose" to "$pkg.MainActivityAliasRose",
        "violet" to "$pkg.MainActivityAliasViolet",
        "mono" to "$pkg.MainActivityAliasMono",
      )
      val normalized = accentId.trim().lowercase()
      val targetKey = if (aliasMap.containsKey(normalized)) normalized else "orange"
      val targetClass = aliasMap[targetKey] ?: return@AsyncFunction false
      val targetComponent = ComponentName(pkg, targetClass)

      if (pm.getComponentEnabledSetting(targetComponent) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
        return@AsyncFunction true
      }

      aliasMap.forEach { (key, className) ->
        val component = ComponentName(pkg, className)
        val desiredState = if (key == targetKey) {
          PackageManager.COMPONENT_ENABLED_STATE_ENABLED
        } else {
          PackageManager.COMPONENT_ENABLED_STATE_DISABLED
        }
        if (pm.getComponentEnabledSetting(component) != desiredState) {
          pm.setComponentEnabledSetting(
            component,
            desiredState,
            PackageManager.DONT_KILL_APP,
          )
        }
      }
      return@AsyncFunction true
    }

    AsyncFunction("canRequestPackageInstalls") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        return@AsyncFunction context.packageManager.canRequestPackageInstalls()
      }
      return@AsyncFunction true
    }

    AsyncFunction("openInstallUnknownAppsSettings") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        return@AsyncFunction true
      }
      val activity = appContext.currentActivity
      val targetCtx: Context = activity ?: context
      val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
        data = Uri.parse("package:${context.packageName}")
        if (activity == null) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      return@AsyncFunction try {
        targetCtx.startActivity(intent)
        true
      } catch (_: Throwable) {
        false
      }
    }

    AsyncFunction("installDownloadedApk") { filePath: String ->
      val file = File(filePath)
      if (!file.exists()) {
        return@AsyncFunction mapOf("status" to "error", "message" to "APK file not found")
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
        return@AsyncFunction mapOf("status" to "needs_permission", "filePath" to file.absolutePath)
      }
      return@AsyncFunction try {
        launchApkInstaller(file)
        mapOf("status" to "installing", "filePath" to file.absolutePath)
      } catch (t: Throwable) {
        mapOf("status" to "error", "message" to (t.message ?: "Failed to launch installer"))
      }
    }

    AsyncFunction("downloadAndInstallApk") { url: String, fileName: String, promise: Promise ->
      Thread {
        var conn: HttpURLConnection? = null
        try {
          val updatesDir = File(context.cacheDir, "updates")
          if (!updatesDir.exists()) updatesDir.mkdirs()
          updatesDir.listFiles()?.forEach { existing ->
            if (existing.isFile && existing.name.endsWith(".apk")) {
              existing.delete()
            }
          }

          val safeName = fileName.replace(Regex("[^A-Za-z0-9._-]"), "_").let {
            if (it.endsWith(".apk")) it else "$it.apk"
          }
          val outFile = File(updatesDir, safeName)

          var currentUrl = url
          var redirects = 0
          while (redirects < 6) {
            val c = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
              instanceFollowRedirects = false
              connectTimeout = 15000
              readTimeout = 30000
              setRequestProperty("User-Agent", "QuickMess-Updater")
              setRequestProperty("Accept", "application/vnd.android.package-archive,application/octet-stream,*/*")
            }
            val code = c.responseCode
            if (code in 300..399) {
              val loc = c.getHeaderField("Location")
              c.disconnect()
              if (loc.isNullOrBlank()) {
                throw IllegalStateException("Redirect without Location header")
              }
              currentUrl = loc
              redirects++
              continue
            }
            conn = c
            break
          }

          val activeConn = conn ?: throw IllegalStateException("Too many redirects")
          val code = activeConn.responseCode
          if (code !in 200..299) {
            throw IllegalStateException("Download failed (HTTP $code)")
          }

          val contentLength = activeConn.contentLengthLong
          var bytesReadTotal = 0L
          var lastEmitMs = 0L
          val buf = ByteArray(16 * 1024)

          activeConn.inputStream.use { input ->
            FileOutputStream(outFile).use { output ->
              while (true) {
                val read = input.read(buf)
                if (read <= 0) break
                output.write(buf, 0, read)
                bytesReadTotal += read
                val now = System.currentTimeMillis()
                if (now - lastEmitMs >= 80 || (contentLength > 0 && bytesReadTotal >= contentLength)) {
                  lastEmitMs = now
                  val progress = if (contentLength > 0) {
                    (bytesReadTotal.toDouble() / contentLength.toDouble()).coerceIn(0.0, 1.0)
                  } else {
                    -1.0
                  }
                  emitToJs("onApkDownloadProgress", mapOf(
                    "bytesRead" to bytesReadTotal.toDouble(),
                    "contentLength" to contentLength.toDouble(),
                    "progress" to progress
                  ))
                }
              }
              output.flush()
            }
          }

          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
            promise.resolve(mapOf("status" to "needs_permission", "filePath" to outFile.absolutePath))
            return@Thread
          }

          launchApkInstaller(outFile)
          promise.resolve(mapOf("status" to "installing", "filePath" to outFile.absolutePath))
        } catch (t: Throwable) {
          promise.resolve(mapOf("status" to "error", "message" to (t.message ?: "Download failed")))
        } finally {
          conn?.disconnect()
        }
      }.start()
    }
  }

  private fun launchApkInstaller(file: File) {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
    val activity = appContext.currentActivity
    val targetCtx: Context = activity ?: context
    val intent = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(uri, "application/vnd.android.package-archive")
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      if (activity == null) {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    }
    targetCtx.startActivity(intent)
  }
}
