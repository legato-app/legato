package app.legato.mobile

import android.content.Context
import android.net.ConnectivityManager

// Called from Rust (`src-tauri/src/mobile/network.rs`) over JNI: Keep offline waits for Wi-Fi.
object NetworkState {
  /** True on a connection that counts data (mobile, a shared hotspot), and with none at all. */
  @JvmStatic
  fun metered(context: Context): Boolean =
    (context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager).isActiveNetworkMetered
}
