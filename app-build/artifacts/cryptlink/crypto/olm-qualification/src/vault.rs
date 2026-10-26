//! Native-only transactional prototype. No connection to the Expo application yet.
//! Caller is Swift/Kotlin, not JavaScript. OS key storage and read grants belong
//! to that native caller; this module never accepts raw pickles as public input.
use std::{collections::{BTreeMap, BTreeSet}, sync::{Arc, Mutex}};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use zeroize::{Zeroize, Zeroizing};
#[path = "lab.rs"]
mod lab;
#[path = "pq.rs"]
mod pq;

const MAX_STATE: usize = 8 * 1024 * 1024;
const MAX_PACKET: usize = 24 * 1024;
const MAX_RECORDS: usize = 1024;

#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum VaultError {
    #[error("Invalid request or authentication failure")]
    Rejected,
    #[error("Native store unavailable; no output released")]
    Storage,
    #[error("Local capacity reached; start a new session")]
    Capacity,
}
fn reject<T, E>(r: Result<T, E>) -> Result<T, VaultError> { r.map_err(|_| VaultError::Rejected) }
fn storage<T, E>(r: Result<T, E>) -> Result<T, VaultError> { r.map_err(|_| VaultError::Storage) }

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Wire {
    message_type: u8,
    body: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    v: u8,
    account: String,
    session: Option<String>,
    peer: Option<String>,
    // A separate key encrypts readable archives, never consumed message keys.
    archive_key: [u8; 32],
    outbox: BTreeMap<String, Wire>,
    pending: BTreeMap<String, Wire>,
    archives: BTreeMap<String, Vec<u8>>,
    consumed: Vec<Wire>,
    retired_outbox: BTreeSet<String>,
}
impl Drop for State {
    fn drop(&mut self) {
        self.account.zeroize();
        if let Some(s) = &mut self.session { s.zeroize(); }
        self.archive_key.zeroize();
    }
}

struct SecretJson(Value);
impl std::ops::Deref for SecretJson {
    type Target = Value;
    fn deref(&self) -> &Value { &self.0 }
}
impl Drop for SecretJson {
    fn drop(&mut self) {
        fn wipe(value: &mut Value) {
            match value {
                Value::String(text) => text.zeroize(),
                Value::Array(items) => items.iter_mut().for_each(wipe),
                Value::Object(fields) => fields.values_mut().for_each(wipe),
                _ => {}
            }
        }
        wipe(&mut self.0);
    }
}
fn run(request: Value) -> Result<SecretJson, VaultError> {
    let request = SecretJson(request);
    let input = Zeroizing::new(reject(serde_json::to_string(&*request))?);
    let output = Zeroizing::new(reject(super::process(input.to_string()))?);
    Ok(SecretJson(reject(serde_json::from_str(&output))?))
}
fn string(v: &Value, key: &str) -> Result<String, VaultError> {
    Ok(v[key].as_str().ok_or(VaultError::Rejected)?.to_owned())
}
fn identifier(s: &str) -> Result<(), VaultError> {
    if s.is_empty() || s.len() > 80 || !s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
        return Err(VaultError::Rejected);
    }
    Ok(())
}
#[path = "archive_crypto.rs"]
mod archive_crypto;
use archive_crypto::{random_key, seal, open};
fn state_aad(id: &str) -> Vec<u8> { format!("Qyveil/native/state/aes256gcm/3/{id}").into_bytes() }
fn archive_aad(id: &str, message: &str) -> Vec<u8> {
    format!("Qyveil/native/archive/aes256gcm/3/{id}/{message}").into_bytes()
}
fn same(a: &Wire, b: &Wire) -> bool { a.message_type == b.message_type && a.body == b.body }

#[derive(uniffi::Object)]
pub struct NativeVault {
    database: Mutex<Connection>,
    key: Zeroizing<Vec<u8>>,
}

#[uniffi::export]
impl NativeVault {
    /// Only a native OS-key-store adapter may call this constructor.
    /// Never expose `key` or arbitrary filesystem paths in an Expo JS method.
    #[uniffi::constructor]
    pub fn open_existing_or_create(path: String, key: Vec<u8>) -> Result<Arc<Self>, VaultError> {
        let key = Zeroizing::new(key);
        if key.len() != 32 { return Err(VaultError::Rejected); }
        let mut db = storage(Connection::open(path))?;
        storage(db.busy_timeout(std::time::Duration::from_secs(5)))?;
        storage(db.execute_batch(
            "PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;
             CREATE TABLE IF NOT EXISTS ratchet_state
             (id TEXT PRIMARY KEY NOT NULL, encrypted BLOB NOT NULL);
             CREATE TABLE IF NOT EXISTS ratchet_meta
             (id INTEGER PRIMARY KEY CHECK(id=1), encrypted BLOB NOT NULL);"
        ))?;
        let tx = storage(db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let marker: Option<Vec<u8>> = storage(tx.query_row(
            "SELECT encrypted FROM ratchet_meta WHERE id=1", [], |r| r.get(0)).optional())?;
        match marker {
            Some(marker) => {
                if open(&key,b"Qyveil/native/key-check/aes256gcm/3",&marker)?.as_slice() != b"native-store-aes256gcm-v3" {
                    return Err(VaultError::Rejected);
                }
            }
            None => {
                let populated: bool = storage(tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM ratchet_state)", [], |r| r.get(0)))?;
                if populated { return Err(VaultError::Rejected); }
                let marker = seal(&key,b"Qyveil/native/key-check/aes256gcm/3",b"native-store-aes256gcm-v3")?;
                storage(tx.execute("INSERT INTO ratchet_meta VALUES (1,?1)", [marker]))?;
            }
        }
        storage(tx.commit())?;
        Ok(Arc::new(Self { database: Mutex::new(db), key }))
    }

    pub fn create_connection(&self, id: String) -> Result<String, VaultError> {
        identifier(&id)?;
        let mut db = storage(self.database.lock())?;
        let tx = storage(db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let exists: bool = storage(tx.query_row("SELECT EXISTS(SELECT 1 FROM ratchet_state WHERE id=?1)",
            [&id], |r| r.get(0)))?;
        if exists { return Err(VaultError::Rejected); }
        let created = run(json!({"operation":"NewAccount"}))?;
        let state = State {
            v: 2, account: string(&created,"account")?, session: None, peer: None,
            archive_key: random_key()?, outbox: BTreeMap::new(), pending: BTreeMap::new(),
            archives: BTreeMap::new(), consumed: Vec::new(),
            retired_outbox: BTreeSet::new(),
        };
        let encrypted = self.encode_state(&id, &state)?;
        storage(tx.execute("INSERT INTO ratchet_state VALUES (?1,?2)", rusqlite::params![id, encrypted]))?;
        storage(tx.commit())?;
        // Only public keys leave Rust.
        Ok(json!({"identity":created["identity"],"one_time_key":created["one_time_key"]}).to_string())
    }

    /// Peer must already have been independently authenticated by native pairing.
    /// This API intentionally does not claim a complete QR handshake.
    pub fn pair(&self, id: String, verified_peer: String, one_time_key: Option<String>) -> Result<(), VaultError> {
        reject(vodozemac::Curve25519PublicKey::from_base64(&verified_peer))?;
        self.transaction(&id, |s| {
            if s.peer.is_some() || s.session.is_some() { return Err(VaultError::Rejected); }
            if let Some(otk) = one_time_key {
                let result = run(json!({"operation":"Outbound","account":s.account,
                    "verified_identity":verified_peer,"one_time_key":otk}))?;
                s.session = Some(string(&result,"session")?);
            }
            s.peer = Some(verified_peer);
            Ok(())
        })
    }

    /// Idempotent resend by local operation id. Packet is returned only after commit.
    pub fn prepare(&self, id: String, operation_id: String, plaintext: String) -> Result<String, VaultError> {
        identifier(&operation_id)?;
        let plaintext = Zeroizing::new(plaintext);
        if plaintext.is_empty() || plaintext.len() > 16384 { return Err(VaultError::Rejected); }
        self.transaction(&id, |s| {
            if s.retired_outbox.contains(&operation_id) { return Err(VaultError::Rejected); }
            if let Some(w) = s.outbox.get(&operation_id) { return reject(serde_json::to_string(w)); }
            if s.outbox.len() >= MAX_RECORDS || s.archives.len() >= MAX_RECORDS { return Err(VaultError::Capacity); }
            if s.archives.contains_key(&operation_id) || s.pending.contains_key(&operation_id) {
                return Err(VaultError::Rejected);
            }
            let session = s.session.as_ref().ok_or(VaultError::Rejected)?;
            let result = run(json!({"operation":"Encrypt","session":session,"plaintext":plaintext.as_str()}))?;
            let wire = Wire { message_type: result["message_type"].as_u64().ok_or(VaultError::Rejected)? as u8,
                body: string(&result,"body")? };
            s.session = Some(string(&result,"session")?);
            s.archives.insert(operation_id.clone(),
                seal(&s.archive_key, &archive_aad(&id,&operation_id), plaintext.as_bytes())?);
            s.outbox.insert(operation_id, wire.clone());
            reject(serde_json::to_string(&wire))
        })
    }

    /// Parses bounded ciphertext only. No Olm decrypt or session creation here.
    pub fn import_packet(&self, id: String, receipt_id: String, packet: String) -> Result<bool, VaultError> {
        identifier(&receipt_id)?;
        if packet.len() > MAX_PACKET { return Err(VaultError::Rejected); }
        let wire: Wire = reject(serde_json::from_str(&packet))?;
        if wire.message_type > 1 || wire.body.is_empty() || wire.body.len() > MAX_PACKET {
            return Err(VaultError::Rejected);
        }
        // Validate canonical encoded Olm structure without authenticating/decrypting it.
        let canonical = match wire.message_type {
            0 => reject(vodozemac::olm::PreKeyMessage::from_base64(&wire.body))?.to_base64(),
            _ => reject(vodozemac::olm::Message::from_base64(&wire.body))?.to_base64(),
        };
        if canonical != wire.body { return Err(VaultError::Rejected); }
        self.transaction(&id, |s| {
            if s.consumed.iter().any(|p| same(p,&wire)) ||
               s.pending.values().any(|p| same(p,&wire)) { return Ok(false); }
            if s.pending.contains_key(&receipt_id) || s.archives.contains_key(&receipt_id) ||
               s.outbox.contains_key(&receipt_id) { return Err(VaultError::Rejected); }
            if s.pending.len() >= MAX_RECORDS { return Err(VaultError::Capacity); }
            s.pending.insert(receipt_id, wire);
            Ok(true)
        })
    }

    /// The native caller must enforce current app/PIN/lifecycle authorization.
    /// No boolean "authorized" argument from JavaScript can establish that grant.
    pub fn read_after_native_grant(&self, id: String, receipt_id: String) -> Result<String, VaultError> {
        identifier(&receipt_id)?;
        self.transaction(&id, |s| {
            let aad = archive_aad(&id,&receipt_id);
            if let Some(archive) = s.archives.get(&receipt_id) {
                return reject(String::from_utf8(open(&s.archive_key,&aad,archive)?.to_vec()));
            }
            if s.archives.len() >= MAX_RECORDS || s.consumed.len() >= MAX_RECORDS * 8 {
                return Err(VaultError::Capacity);
            }
            let packet = s.pending.get(&receipt_id).ok_or(VaultError::Rejected)?.clone();
            let result = if let Some(session) = &s.session {
                run(json!({"operation":"Decrypt","session":session,
                    "message_type":packet.message_type,"body":packet.body}))?
            } else {
                if packet.message_type != 0 { return Err(VaultError::Rejected); }
                let peer = s.peer.as_ref().ok_or(VaultError::Rejected)?;
                run(json!({"operation":"Inbound","account":s.account,
                    "verified_identity":peer,"body":packet.body}))?
            };
            let plaintext = Zeroizing::new(string(&result,"plaintext")?);
            if plaintext.len() > 16384 { return Err(VaultError::Rejected); }
            s.session = Some(string(&result,"session")?);
            if result.get("account").is_some() { s.account = string(&result,"account")?; }
            s.archives.insert(receipt_id.clone(), seal(&s.archive_key,&aad,plaintext.as_bytes())?);
            s.pending.remove(&receipt_id);
            s.consumed.push(packet);
            Ok(plaintext.to_string())
        })
    }

    pub fn delete_local_message(&self, id: String, receipt_id: String) -> Result<(), VaultError> {
        identifier(&receipt_id)?;
        self.transaction(&id, |s| {
            s.archives.remove(&receipt_id);
            if s.outbox.contains_key(&receipt_id) {
                if s.retired_outbox.len() >= MAX_RECORDS * 8 { return Err(VaultError::Capacity); }
                s.outbox.remove(&receipt_id);
                s.retired_outbox.insert(receipt_id.clone());
            }
            s.pending.remove(&receipt_id);
            // Consumed-ciphertext tombstones deliberately survive deletion.
            Ok(())
        })
    }
}

impl NativeVault {
    fn encode_state(&self, id: &str, state: &State) -> Result<Vec<u8>, VaultError> {
        let plain = Zeroizing::new(reject(serde_json::to_vec(state))?);
        if plain.len() > MAX_STATE { return Err(VaultError::Capacity); }
        seal(&self.key,&state_aad(id),&plain)
    }
    fn transaction<T>(&self, id: &str, work: impl FnOnce(&mut State) -> Result<T,VaultError>) -> Result<T,VaultError> {
        identifier(id)?;
        let mut db = storage(self.database.lock())?;
        let tx = storage(db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let encrypted: Vec<u8> = storage(tx.query_row(
            "SELECT encrypted FROM ratchet_state WHERE id=?1", [id], |r| r.get(0)
        ).optional())?.ok_or(VaultError::Rejected)?;
        let plain = open(&self.key,&state_aad(id),&encrypted)?;
        let mut state: State = reject(serde_json::from_slice(&plain))?;
        if state.v != 2 { return Err(VaultError::Rejected); }
        let result = work(&mut state)?;
        let encrypted = self.encode_state(id,&state)?;
        storage(tx.execute("UPDATE ratchet_state SET encrypted=?2 WHERE id=?1", rusqlite::params![id,encrypted]))?;
        storage(tx.commit())?;
        Ok(result)
    }
}

#[cfg(test)]
#[path = "vault_tests.rs"]
mod tests;
#[cfg(test)]
#[path = "lab_tests.rs"]
mod lab_tests;