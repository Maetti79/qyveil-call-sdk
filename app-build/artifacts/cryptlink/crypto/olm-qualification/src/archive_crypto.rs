// Local storage only. MLS and transport-control encryption are deliberately unchanged.
use super::*;
use aes_gcm::{aead::{Aead, Payload}, Aes256Gcm, KeyInit, Nonce};
const HEADER: &[u8] = b"QVST\x03";
const NONCE_LEN: usize = 12;
const OVERHEAD: usize = HEADER.len() + NONCE_LEN + 16;
pub(super) fn random_key() -> Result<[u8; 32], VaultError> {
    let mut key = [0; 32];
    reject(getrandom::fill(&mut key))?;
    Ok(key)
}
pub(super) fn seal(key: &[u8], aad: &[u8], plain: &[u8]) -> Result<Vec<u8>, VaultError> {
    if plain.len() > MAX_STATE { return Err(VaultError::Capacity); }
    let cipher = reject(Aes256Gcm::new_from_slice(key))?;
    let mut nonce = [0; NONCE_LEN];
    reject(getrandom::fill(&mut nonce))?;
    let encrypted = reject(cipher.encrypt(&Nonce::from(nonce), Payload { msg: plain, aad }))?;
    let mut result = HEADER.to_vec();
    result.extend(nonce);
    result.extend(encrypted);
    Ok(result)
}
pub(super) fn open(key: &[u8], aad: &[u8], blob: &[u8]) -> Result<Zeroizing<Vec<u8>>, VaultError> {
    if blob.len() < OVERHEAD || blob.len() > MAX_STATE + OVERHEAD
        || !blob.starts_with(HEADER) { return Err(VaultError::Rejected); }
    let cipher = reject(Aes256Gcm::new_from_slice(key))?;
    let start = HEADER.len();
    let nonce: [u8; NONCE_LEN] = reject(blob[start..start + NONCE_LEN].try_into())?;
    Ok(Zeroizing::new(reject(cipher.decrypt(&Nonce::from(nonce),
        Payload { msg: &blob[start + NONCE_LEN..], aad }))?))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn aes_storage_roundtrip_authentication_and_legacy_rejection() {
        let key = [3; 32];
        let blob = seal(&key, b"contact/a", b"private message").unwrap();
        assert_eq!(blob.len(), OVERHEAD + 15);
        assert_eq!(open(&key, b"contact/a", &blob).unwrap().as_slice(), b"private message");
        assert!(open(&[4; 32], b"contact/a", &blob).is_err());
        assert!(open(&key, b"contact/b", &blob).is_err());
        assert_ne!(blob, seal(&key, b"contact/a", b"private message").unwrap());
        for index in 0..blob.len() {
            let mut bad = blob.clone(); bad[index] ^= 1;
            assert!(open(&key, b"contact/a", &bad).is_err());
            assert!(open(&key, b"contact/a", &blob[..index]).is_err());
        }
        // A real old XChaCha storage blob is not upgraded or tried as another suite.
        use chacha20poly1305::{XChaCha20Poly1305, XNonce};
        let cipher = XChaCha20Poly1305::new_from_slice(&key).unwrap();
        let nonce = [5; 24];
        let mut old = nonce.to_vec();
        old.extend(cipher.encrypt(&XNonce::from(nonce), Payload { msg: b"old", aad: b"contact/a" }).unwrap());
        assert!(open(&key, b"contact/a", &old).is_err());
    }
    #[test]
    fn aes256_gcm_nist_known_answer() {
        // NIST AES-256-GCM: zero key, 96-bit zero IV, one zero plaintext block.
        let cipher = Aes256Gcm::new_from_slice(&[0; 32]).unwrap();
        let sealed = cipher.encrypt(&Nonce::from([0; 12]), &[0; 16][..]).unwrap();
        let hex = sealed.iter().map(|b| format!("{b:02x}")).collect::<String>();
        assert_eq!(hex, "cea7403d4d606b6e074ec5d3baf39d18d0d1c8a799996bf0265b98b5d48ab919");
    }
    #[test]
    fn old_database_is_rejected_without_replacing_its_marker() {
        use chacha20poly1305::{XChaCha20Poly1305, XNonce};
        let path = std::env::temp_dir().join(format!("qyveil-aes-old-{}.sqlite",
            crate::lab_schema::hex(&random_key().unwrap())));
        let key = vec![7; 32];
        let cipher = XChaCha20Poly1305::new_from_slice(&key).unwrap();
        let nonce = [9; 24];
        let mut marker = nonce.to_vec();
        marker.extend(cipher.encrypt(&XNonce::from(nonce), Payload {
            msg: b"native-store-v2", aad: b"Qyveil/olm-native/key-check/2",
        }).unwrap());
        let db = Connection::open(&path).unwrap();
        db.execute_batch("CREATE TABLE ratchet_meta(id INTEGER PRIMARY KEY, encrypted BLOB NOT NULL);").unwrap();
        db.execute("INSERT INTO ratchet_meta VALUES(1,?1)", [&marker]).unwrap();
        assert!(NativeVault::open_existing_or_create(path.to_string_lossy().into(), key).is_err());
        let stored: Vec<u8> = db.query_row("SELECT encrypted FROM ratchet_meta WHERE id=1",
            [], |r| r.get(0)).unwrap();
        assert_eq!(stored, marker);
        drop(db); std::fs::remove_file(path).unwrap();
    }
}