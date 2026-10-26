//! Native-only PIN wrapping. These FFI functions are never exposed by Expo.
use argon2::{Algorithm, Argon2, Params, Version};
use aes_gcm::{aead::{Aead, Payload}, Aes256Gcm, KeyInit, Nonce};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;
use crate::VaultError;
const AAD: &[u8] = b"Qyveil/native-message-key/argon2id/aes256gcm/v2";
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Wrapped { v: u8, salt: Vec<u8>, nonce: Vec<u8>, sealed: Vec<u8> }
fn derive(pin: &str, salt: &[u8]) -> Result<Zeroizing<[u8;32]>, VaultError> {
    if pin.len() != 8 || !pin.bytes().all(|c| c.is_ascii_digit()) || salt.len() != 16 {
        return Err(VaultError::Rejected);
    }
    let params = Params::new(65536, 3, 1, Some(32)).map_err(|_| VaultError::Rejected)?;
    let mut key = Zeroizing::new([0;32]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(pin.as_bytes(), salt, key.as_mut()).map_err(|_| VaultError::Rejected)?;
    Ok(key)
}
#[uniffi::export]
pub fn wrap_message_key(pin: String, key: Vec<u8>) -> Result<String, VaultError> {
    let pin = Zeroizing::new(pin); let key = Zeroizing::new(key);
    if key.len() != 32 { return Err(VaultError::Rejected); }
    let mut salt = vec![0;16]; let mut nonce = vec![0;12];
    getrandom::fill(&mut salt).map_err(|_| VaultError::Storage)?;
    getrandom::fill(&mut nonce).map_err(|_| VaultError::Storage)?;
    let derived = derive(&pin, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(derived.as_ref()).map_err(|_| VaultError::Rejected)?;
    let sealed = cipher.encrypt(Nonce::from_slice(&nonce), Payload { msg: &key, aad: AAD })
        .map_err(|_| VaultError::Rejected)?;
    serde_json::to_string(&Wrapped { v:2, salt, nonce, sealed }).map_err(|_| VaultError::Rejected)
}
#[uniffi::export]
pub fn unwrap_message_key(pin: String, wrapped: String) -> Result<Vec<u8>, VaultError> {
    let pin = Zeroizing::new(pin);
    if wrapped.len() > 2048 { return Err(VaultError::Rejected); }
    let w: Wrapped = serde_json::from_str(&wrapped).map_err(|_| VaultError::Rejected)?;
    if w.v != 2 || w.salt.len() != 16 || w.nonce.len() != 12 || w.sealed.len() != 48 { return Err(VaultError::Rejected); }
    let derived = derive(&pin, &w.salt)?;
    let cipher = Aes256Gcm::new_from_slice(derived.as_ref()).map_err(|_| VaultError::Rejected)?;
    cipher.decrypt(Nonce::from_slice(&w.nonce), Payload { msg: &w.sealed, aad: AAD }).map_err(|_| VaultError::Rejected)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pin_wrapping_wrong_pin_tamper_change_and_reject_six_digits() {
        let key = vec![19;32];
        assert!(wrap_message_key("123456".into(), key.clone()).is_err());
        let wrapped = wrap_message_key("01234567".into(), key.clone()).unwrap();
        let record: serde_json::Value = serde_json::from_str(&wrapped).unwrap();
        assert_eq!(record["v"], 2);
        assert_eq!(record["nonce"].as_array().unwrap().len(), 12);
        for field in ["salt", "nonce", "sealed"] {
            let mut bad = record.clone();
            bad[field][0] = serde_json::json!(bad[field][0].as_u64().unwrap() ^ 1);
            assert!(unwrap_message_key("01234567".into(), bad.to_string()).is_err());
        }
        let mut old = record.clone(); old["v"] = serde_json::json!(1);
        old["nonce"] = serde_json::json!(vec![0; 24]);
        assert!(unwrap_message_key("01234567".into(), old.to_string()).is_err());
        assert_eq!(unwrap_message_key("01234567".into(), wrapped.clone()).unwrap(), key);
        assert!(unwrap_message_key("01234568".into(), wrapped.clone()).is_err());
        assert!(unwrap_message_key("123456".into(), wrapped.clone()).is_err());
        let mut value: serde_json::Value = serde_json::from_str(&wrapped).unwrap();
        value["sealed"][0] = serde_json::json!(value["sealed"][0].as_u64().unwrap() ^ 1);
        assert!(unwrap_message_key("01234567".into(), value.to_string()).is_err());
        assert!(wrap_message_key("1234567".into(), key.clone()).is_err());
        assert_ne!(wrapped, wrap_message_key("01234567".into(), key).unwrap());
    }
}