use super::*;
use tempfile::TempDir;

struct Peers {
    _directory: TempDir,
    alice: Arc<NativeVault>,
    bob: Arc<NativeVault>,
    alice_path: String,
    bob_path: String,
}
fn peers() -> Peers {
    let directory = tempfile::tempdir().unwrap();
    let alice_path = directory.path().join("alice.sqlite").to_str().unwrap().to_owned();
    let bob_path = directory.path().join("bob.sqlite").to_str().unwrap().to_owned();
    // Synthetic fixed test keys only; production caller must use OS key storage.
    let alice = NativeVault::open_existing_or_create(alice_path.clone(),vec![1;32]).unwrap();
    let bob = NativeVault::open_existing_or_create(bob_path.clone(),vec![2;32]).unwrap();
    let a: Value = serde_json::from_str(&alice.create_connection("peer".into()).unwrap()).unwrap();
    let b: Value = serde_json::from_str(&bob.create_connection("peer".into()).unwrap()).unwrap();
    assert_eq!(a.as_object().unwrap().len(),2);
    assert!(a.get("account").is_none());
    alice.pair("peer".into(),b["identity"].as_str().unwrap().into(),
        Some(b["one_time_key"].as_str().unwrap().into())).unwrap();
    bob.pair("peer".into(),a["identity"].as_str().unwrap().into(),None).unwrap();
    Peers { _directory: directory, alice, bob, alice_path, bob_path }
}
fn stored(v: &NativeVault) -> Value {
    let db = v.database.lock().unwrap();
    let bytes: Vec<u8> = db.query_row("SELECT encrypted FROM ratchet_state WHERE id='peer'",[],|r|r.get(0)).unwrap();
    serde_json::from_slice(&open(&v.key,&state_aad("peer"),&bytes).unwrap()).unwrap()
}
fn send(a: &NativeVault,b: &NativeVault,id: &str,plaintext: &str) -> String {
    let packet = a.prepare("peer".into(),id.into(),plaintext.into()).unwrap();
    assert!(b.import_packet("peer".into(),id.into(),packet.clone()).unwrap());
    packet
}

#[test]
fn import_is_ciphertext_only_read_commits_and_reread_uses_archive() {
    let p = peers();
    let before = stored(&p.bob);
    let packet = send(&p.alice,&p.bob,"m1",r#"{"v":2,"text":"synthetic Grüße","metadata":{"createdAt":1700000000000}}"#);
    let pending = stored(&p.bob);
    assert_eq!(before["account"],pending["account"]);
    assert_eq!(before["session"],pending["session"]);
    assert!(pending["archives"].as_object().unwrap().is_empty());
    let first = p.bob.read_after_native_grant("peer".into(),"m1".into()).unwrap();
    let consumed = stored(&p.bob);
    assert_ne!(before["account"],consumed["account"]);
    assert!(consumed["session"].is_string());
    assert!(consumed["pending"].as_object().unwrap().is_empty());
    assert_eq!(consumed["consumed"].as_array().unwrap().len(),1);
    let reopened = NativeVault::open_existing_or_create(p.bob_path.clone(),vec![2;32]).unwrap();
    assert_eq!(first,reopened.read_after_native_grant("peer".into(),"m1".into()).unwrap());
    assert_eq!(stored(&reopened)["session"],consumed["session"]);
    reopened.delete_local_message("peer".into(),"m1".into()).unwrap();
    assert!(!reopened.import_packet("peer".into(),"again".into(),packet).unwrap());
    assert!(reopened.read_after_native_grant("peer".into(),"m1".into()).is_err());
    let file = std::fs::read(&p.bob_path).unwrap();
    assert!(!file.windows(b"synthetic".len()).any(|s| s == b"synthetic"));
}

#[test]
fn crash_after_commit_retry_and_concurrent_prepare_return_same_packet() {
    let p = peers();
    let first = p.alice.prepare("peer".into(),"m1".into(),"original".into()).unwrap();
    let state = stored(&p.alice);
    let reopened = NativeVault::open_existing_or_create(p.alice_path.clone(),vec![1;32]).unwrap();
    assert_eq!(first,reopened.prepare("peer".into(),"m1".into(),"original".into()).unwrap());
    assert_eq!(state["session"],stored(&reopened)["session"]);
    let other = reopened.clone();
    let t = std::thread::spawn(move || other.prepare("peer".into(),"m2".into(),"second".into()).unwrap());
    let parallel = p.alice.prepare("peer".into(),"m2".into(),"second".into()).unwrap();
    assert_eq!(parallel,t.join().unwrap());
    reopened.delete_local_message("peer".into(),"m1".into()).unwrap();
    assert!(reopened.prepare("peer".into(),"m1".into(),"do not regenerate".into()).is_err());
}

#[test]
fn failed_database_write_releases_no_packet_and_consumes_no_state() {
    let p = peers();
    let before = stored(&p.alice);
    p.alice.database.lock().unwrap().execute_batch(
        "CREATE TEMP TRIGGER reject_write BEFORE UPDATE ON ratchet_state
         BEGIN SELECT RAISE(ABORT,'injected write failure'); END;"
    ).unwrap();
    assert!(matches!(p.alice.prepare("peer".into(),"m1".into(),"must not release".into()),Err(VaultError::Storage)));
    assert_eq!(stored(&p.alice),before);
    p.alice.database.lock().unwrap().execute_batch("DROP TRIGGER reject_write").unwrap();
    send(&p.alice,&p.bob,"m1","valid retry");
    assert_eq!(p.bob.read_after_native_grant("peer".into(),"m1".into()).unwrap(),"valid retry");
}

#[test]
fn failed_receive_commit_does_not_consume_prekey_or_return_plaintext() {
    let p = peers();
    send(&p.alice,&p.bob,"m1","secret test message");
    let before = stored(&p.bob);
    p.bob.database.lock().unwrap().execute_batch(
        "CREATE TEMP TRIGGER reject_write BEFORE UPDATE ON ratchet_state
         BEGIN SELECT RAISE(ABORT,'injected write failure'); END;"
    ).unwrap();
    assert!(matches!(p.bob.read_after_native_grant("peer".into(),"m1".into()),Err(VaultError::Storage)));
    assert_eq!(stored(&p.bob),before);
    p.bob.database.lock().unwrap().execute_batch("DROP TRIGGER reject_write").unwrap();
    assert_eq!(p.bob.read_after_native_grant("peer".into(),"m1".into()).unwrap(),"secret test message");
}

#[test]
fn tampered_packets_fail_only_on_explicit_read_without_consuming_state() {
    let p = peers();
    let original = p.alice.prepare("peer".into(),"m1".into(),"authentic".into()).unwrap();
    let mut wire: Wire = serde_json::from_str(&original).unwrap();
    let mut body = wire.body.into_bytes();
    let pos = body.len()-4;
    body[pos] = if body[pos] == b'A' { b'B' } else { b'A' };
    wire.body = String::from_utf8(body).unwrap();
    p.bob.import_packet("peer".into(),"bad".into(),serde_json::to_string(&wire).unwrap()).unwrap();
    let before = stored(&p.bob);
    assert!(p.bob.read_after_native_grant("peer".into(),"bad".into()).is_err());
    assert_eq!(stored(&p.bob),before);
    p.bob.import_packet("peer".into(),"good".into(),original).unwrap();
    assert_eq!(p.bob.read_after_native_grant("peer".into(),"good".into()).unwrap(),"authentic");
}

#[test]
fn wrong_store_key_is_rejected_without_overwriting_any_state() {
    let p = peers();
    let before = std::fs::read(&p.alice_path).unwrap();
    assert!(NativeVault::open_existing_or_create(p.alice_path.clone(),vec![7;32]).is_err());
    assert_eq!(before,std::fs::read(&p.alice_path).unwrap());
}