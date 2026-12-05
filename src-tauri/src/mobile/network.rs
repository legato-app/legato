//! Android's connection over JNI (`NetworkState.kt`).
use crate::java::with_class;
use anyhow::Result;
use jni::objects::JValue;

const CLASS: &str = "app.legato.mobile.NetworkState";

fn ask() -> Result<bool> {
    with_class(CLASS, |env, class, activity| {
        Ok(env.call_static_method(class, "metered", "(Landroid/content/Context;)Z", &[JValue::Object(activity)])?.z()?)
    })
}

/// Mobile data, a shared hotspot, or no connection. Unreadable counts as metered: nothing is spent by mistake.
pub fn metered() -> bool {
    ask().unwrap_or(true)
}
