// A debug build installs beside the real app, for trials on a phone: its own package (so its own data and sign-ins), named
// "Legato Trial" (src/debug/res/values/strings.xml), and it never updates (mobile/update.rs `guest`). Release is untouched.
// Here and not in build.gradle.kts: the line was gone from that file after a `tauri android build` (2026-12-01).
extensions.configure<com.android.build.api.dsl.ApplicationExtension>("android") {
    buildTypes.getByName("debug") {
        applicationIdSuffix = ".trial"
    }
}
