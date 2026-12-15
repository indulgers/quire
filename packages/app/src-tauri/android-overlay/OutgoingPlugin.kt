package app.quire.flow

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.ClipData
import android.content.Intent
import android.webkit.MimeTypeMap
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.io.File

@InvokeArg
class OutgoingArgs {
    var action: String = "share"
    var path: String? = null
    var mime: String = ""
    var title: String = ""
    var text: String = ""
}

@TauriPlugin
class OutgoingPlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun present(invoke: Invoke) {
        val args = invoke.parseArgs(OutgoingArgs::class.java)
        activity.runOnUiThread {
            try {
                val send = Intent(Intent.ACTION_SEND)
                val path = args.path
                if (args.text.isNotEmpty()) send.putExtra(Intent.EXTRA_TEXT, args.text)
                if (path == null) {
                    send.type = "text/plain"
                    if (args.title.isNotEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, args.title)
                } else {
                    val file = File(path).canonicalFile
                    require(file.parentFile?.parentFile == File(activity.cacheDir, "quire-share").canonicalFile)
                    val uri = FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", file)
                    val mime = args.mime.takeIf { it.isNotEmpty() && it != "application/octet-stream" }
                        ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase())
                        ?: "application/octet-stream"
                    val clip = ClipData.newRawUri(file.name, uri)
                    send.type = mime
                    send.putExtra(Intent.EXTRA_STREAM, uri)
                    send.clipData = clip
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    if (args.action == "export") {
                        val create = Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        create.type = mime
                        create.putExtra(Intent.EXTRA_TITLE, file.name)
                        startActivityForResult(invoke, create, "exportResult")
                        return@runOnUiThread
                    }
                    if (args.action == "open") {
                        val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime)
                        view.clipData = clip
                        view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        try {
                            activity.startActivity(view)
                            invoke.resolve()
                            return@runOnUiThread
                        } catch (_: ActivityNotFoundException) {
                            // A receiving app may support SEND without an ACTION_VIEW filter.
                        }
                    }
                }
                val chooser = Intent.createChooser(send, "分享到其他应用")
                chooser.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(activity, ShareIntakeActivity::class.java)))
                activity.startActivity(chooser)
                invoke.resolve()
            } catch (error: Exception) {
                invoke.reject(error.localizedMessage ?: "无法打开系统应用")
            }
        }
    }

    @ActivityCallback
    fun exportResult(invoke: Invoke, result: ActivityResult) {
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            invoke.resolve()
            return
        }
        Thread {
            try {
                val source = File(requireNotNull(invoke.parseArgs(OutgoingArgs::class.java).path))
                source.inputStream().use { input ->
                    requireNotNull(activity.contentResolver.openOutputStream(uri)).use { output -> input.copyTo(output) }
                }
                invoke.resolve()
            } catch (error: Exception) {
                invoke.reject(error.localizedMessage ?: "导出失败")
            }
        }.start()
    }
}
