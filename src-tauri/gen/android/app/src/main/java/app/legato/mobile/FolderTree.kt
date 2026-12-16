package app.legato.mobile

import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.storage.StorageManager
import android.provider.DocumentsContract
import org.json.JSONObject

// A folder picked in Android's own folder picker comes as a content:// address; Legato's scan reads real paths (by FUSE
// from Android 11, with the songs permission). The page gets the picked tree's provider and id, and each volume's folder:
// Rust turns them into the path (`music_core::local::tree_path`) and refuses what it can't (`library_cmd::picked_folder`).
object FolderTree {
  /** The answer for the page: "cancel" when nothing was picked, else {authority, id, volumes}. */
  fun answer(context: Context, picked: Uri?): String {
    if (picked == null) return "cancel"
    val id = runCatching { DocumentsContract.getTreeDocumentId(picked) }.getOrNull() ?: ""
    return JSONObject().put("authority", picked.authority ?: "").put("id", id).put("volumes", JSONObject(volumes(context))).toString()
  }

  /**
   * Each storage volume's id as the picker's ids name it ("primary", or the SD card's uuid) and its folder. Below
   * Android 11 a volume tells no folder: the phone's own only.
   */
  @Suppress("DEPRECATION")
  private fun volumes(context: Context): Map<String, String> {
    val found = HashMap<String, String>()
    found["primary"] = Environment.getExternalStorageDirectory().absolutePath
    if (Build.VERSION.SDK_INT >= 30) {
      val storage = context.getSystemService(StorageManager::class.java)
      for (volume in storage?.storageVolumes.orEmpty()) {
        val folder = volume.directory?.absolutePath ?: continue
        val name = if (volume.isPrimary) "primary" else volume.uuid ?: continue
        found[name] = folder
      }
    }
    return found
  }
}
