package app.quire.flow

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.os.Process
import android.provider.OpenableColumns
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

internal object ShareSignal {
    var ready: (() -> Unit)? = null
}

class ShareIntakeActivity : Activity() {
    private var saving = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        receive(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        receive(intent)
    }

    private fun receive(intent: Intent) {
        saving++
        Thread {
            val saved = runCatching { save(intent) }.isSuccess
            runOnUiThread {
                if (saved) ShareSignal.ready?.invoke()
                Toast.makeText(this, if (saved) "已存入 Quire" else "分享保存失败", Toast.LENGTH_SHORT).show()
                if (--saving == 0) finish()
            }
        }.start()
    }

    @Suppress("DEPRECATION")
    private fun save(intent: Intent) {
        require(intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_SEND_MULTIPLE)
        val id = UUID.randomUUID().toString()
        val staging = File(cacheDir, "share-$id")
        check(staging.mkdir())
        try {
            val parts = JSONArray()
            fun addFile(name: String, mime: String, write: (File) -> Unit) {
                val file = File(staging, parts.length().toString())
                write(file)
                parts.put(JSONObject().put("kind", "file").put("name", name).put("mime", mime).put("size", file.length()))
            }
            val clips = intent.clipData
            val items = (0 until (clips?.itemCount ?: 0)).map { clips!!.getItemAt(it) }
            fun strings(key: String): List<String> = when (val value = intent.extras?.get(key)) {
                is CharSequence -> listOf(value.toString())
                is List<*> -> value.filterIsInstance<CharSequence>().map { it.toString() }
                else -> emptyList()
            }
            fun addText(text: String?, html: String?) {
                val markup = html ?: text?.takeIf { intent.type == "text/html" }
                if (markup != null) addFile("Shared.html", "text/html") { it.writeText(markup) }
                else if (!text.isNullOrBlank()) parts.put(JSONObject().put("kind", "text").put("value", text))
            }
            val texts = strings(Intent.EXTRA_TEXT)
            val html = strings(Intent.EXTRA_HTML_TEXT)
            if (texts.isEmpty() && html.isEmpty()) {
                for (item in items) addText(item.text?.toString(), item.htmlText)
            } else {
                for (i in 0 until maxOf(texts.size, html.size)) addText(texts.getOrNull(i), html.getOrNull(i))
            }
            val streams = if (intent.action == Intent.ACTION_SEND_MULTIPLE)
                intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            else listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
            for (uri in (streams + items.mapNotNull { it.uri }).distinct()) {
                if (uri.scheme == "https" || uri.scheme == "http") {
                    if (uri.toString() !in texts) addText(uri.toString(), null)
                    continue
                }
                require(uri.scheme == "content" && uri.authority?.substringAfterLast('@') != "$packageName.fileprovider")
                require(checkUriPermission(uri, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_READ_URI_PERMISSION) == PackageManager.PERMISSION_GRANTED)
                val name = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                    if (it.moveToFirst()) it.getString(0) else null
                } ?: "Attachment"
                addFile(name, contentResolver.getType(uri) ?: "application/octet-stream") { file ->
                    requireNotNull(contentResolver.openInputStream(uri)).use { input ->
                        file.outputStream().use { output -> input.copyTo(output) }
                    }
                }
            }
            require(parts.length() > 0)
            File(staging, "parts.json").writeText(parts.toString())
            val inbox = File(filesDir, "pending-shares")
            check(inbox.mkdirs() || inbox.isDirectory)
            check(staging.renameTo(File(inbox, id)))
        } finally {
            staging.deleteRecursively()
        }
    }
}
