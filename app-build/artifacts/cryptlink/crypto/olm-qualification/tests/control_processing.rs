//! Public native API checks, not Apple Keychain or signed-device evidence.
#![cfg(feature = "native")]

use qyveil_olm_qualification::NativeVault;
use serde_json::{json, Value};
use std::sync::Arc;

fn request(v: &NativeVault, input: Value) -> Value {
    serde_json::from_str(&v.pq_messaging(input.to_string()).unwrap()).unwrap()
}

fn paired() -> (tempfile::TempDir, Arc<NativeVault>, Arc<NativeVault>, String) {
    let dir = tempfile::tempdir().unwrap();
    let open = |name| NativeVault::open_existing_or_create(
        dir.path().join(name).to_string_lossy().into_owned(), vec![37; 32]
    ).unwrap();
    let (a, b) = (open("a.sqlite"), open("b.sqlite"));
    let offer = request(&a, json!({"operation":"Offer","production":true}));
    let answer = request(&b, json!({"operation":"Join","bundle":offer["bundle"]}));
    let accepted = request(&a, json!({"operation":"Answer","id":offer["id"],"bundle":answer["bundle"]}));
    for v in [&a, &b] {
        request(v, json!({"operation":"Confirm","id":offer["id"],"code":accepted["code"]}));
    }
    (dir, a, b, offer["id"].as_str().unwrap().to_owned())
}

fn import(v: &NativeVault, packet: &Value) -> String {
    request(v, json!({"operation":"Import","packet":packet["packet"]}))["receipt"]
        .as_str().unwrap().to_owned()
}

fn rejected_without_commit(v: &NativeVault, input: Value) {
    let checkpoint = v.pq_checkpoint().unwrap();
    assert!(v.pq_messaging(input.to_string()).is_err());
    assert_eq!(v.pq_checkpoint().unwrap(), checkpoint);
}

#[test]
fn capability_is_read_only_even_before_initialization() {
    let dir = tempfile::tempdir().unwrap();
    let vault = NativeVault::open_existing_or_create(dir.path().join("fresh.sqlite").to_string_lossy().into_owned(), vec![37;32]).unwrap();
    let checkpoint = vault.pq_checkpoint().unwrap();
    assert_eq!(request(&vault, json!({"operation":"ControlStatus"})),
        json!({"control_processing_version":1}));
    assert_eq!(vault.pq_checkpoint().unwrap(), checkpoint);
}

#[test]
fn controls_complete_renewal_without_a_plaintext_result_and_retry_after_reopen() {
    let (dir, a, b, id) = paired();
    let update = request(&a, json!({"operation":"UpdateKeys","id":id,"operation_id":"a".repeat(32)}));
    let receipt = import(&b, &update);
    let commit = request(&b, json!({"operation":"ProcessControl","id":id,"receipt":receipt}));
    let ack_id = commit["ack_id"].as_str().unwrap();
    assert_eq!(commit, json!({"control_processing_version":1,"processed":true,"control":"commit","ack_id":ack_id}));
    let ack = request(&b, json!({"operation":"Resend","id":id,"message":ack_id}));
    drop(b);
    let b = NativeVault::open_existing_or_create(dir.path().join("b.sqlite").to_string_lossy().into_owned(), vec![37;32]).unwrap();
    assert_eq!(request(&b, json!({"operation":"Resend","id":id,"message":ack_id})), ack);
    assert_eq!(request(&b, json!({"operation":"ProcessControl","id":id,"receipt":receipt})),
        json!({"control_processing_version":1,"processed":false}));
    let ack_receipt = import(&a, &ack);
    assert_eq!(request(&a, json!({"operation":"ProcessControl","id":id,"receipt":ack_receipt})),
        json!({"control_processing_version":1,"processed":true,"control":"ack"}));
    let sent = request(&a, json!({"operation":"Send","id":id,"operation_id":"b".repeat(32),
        "text":"after renewal","created_at":1,"reply_to":null}));
    let incoming = import(&b, &sent);
    assert_eq!(request(&b, json!({"operation":"Read","id":id,"receipt":incoming}))["text"], "after renewal");
}

#[test]
fn application_messages_cannot_be_opened_or_consumed_through_control_processing() {
    let (_dir, a, b, id) = paired();
    for (n, once, password) in [(1, false, false), (2, true, false), (3, false, true), (4, true, true)] {
        let mut input = json!({"operation":"Send","id":id,"operation_id":format!("{n:032x}"),
            "text":"private application text","created_at":1,"reply_to":null,"one_time":once});
        if password { input["password"] = json!("test-passphrase-only"); }
        let sent = request(&a, input);
        let receipt = import(&b, &sent);
        rejected_without_commit(&b, json!({"operation":"ProcessControl","id":id,"receipt":receipt}));
        // The legitimate explicit read, including the password, still works.
        let mut read = json!({"operation":"Read","id":id,"receipt":receipt});
        if password { read["password"] = json!("test-passphrase-only"); }
        let value = request(&b, read);
        assert_eq!(value["text"], "private application text");
        assert_eq!(value["one_time"], once);
        if !once {
            // Archive lookups must not bypass the control-only discriminator.
            let retry = request(&b, json!({"operation":"ProcessControl","id":id,"receipt":receipt}));
            assert_eq!(retry, json!({"control_processing_version":1,"processed":false}));
            rejected_without_commit(&b, json!({"operation":"ProcessControl","id":id,"receipt":value["id"]}));
        }
    }
}

#[test]
fn unread_messages_block_control_commit_without_losing_the_message_or_update() {
    let (_dir, a, b, id) = paired();
    let sent = request(&a, json!({"operation":"Send","id":id,"operation_id":"c".repeat(32),
        "text":"must survive","created_at":1,"reply_to":null}));
    let message = import(&b, &sent);
    let update = request(&a, json!({"operation":"UpdateKeys","id":id,"operation_id":"d".repeat(32)}));
    let receipt = import(&b, &update);
    rejected_without_commit(&b, json!({"operation":"ProcessControl","id":id,"receipt":receipt}));
    assert_eq!(request(&b, json!({"operation":"Read","id":id,"receipt":message}))["text"], "must survive");
    assert_eq!(request(&b, json!({"operation":"ProcessControl","id":id,"receipt":receipt}))["control"], "commit");
}

#[test]
fn storage_failure_does_not_publish_control_success_or_advance_epoch() {
    let (dir, a, b, id) = paired();
    let update = request(&a, json!({"operation":"UpdateKeys","id":id,"operation_id":"e".repeat(32)}));
    let receipt = import(&b, &update);
    let db = rusqlite::Connection::open(dir.path().join("b.sqlite")).unwrap();
    db.execute_batch("CREATE TRIGGER control_fail BEFORE UPDATE ON pq_messages BEGIN SELECT RAISE(ABORT,'injected control failure'); END").unwrap();
    rejected_without_commit(&b, json!({"operation":"ProcessControl","id":id,"receipt":receipt}));
    db.execute_batch("DROP TRIGGER control_fail").unwrap();
    assert_eq!(request(&b, json!({"operation":"ProcessControl","id":id,"receipt":receipt}))["control"], "commit");
}
