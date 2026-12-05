//! Android's Keystore from Rust, over JNI: `KeystoreCrypto.kt` seals and opens bytes with a key that never leaves it.
use crate::java::with_class;
use anyhow::{anyhow, Result};
use jni::objects::{JByteArray, JValue};

const CLASS: &str = "app.legato.mobile.KeystoreCrypto";

fn call(method: &str, input: &[u8]) -> Result<Option<Vec<u8>>> {
    with_class(CLASS, |env, class, _| {
        let bytes = env.byte_array_from_slice(input)?;
        let out = env.call_static_method(class, method, "([B)[B", &[JValue::Object(&bytes)]);
        if env.exception_check()? {
            return Err(anyhow!("Keystore refused {method}"));
        }
        let out = out?.l()?;
        if out.is_null() {
            return Ok(None);
        }
        Ok(Some(env.convert_byte_array(JByteArray::from(out))?))
    })
}

pub fn seal(plain: &[u8]) -> Result<Vec<u8>> {
    call("seal", plain)?.ok_or_else(|| anyhow!("Keystore returned nothing"))
}

/// None: damaged, or the key is gone.
pub fn open(sealed: &[u8]) -> Result<Option<Vec<u8>>> {
    call("open", sealed)
}
