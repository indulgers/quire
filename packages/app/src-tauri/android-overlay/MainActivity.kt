package app.quire.flow

import android.content.Intent
import android.os.Bundle
import androidx.annotation.Keep
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
    @Keep private external fun notifyInbox()

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        ShareSignal.ready = { notifyInbox() }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        notifyInbox()
    }

    override fun onResume() {
        super.onResume()
        notifyInbox()
    }

    override fun onDestroy() {
        ShareSignal.ready = null
        super.onDestroy()
    }
}
