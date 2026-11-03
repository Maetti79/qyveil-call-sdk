//! Local transactional exclusion evidence; not authenticated remote readiness.
#![cfg(feature = "native")]
use qyveil_olm_qualification::NativeVault;
use serde_json::{json, Value};
use std::sync::{Arc, Barrier};

fn req(v: &NativeVault, input: Value) -> Value {
    serde_json::from_str(&v.pq_messaging(input.to_string()).unwrap()).unwrap()
}
fn open(dir: &tempfile::TempDir, name: &str) -> Arc<NativeVault> {
    NativeVault::open_existing_or_create(
        dir.path().join(name).to_string_lossy().into_owned(), vec![57;32]
    ).unwrap()
}
fn paired() -> (tempfile::TempDir, Arc<NativeVault>, Arc<NativeVault>, String) {
    let dir = tempfile::tempdir().unwrap();
    let (a, b) = (open(&dir, "a.sqlite"), open(&dir, "b.sqlite"));
    let offer = req(&a, json!({"operation":"Offer","production":true}));
    let answer = req(&b, json!({"operation":"Join","bundle":offer["bundle"]}));
    let accepted = req(&a, json!({"operation":"Answer","id":offer["id"],"bundle":answer["bundle"]}));
    for v in [&a, &b] {
        req(v, json!({"operation":"Confirm","id":offer["id"],"code":accepted["code"]}));
    }
    (dir, a, b, offer["id"].as_str().unwrap().into())
}
fn rejected(v: &NativeVault, input: Value) {
    let checkpoint = v.pq_checkpoint().unwrap();
    assert!(v.pq_messaging(input.to_string()).is_err());
    assert_eq!(v.pq_checkpoint().unwrap(), checkpoint);
}
fn reserve(v: &NativeVault, id: &str, op: &str) -> Value {
    req(v, json!({"operation":"ReserveRenewal","id":id,"operation_id":op}))
}
fn status(v: &NativeVault, id: &str) -> Value {
    req(v, json!({"operation":"RenewalStatus","id":id}))
}
fn send(v: &NativeVault, id: &str, op: &str) -> Value {
    req(v, json!({"operation":"Send","id":id,"operation_id":op,"text":"preserved",
        "created_at":1,"reply_to":null}))
}
fn import(v: &NativeVault, packet: &Value) -> String {
    req(v, json!({"operation":"Import","packet":packet["packet"]}))["receipt"].as_str().unwrap().into()
}
fn stored(v: &NativeVault, id: &str, message: &str) {
    req(v, json!({"operation":"TransportDelivery","id":id,"message":message,"state":"stored"}));
}
fn update(v: &NativeVault, id: &str, op: &str) -> Value {
    req(v, json!({"operation":"UpdateKeys","id":id,"operation_id":op,"reservation":op}))
}
fn control(v: &NativeVault, id: &str, receipt: &str, op: &str) -> Value {
    req(v, json!({"operation":"ProcessControl","id":id,"receipt":receipt,"reservation":op}))
}
fn fail_writes(dir: &tempfile::TempDir, name: &str) -> rusqlite::Connection {
    let db = rusqlite::Connection::open(dir.path().join(name)).unwrap();
    db.execute_batch("CREATE TRIGGER reserve_fail BEFORE UPDATE ON pq_messages BEGIN SELECT RAISE(ABORT,'injected'); END").unwrap();
    db
}
fn restore_writes(db: &rusqlite::Connection) {
    db.execute_batch("DROP TRIGGER reserve_fail").unwrap();
}

#[test]
fn reservation_survives_restart_and_excludes_new_sends_calls_and_manual_commits() {
    let (dir, a, _b, id) = paired();
    let op = "a".repeat(32);
    let start = reserve(&a, &id, &op);
    assert_eq!(start["role"], "initiator");
    assert_eq!(start["reservation"]["phase"], "prepared");
    let checkpoint = a.pq_checkpoint().unwrap();
    assert_eq!(status(&a, &id), start);
    assert_eq!(a.pq_checkpoint().unwrap(), checkpoint);
    drop(a);
    let a = open(&dir, "a.sqlite");
    assert_eq!(reserve(&a, &id, &op), start);
    for request in [
        json!({"operation":"Send","id":id,"operation_id":"b".repeat(32),"text":"blocked","created_at":1,"reply_to":null}),
        json!({"operation":"CallExport","id":id,"context":"c".repeat(64)}),
        json!({"operation":"UpdateKeys","id":id,"operation_id":op}),
        json!({"operation":"UpdateKeys","id":id,"operation_id":op,"reservation":"d".repeat(32)}),
        json!({"operation":"ReserveRenewal","id":id,"operation_id":"e".repeat(32)}),
        json!({"operation":"CompleteRenewal","id":id,"operation_id":op}),
    ] { rejected(&a, request); }
    assert_eq!(req(&a, json!({"operation":"List"}))["connections"][0]["can_send"], false);
    // Signaling exporter is intentionally available while preparing.
    assert!(req(&a, json!({"operation":"TransportExport","id":id}))["key"].is_string());
    req(&a, json!({"operation":"CancelRenewal","id":id,"operation_id":op}));
    assert_eq!(req(&a, json!({"operation":"CancelRenewal","id":id,"operation_id":op}))["last"]["outcome"], "cancelled");
    assert!(status(&a, &id)["reservation"].is_null());
    rejected(&a, json!({"operation":"ReserveRenewal","id":id,"operation_id":op}));
    send(&a, &id, &"b".repeat(32));
}

#[test]
fn reserved_round_trip_requires_fixed_roles_bound_operations_and_durable_ack() {
    let (dir, a, b, id) = paired();
    let op = "1".repeat(32);
    reserve(&a, &id, &op);
    assert_eq!(reserve(&b, &id, &op)["role"], "receiver");
    rejected(&b, json!({"operation":"UpdateKeys","id":id,"operation_id":op,"reservation":op}));
    let packet = update(&a, &id, &op);
    assert_eq!(update(&a, &id, &op), packet);
    assert_eq!(reserve(&a, &id, &op)["reservation"]["phase"], "committed");
    for v in [&a, &b] {
        rejected(v, json!({"operation":"CompleteRenewal","id":id,"operation_id":op}));
    }
    rejected(&a, json!({"operation":"CancelRenewal","id":id,"operation_id":op}));
    rejected(&a, json!({"operation":"DeleteMessage","id":id,"message":op}));
    let receipt = import(&b, &packet);
    rejected(&b, json!({"operation":"Read","id":id,"receipt":receipt}));
    rejected(&b, json!({"operation":"ProcessControl","id":id,"receipt":receipt,"reservation":"2".repeat(32)}));
    let processed = control(&b, &id, &receipt, &op);
    let ack_id = processed["ack_id"].as_str().unwrap().to_owned();
    let ack = req(&b, json!({"operation":"Resend","id":id,"message":ack_id}));
    drop(b);
    let b = open(&dir, "b.sqlite");
    assert_eq!(status(&b, &id)["reservation"]["ack_id"], ack_id);
    assert_eq!(req(&b, json!({"operation":"Resend","id":id,"message":ack_id})), ack);
    rejected(&b, json!({"operation":"CancelRenewal","id":id,"operation_id":op}));
    rejected(&b, json!({"operation":"CompleteRenewal","id":id,"operation_id":op}));
    let ack_receipt = import(&a, &ack);
    assert_eq!(control(&a, &id, &ack_receipt, &op)["control"], "ack");
    assert_eq!(reserve(&a, &id, &op)["reservation"]["phase"], "confirmed");
    req(&a, json!({"operation":"CompleteRenewal","id":id,"operation_id":op}));
    assert_eq!(req(&a, json!({"operation":"CompleteRenewal","id":id,"operation_id":op}))["last"]["outcome"], "completed");
    // Peer application traffic may clear legacy recovery_ack before local release.
    let message = send(&a, &id, &"3".repeat(32));
    let incoming = import(&b, &message);
    assert_eq!(req(&b, json!({"operation":"Read","id":id,"receipt":incoming}))["text"], "preserved");
    stored(&b, &id, &ack_id);
    req(&b, json!({"operation":"CompleteRenewal","id":id,"operation_id":op}));
    assert!(status(&b, &id)["reservation"].is_null());
    let response = send(&b, &id, &"4".repeat(32));
    let receipt = import(&a, &response);
    assert_eq!(req(&a, json!({"operation":"Read","id":id,"receipt":receipt}))["text"], "preserved");
}

#[test]
fn pending_inbound_and_unacknowledged_outbound_block_preparation() {
    let (_dir, a, b, id) = paired();
    let sent_id = "5".repeat(32);
    let packet = send(&a, &id, &sent_id);
    rejected(&a, json!({"operation":"ReserveRenewal","id":id,"operation_id":"6".repeat(32)}));
    stored(&a, &id, &sent_id);
    let receipt = import(&b, &packet);
    rejected(&b, json!({"operation":"ReserveRenewal","id":id,"operation_id":"6".repeat(32)}));
    req(&b, json!({"operation":"Read","id":id,"receipt":receipt}));
    reserve(&a, &id, &"6".repeat(32));
    reserve(&b, &id, &"6".repeat(32));
    // Exact old bytes may still be retried; no new MLS application generation.
    assert_eq!(send(&a, &id, &sent_id), packet);
}

#[test]
fn late_import_blocks_initiator_without_consuming_or_resetting_messages() {
    let (_dir, a, b, id) = paired();
    let packet = send(&b, &id, &"7".repeat(32));
    let op = "8".repeat(32);
    reserve(&a, &id, &op); // Simulate an as-yet-unimported packet.
    let receipt = import(&a, &packet);
    rejected(&a, json!({"operation":"UpdateKeys","id":id,"operation_id":op,"reservation":op}));
    req(&a, json!({"operation":"CancelRenewal","id":id,"operation_id":op}));
    assert_eq!(req(&a, json!({"operation":"Read","id":id,"receipt":receipt}))["text"], "preserved");
}

#[test]
fn cancelled_tokens_cannot_cancel_a_later_reservation_and_contacts_are_isolated() {
    let (_dir, a, _b, id) = paired();
    let op = "9".repeat(32);
    reserve(&a, &id, &op);
    req(&a, json!({"operation":"CancelRenewal","id":id,"operation_id":op}));
    reserve(&a, &id, &"a".repeat(32));
    assert_eq!(req(&a, json!({"operation":"CancelRenewal","id":id,"operation_id":op}))["reservation"]["operation_id"], "a".repeat(32));
    let other_offer = req(&a, json!({"operation":"Offer","production":true}));
    rejected(&a, json!({"operation":"CancelRenewal","id":other_offer["id"],"operation_id":"a".repeat(32)}));
    assert_eq!(status(&a, &id)["reservation"]["operation_id"], "a".repeat(32));
}

#[test]
fn failed_storage_never_publishes_reservation_commit_cancel_or_release() {
    let (dir, a, b, id) = paired();
    let op = "b".repeat(32);
    let db = fail_writes(&dir, "a.sqlite");
    rejected(&a, json!({"operation":"ReserveRenewal","id":id,"operation_id":op}));
    assert!(status(&a, &id)["reservation"].is_null());
    restore_writes(&db);
    reserve(&a, &id, &op); reserve(&b, &id, &op);
    let db = fail_writes(&dir, "a.sqlite");
    rejected(&a, json!({"operation":"CancelRenewal","id":id,"operation_id":op}));
    rejected(&a, json!({"operation":"UpdateKeys","id":id,"operation_id":op,"reservation":op}));
    assert_eq!(status(&a, &id)["reservation"]["phase"], "prepared");
    restore_writes(&db);
    let packet = update(&a, &id, &op);
    let receipt = import(&b, &packet);
    let db = fail_writes(&dir, "b.sqlite");
    rejected(&b, json!({"operation":"ProcessControl","id":id,"receipt":receipt,"reservation":op}));
    assert_eq!(status(&b, &id)["reservation"]["phase"], "prepared");
    restore_writes(&db);
    let ack_id = control(&b, &id, &receipt, &op)["ack_id"].as_str().unwrap().to_owned();
    let ack = req(&b, json!({"operation":"Resend","id":id,"message":ack_id}));
    let receipt = import(&a, &ack);
    let db = fail_writes(&dir, "a.sqlite");
    rejected(&a, json!({"operation":"ProcessControl","id":id,"receipt":receipt,"reservation":op}));
    restore_writes(&db);
    control(&a, &id, &receipt, &op);
    let db = fail_writes(&dir, "a.sqlite");
    rejected(&a, json!({"operation":"CompleteRenewal","id":id,"operation_id":op}));
    assert_eq!(status(&a, &id)["reservation"]["phase"], "confirmed");
    restore_writes(&db);
    req(&a, json!({"operation":"CompleteRenewal","id":id,"operation_id":op}));
}

#[test]
fn concurrent_prepare_and_new_send_cannot_both_succeed() {
    let (_dir, a, _b, id) = paired();
    let barrier = Arc::new(Barrier::new(3));
    let spawn = |request: Value| {
        let a = a.clone(); let barrier = barrier.clone();
        std::thread::spawn(move || { barrier.wait(); a.pq_messaging(request.to_string()).is_ok() })
    };
    let prepare = spawn(json!({"operation":"ReserveRenewal","id":id,"operation_id":"c".repeat(32)}));
    let sending = spawn(json!({"operation":"Send","id":id,"operation_id":"d".repeat(32),
        "text":"race","created_at":1,"reply_to":null}));
    barrier.wait();
    assert_ne!(prepare.join().unwrap(), sending.join().unwrap());
}
