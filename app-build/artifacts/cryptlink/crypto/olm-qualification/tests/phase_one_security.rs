//! Public native Rust API, real SQLite and MLS. The external witness below is a
//! host fixture, not Apple Keychain or a simulation of physical power loss.
#![cfg(feature = "native")]

use qyveil_olm_qualification::NativeVault;
use serde_json::{json, Value};
use std::{path::Path, sync::Arc};

fn open(path: &Path) -> Arc<NativeVault> {
    NativeVault::open_existing_or_create(path.to_string_lossy().into_owned(), vec![91; 32]).unwrap()
}

// Model the existing native owner's verify/commit/finalize ordering. Never
// obtain a fresh "trusted" witness from the database after reopening it.
fn run(vault: &NativeVault, witness: &mut String, input: Value) -> Value {
    assert_eq!(vault.pq_verify_freshness(witness.clone(), false).unwrap(), *witness);
    let attested: Value = serde_json::from_str(&vault.pq_messaging_attested(input.to_string()).unwrap()).unwrap();
    assert_eq!(attested["previous"], *witness);
    let committed = attested["checkpoint"].as_str().unwrap().to_owned();
    assert_eq!(vault.pq_verify_freshness(witness.clone(), true).unwrap(), committed);
    *witness = committed;
    serde_json::from_str(attested["result"].as_str().unwrap()).unwrap()
}

fn pair(a: &NativeVault, aw: &mut String, b: &NativeVault, bw: &mut String) -> String {
    let offer = run(a, aw, json!({"operation":"Offer","production":true}));
    let answer = run(b, bw, json!({"operation":"Join","bundle":offer["bundle"]}));
    let accepted = run(a, aw, json!({"operation":"Answer","id":offer["id"],"bundle":answer["bundle"]}));
    assert_eq!(accepted["code"], answer["code"]);
    // This fixture supplies matching codes, NOT evidence of a camera scan,
    // mutual human identity verification, or independently qualified SAS.
    for (vault, witness) in [(a, aw), (b, bw)] {
        run(vault, witness, json!({"operation":"Confirm","id":offer["id"],"code":accepted["code"]}));
    }
    offer["id"].as_str().unwrap().to_owned()
}

#[test]
fn unconfirmed_native_contact_cannot_send_or_export_call_keys() {
    let dir = tempfile::tempdir().unwrap();
    let a = open(&dir.path().join("a.sqlite"));
    let b = open(&dir.path().join("b.sqlite"));
    let (mut aw, mut bw) = ("empty".to_owned(), "empty".to_owned());
    let offer = run(&a, &mut aw, json!({"operation":"Offer","production":true}));
    let answer = run(&b, &mut bw, json!({"operation":"Join","bundle":offer["bundle"]}));
    run(&a, &mut aw, json!({"operation":"Answer","id":offer["id"],"bundle":answer["bundle"]}));
    for vault in [&a, &b] {
        for input in [
            json!({"operation":"Send","id":offer["id"],"operation_id":"a".repeat(32),
                "text":"must remain unsent","created_at":1,"reply_to":null}),
            json!({"operation":"CallExport","id":offer["id"],"context":"unconfirmed-call"}),
        ] {
            let before = vault.pq_checkpoint().unwrap();
            assert!(vault.pq_messaging_attested(input.to_string()).is_err());
            assert_eq!(vault.pq_checkpoint().unwrap(), before);
        }
    }
}

#[test]
fn sqlite_failure_exposes_no_send_result_and_retry_survives_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.sqlite");
    let mut a = open(&path);
    let b = open(&dir.path().join("b.sqlite"));
    let (mut aw, mut bw) = ("empty".to_owned(), "empty".to_owned());
    let id = pair(&a, &mut aw, &b, &mut bw);
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("CREATE TRIGGER fail_phase_one BEFORE UPDATE ON pq_messages BEGIN SELECT RAISE(ABORT,'injected write failure'); END").unwrap();
    let input = json!({"operation":"Send","id":id,"operation_id":"b".repeat(32),
        "text":"durable retry","created_at":1,"reply_to":null});
    let before = a.pq_checkpoint().unwrap();
    assert!(a.pq_messaging_attested(input.to_string()).is_err());
    assert_eq!(a.pq_checkpoint().unwrap(), before);
    assert_eq!(a.pq_verify_freshness(aw.clone(), true).unwrap(), aw);
    db.execute_batch("DROP TRIGGER fail_phase_one").unwrap();
    drop(db);
    let sent = run(&a, &mut aw, input.clone());
    drop(a);
    a = open(&path);
    assert_eq!(run(&a, &mut aw, input), sent, "Retry must return identical ciphertext");
    let list = run(&a, &mut aw, json!({"operation":"List"}));
    assert_eq!(list["connections"][0]["outbox"].as_array().unwrap().len(), 1);
    let received = run(&b, &mut bw, json!({"operation":"Import","packet":sent["packet"]}));
    let text = run(&b, &mut bw, json!({"operation":"Read","id":id,"receipt":received["receipt"]}));
    assert_eq!(text["text"], "durable retry");
}

#[test]
fn pending_witness_reconciles_only_the_immediate_commit_after_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("vault.sqlite");
    let vault = open(&path);
    let mut witness = "empty".to_owned();
    run(&vault, &mut witness, json!({"operation":"Offer","production":true}));
    let old_witness = witness.clone();
    assert_eq!(vault.pq_verify_freshness(witness.clone(), true).unwrap(), witness,
        "Crash before SQL commit retains the same witness");
    let attested: Value = serde_json::from_str(&vault.pq_messaging_attested(
        json!({"operation":"List"}).to_string()).unwrap()).unwrap();
    let committed = attested["checkpoint"].as_str().unwrap().to_owned();
    drop(vault); // database committed; external witness was not finalized
    let vault = open(&path);
    assert!(vault.pq_verify_freshness(old_witness.clone(), false).is_err());
    assert_eq!(vault.pq_verify_freshness(old_witness.clone(), true).unwrap(), committed);
    witness = committed;
    run(&vault, &mut witness, json!({"operation":"List"}));
    assert!(vault.pq_verify_freshness(old_witness, true).is_err(),
        "A pending witness is not permission to accept arbitrary old snapshots");
}

#[test]
fn whole_database_restore_and_missing_database_reject_retained_witness() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("vault.sqlite");
    let vault = open(&path);
    let mut witness = "empty".to_owned();
    run(&vault, &mut witness, json!({"operation":"Offer","production":true}));
    drop(vault);
    let snapshot = std::fs::read(&path).unwrap();
    let vault = open(&path);
    run(&vault, &mut witness, json!({"operation":"List"}));
    run(&vault, &mut witness, json!({"operation":"List"}));
    drop(vault);
    std::fs::write(&path, snapshot).unwrap();
    let restored = open(&path);
    for pending in [false, true] {
        assert!(restored.pq_verify_freshness(witness.clone(), pending).is_err());
    }
    drop(restored);
    std::fs::remove_file(&path).unwrap();
    let empty = open(&path);
    assert!(empty.pq_verify_freshness(witness, false).is_err());
}

#[test]
fn malformed_packets_do_not_advance_checkpoint_or_prevent_valid_retry() {
    let dir = tempfile::tempdir().unwrap();
    let a = open(&dir.path().join("a.sqlite"));
    let b = open(&dir.path().join("b.sqlite"));
    let (mut aw, mut bw) = ("empty".to_owned(), "empty".to_owned());
    let id = pair(&a, &mut aw, &b, &mut bw);
    let sent = run(&a, &mut aw, json!({"operation":"Send","id":id,"operation_id":"c".repeat(32),
        "text":"intact after invalid inputs","created_at":1,"reply_to":null}));
    let packet = sent["packet"].as_str().unwrap();
    let original: Value = serde_json::from_str(packet).unwrap();
    let before = b.pq_checkpoint().unwrap();
    let mut wrong_suite = original.clone();
    wrong_suite["suite"] = json!(0);
    let mut wrong_version = original.clone();
    wrong_version["version"] = json!(0);
    let mut wrong_connection = original.clone();
    wrong_connection["connection"] = json!("f".repeat(32));
    for invalid in ["{".to_owned(), wrong_suite.to_string(), wrong_version.to_string(),
        wrong_connection.to_string(), packet[..packet.len() / 2].to_owned()] {
        assert!(b.pq_messaging_attested(json!({"operation":"Import","packet":invalid}).to_string()).is_err());
        assert_eq!(b.pq_checkpoint().unwrap(), before);
    }
    let receipt = run(&b, &mut bw, json!({"operation":"Import","packet":packet}));
    let read = run(&b, &mut bw, json!({"operation":"Read","id":id,"receipt":receipt["receipt"]}));
    assert_eq!(read["text"], "intact after invalid inputs");
    let duplicate = run(&b, &mut bw, json!({"operation":"Import","packet":packet}));
    assert_eq!(duplicate["duplicate"], true);
}
