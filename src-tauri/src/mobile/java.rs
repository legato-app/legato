//! A call into one of the app's own Kotlin classes, over JNI.
use anyhow::Result;
use jni::objects::{JClass, JObject, JValue};
use jni::{JNIEnv, JavaVM};

/// Runs `job` with the app's class `name` and the activity, on a thread attached to Java for that long.
pub fn with_class<T>(name: &str, job: impl FnOnce(&mut JNIEnv, JClass, &JObject) -> Result<T>) -> Result<T> {
    let ctx = ndk_context::android_context();
    // SAFETY: the pointers come from the Android runtime and live as long as the process.
    let vm = unsafe { JavaVM::from_raw(ctx.vm().cast()) }?;
    let mut env = vm.attach_current_thread()?;
    let activity = unsafe { JObject::from_raw(ctx.context().cast()) };
    let out = load(&mut env, &activity, name).map_err(Into::into).and_then(|class| job(&mut env, class, &activity));
    // A failed call leaves its Java exception pending, whichever `?` returned: cleared before the thread detaches.
    if env.exception_check()? {
        env.exception_clear()?;
    }
    out
}

/// A native thread sees the system's classes only: the app's own come from its loader.
fn load<'local>(env: &mut JNIEnv<'local>, activity: &JObject, name: &str) -> jni::errors::Result<JClass<'local>> {
    let loader = env.call_method(activity, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?.l()?;
    let name = env.new_string(name)?;
    let class = env.call_method(&loader, "loadClass", "(Ljava/lang/String;)Ljava/lang/Class;", &[JValue::Object(&name)])?.l()?;
    Ok(class.into())
}
