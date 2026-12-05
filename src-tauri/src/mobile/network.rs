//! Android's connection over JNI (`NetworkState.kt`).
use anyhow::Result;
use jni::objects::{JClass, JObject, JValue};
use jni::JavaVM;

const CLASS: &str = "app.legato.mobile.NetworkState";

fn ask() -> Result<bool> {
    let ctx = ndk_context::android_context();
    // SAFETY: the pointers come from the Android runtime and live as long as the process.
    let vm = unsafe { JavaVM::from_raw(ctx.vm().cast()) }?;
    let mut env = vm.attach_current_thread()?;
    let activity = unsafe { JObject::from_raw(ctx.context().cast()) };
    // A native thread sees the system's classes only: the app's own come from its loader (as in keystore.rs).
    let loader = env.call_method(&activity, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?.l()?;
    let name = env.new_string(CLASS)?;
    let class = env.call_method(&loader, "loadClass", "(Ljava/lang/String;)Ljava/lang/Class;", &[JValue::Object(&name)])?.l()?;
    let out = env.call_static_method(JClass::from(class), "metered", "(Landroid/content/Context;)Z", &[JValue::Object(&activity)]);
    if env.exception_check()? {
        env.exception_clear()?;
    }
    Ok(out?.z()?)
}

/// Mobile data, a shared hotspot, or no connection. Unreadable counts as metered: nothing is spent by mistake.
pub fn metered() -> bool {
    ask().unwrap_or(true)
}
