//! Random names: a secret in a link, a room's or a PC's id.

/// `bytes` random bytes as hex, two characters each, from the system's own randomness (`rand`'s thread generator).
pub fn hex(bytes: usize) -> String {
    (0..bytes).map(|_| format!("{:02x}", rand::random::<u8>())).collect()
}

#[cfg(test)]
mod tests {
    #[test]
    fn hex_is_two_characters_a_byte_and_new_each_time() {
        let name = super::hex(16);
        assert!(name.len() == 32 && name.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f')), "{name}");
        assert_ne!(name, super::hex(16));
        assert_eq!(super::hex(0), "");
    }
}
