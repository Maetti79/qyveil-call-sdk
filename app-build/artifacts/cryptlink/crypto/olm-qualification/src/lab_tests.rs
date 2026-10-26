use super::*;
use serde_json::{json, Value};
use tempfile::TempDir;

fn call(vault: &NativeVault, value: Value) -> Value {
    serde_json::from_str(&vault.laboratory(value.to_string()).unwrap()).unwrap()
}
fn connect(a: &NativeVault, b: &NativeVault) -> String {
    let offer = call(a,json!({"operation":"Offer"}));
    let answer = call(b,json!({"operation":"Join","bundle":offer["bundle"]}));
    let paired = call(a,json!({"operation":"Answer","id":offer["id"],"bundle":answer["bundle"]}));
    assert_eq!(paired["code"],answer["code"]);
    assert!(a.laboratory(json!({"operation":"Confirm","id":offer["id"],"code":"incorrect"}).to_string()).is_err());
    for vault in [a,b] { call(vault,json!({"operation":"Confirm","id":offer["id"],"code":answer["code"]})); }
    offer["id"].as_str().unwrap().to_owned()
}
fn send(vault: &NativeVault, connection: &str, number: u64, text: &str) -> String {
    call(vault,json!({"operation":"Send","id":connection,"operation_id":format!("{number:032x}"),
        "text":text,"created_at":1_790_000_000_000u64,"reply_to":null}))["packet"].as_str().unwrap().to_owned()
}
fn receive(vault: &NativeVault, id: &str, packet: &str) -> Value {
    let imported = call(vault,json!({"operation":"Import","packet":packet}));
    call(vault,json!({"operation":"Read","id":id,"receipt":imported["receipt"]}))
}

#[test]
fn isolated_lab_offline_json_pair_roundtrip_archive_delete_and_resend() {
    let root = TempDir::new().unwrap();
    let path = root.path().join("a.sqlite").to_str().unwrap().to_owned();
    let a = NativeVault::open_existing_or_create(path.clone(), vec![21;32]).unwrap();
    let b = NativeVault::open_existing_or_create(":memory:".into(),vec![22;32]).unwrap();
    let id = connect(&a,&b);
    assert!(b.laboratory(json!({"operation":"Send","id":id,"operation_id":format!("{:032x}",1),
        "text":"not established","created_at":0,"reply_to":null}).to_string()).is_err());
    let text = "Nur Testdaten · Grüße 🌍\nJSON metadata";
    let packet = send(&a,&id,1,text);
    let imported = call(&b,json!({"operation":"Import","packet":packet}));
    let before = call(&b,json!({"operation":"List"}));
    assert_eq!(before["connections"][0]["archives"],json!([]));
    assert_eq!(before["connections"][0]["can_send"],false);
    let got = call(&b,json!({"operation":"Read","id":id,"receipt":imported["receipt"]}));
    assert_eq!(got["text"],text);
    assert_eq!(got["metadata"]["created_at"],1_790_000_000_000u64);
    assert_eq!(call(&b,json!({"operation":"Read","id":id,"receipt":imported["receipt"]})),got);
    assert_eq!(call(&b,json!({"operation":"Read","id":id,"receipt":got["id"]})),got);
    let reply = send(&b,&id,2,"Reply / Antwort");
    assert_eq!(receive(&a,&id,&reply)["text"],"Reply / Antwort");
    assert_eq!(send(&a,&id,1,"changed retry cannot replace the committed packet"),packet);
    drop(a);
    let a = NativeVault::open_existing_or_create(path,vec![21;32]).unwrap();
    assert_eq!(call(&a,json!({"operation":"Resend","id":id,"message":format!("{:032x}",1)}))["packet"],packet);
    call(&b,json!({"operation":"DeleteMessage","id":id,"message":imported["receipt"]}));
    assert!(b.laboratory(json!({"operation":"Read","id":id,"receipt":got["id"]}).to_string()).is_err());
    assert_eq!(call(&b,json!({"operation":"Import","packet":packet}))["duplicate"],true);
    call(&a,json!({"operation":"DeleteMessage","id":id,"message":format!("{:032x}",1)}));
    assert!(a.laboratory(json!({"operation":"Send","id":id,"operation_id":format!("{:032x}",1),
        "text":"deleted","created_at":0,"reply_to":null}).to_string()).is_err());
}

#[test]
fn isolated_lab_authentication_schema_and_replay_fail_closed() {
    let a = NativeVault::open_existing_or_create(":memory:".into(),vec![31;32]).unwrap();
    let b = NativeVault::open_existing_or_create(":memory:".into(),vec![32;32]).unwrap();
    assert!(a.laboratory(r#"{"operation":"Offer","extra":true}"#.into()).is_err());
    assert!(a.laboratory(r#"{"operation":"Offer","operation":"List"}"#.into()).is_err());
    let offer = call(&a,json!({"operation":"Offer"}));
    let mut modified: Value = serde_json::from_str(offer["bundle"].as_str().unwrap()).unwrap();
    modified["connection"] = json!("f".repeat(32));
    assert!(b.laboratory(json!({"operation":"Join","bundle":modified.to_string()}).to_string()).is_err());
    modified = serde_json::from_str(offer["bundle"].as_str().unwrap()).unwrap();
    modified["version"] = json!(1);
    assert!(b.laboratory(json!({"operation":"Join","bundle":modified.to_string()}).to_string()).is_err());
    let answer = call(&b,json!({"operation":"Join","bundle":offer["bundle"]}));
    assert!(b.laboratory(json!({"operation":"Join","bundle":offer["bundle"]}).to_string()).is_err());
    assert!(a.laboratory(json!({"operation":"Send","id":offer["id"],"operation_id":"1".repeat(32),
        "text":"unconfirmed","created_at":0,"reply_to":null}).to_string()).is_err());
    call(&a,json!({"operation":"Answer","id":offer["id"],"bundle":answer["bundle"]}));
    for vault in [&a,&b] { call(vault,json!({"operation":"Confirm","id":offer["id"],"code":answer["code"]})); }
    let id = offer["id"].as_str().unwrap();
    let packet = send(&a,id,5,"authenticated text");
    let mut bad: Value = serde_json::from_str(&packet).unwrap();
    bad["version"] = json!(1);
    assert!(b.laboratory(json!({"operation":"Import","packet":bad.to_string()}).to_string()).is_err());
    bad = serde_json::from_str(&packet).unwrap();
    let body = bad["body"].as_str().unwrap().to_owned();
    let mut bytes = body.into_bytes();
    let index = bytes.len()-5;
    bytes[index] = if bytes[index] == b'A' { b'B' } else { b'A' };
    bad["body"] = json!(String::from_utf8(bytes).unwrap());
    if let Ok(imported) = b.laboratory(json!({"operation":"Import","packet":bad.to_string()}).to_string()) {
        let imported: Value = serde_json::from_str(&imported).unwrap();
        assert!(b.laboratory(json!({"operation":"Read","id":id,"receipt":imported["receipt"]}).to_string()).is_err());
    }
    assert_eq!(receive(&b,id,&packet)["text"],"authenticated text");
    call(&b,json!({"operation":"Retire","id":id}));
    assert!(b.laboratory(json!({"operation":"Join","bundle":offer["bundle"]}).to_string()).is_err());
}

#[test]
fn isolated_lab_metadata_limits_reordering_and_skipped_key_eviction() {
    let a = NativeVault::open_existing_or_create(":memory:".into(),vec![41;32]).unwrap();
    let b = NativeVault::open_existing_or_create(":memory:".into(),vec![42;32]).unwrap();
    let id = connect(&a,&b);
    receive(&b,&id,&send(&a,&id,1,"initial"));
    receive(&a,&id,&send(&b,&id,2,"reply"));
    for text in ["x".repeat(701),"🌍".repeat(600)] {
        assert!(a.laboratory(json!({"operation":"Send","id":id,"operation_id":format!("{:032x}",3),
            "text":text,"created_at":0,"reply_to":null}).to_string()).is_err());
    }
    let packets: Vec<_> = (3..46).map(|n|send(&a,&id,n,"reorder")).collect();
    receive(&b,&id,packets.last().unwrap());
    receive(&b,&id,&packets[30]);
    receive(&b,&id,&packets[15]);
    let old = call(&b,json!({"operation":"Import","packet":packets[0]}));
    assert!(b.laboratory(json!({"operation":"Read","id":id,"receipt":old["receipt"]}).to_string()).is_err());
    let still_valid = receive(&b,&id,&packets[25]);
    assert_eq!(still_valid["text"],"reorder");
}

#[test]
fn isolated_lab_commit_failure_does_not_release_or_consume() {
    let root = TempDir::new().unwrap();
    let path = root.path().join("b.sqlite").to_str().unwrap().to_owned();
    let a = NativeVault::open_existing_or_create(":memory:".into(),vec![51;32]).unwrap();
    let b = NativeVault::open_existing_or_create(path.clone(),vec![52;32]).unwrap();
    let id = connect(&a,&b);
    let packet = send(&a,&id,1,"commit atomically");
    let imported = call(&b,json!({"operation":"Import","packet":packet}));
    let db = Connection::open(path).unwrap();
    db.execute_batch("CREATE TRIGGER fail_lab BEFORE UPDATE ON isolated_lab BEGIN SELECT RAISE(ABORT,'injected'); END").unwrap();
    assert!(b.laboratory(json!({"operation":"Read","id":id,"receipt":imported["receipt"]}).to_string()).is_err());
    db.execute_batch("DROP TRIGGER fail_lab").unwrap();
    assert_eq!(call(&b,json!({"operation":"Read","id":id,"receipt":imported["receipt"]}))["text"],"commit atomically");
    db.execute_batch("CREATE TRIGGER fail_lab BEFORE UPDATE ON isolated_lab BEGIN SELECT RAISE(ABORT,'injected'); END").unwrap();
    assert!(b.laboratory(json!({"operation":"Send","id":id,"operation_id":format!("{:032x}",2),
        "text":"retry","created_at":0,"reply_to":null}).to_string()).is_err());
    db.execute_batch("DROP TRIGGER fail_lab").unwrap();
    assert_eq!(receive(&a,&id,&send(&b,&id,2,"retry"))["text"],"retry");
}

#[test]
fn message_padding_is_encrypted_bounded_and_resend_is_stable() {
    let a = NativeVault::open_existing_or_create(":memory:".into(), vec![81;32]).unwrap();
    let b = NativeVault::open_existing_or_create(":memory:".into(), vec![82;32]).unwrap();
    let id = connect(&a, &b);
    let mut lengths = std::collections::BTreeSet::new();
    for n in 1..=16 {
        let text = if n == 16 { "\u{0001}".repeat(700) } else { "same message".into() };
        let packet = send(&a, &id, n, &text);
        assert!(packet.len() < crate::lab_schema::MAX_WIRE);
        assert!(!packet.contains("padding"));
        let clear = receive(&b, &id, &packet);
        assert_eq!(clear["text"], text);
        let padding = clear["padding"].as_str().unwrap();
        assert!((512..=2558).contains(&padding.len()));
        assert!(padding.bytes().all(|c| c.is_ascii_hexdigit()));
        lengths.insert(padding.len());
        let resend = call(&a, json!({"operation":"Resend","id":id,"message":format!("{n:032x}")}));
        assert_eq!(resend["packet"], packet);
    }
    assert!(lengths.len() > 1);
}

#[test]
fn isolated_lab_inner_schema_rejects_duplicates_and_context_substitution() {
    use crate::lab_schema::*;
    let message = Message { domain: DOMAIN.into(), version: 2, kind: "text".into(),
        id: "1".repeat(32), connection: "2".repeat(32), transcript: "3".repeat(64),
        sender: "alice".into(), recipient:"bob".into(), text:"sample".into(),
        metadata:Metadata { created_at:0, reply_to:Some("4".repeat(32)) }, padding: String::new() };
    let raw = encode(&message).unwrap();
    assert!(!raw.contains("padding"), "Historical unpadded messages remain readable");
    assert!(decode::<Message>(&raw).is_ok());
    for padding in ["f".repeat(2560), "z".repeat(512), "f".repeat(513)] {
        let mut invalid = message.clone();
        invalid.padding = padding;
        assert!(invalid.validate(&"2".repeat(32), &"3".repeat(64), "alice", "bob").is_err());
    }
    let duplicate = raw.replacen("\"version\":2", "\"version\":2,\"version\":2", 1);
    assert!(decode::<Message>(&duplicate).is_err());
    let extra = raw.replacen("\"created_at\":0", "\"created_at\":0,\"extra\":true", 1);
    assert!(decode::<Message>(&extra).is_err());
    assert!(message.validate(&"2".repeat(32), &"3".repeat(64), "alice", "bob").is_ok());
    assert!(message.validate(&"2".repeat(32), &"3".repeat(64), "mallory", "bob").is_err());
    assert!(message.validate(&"5".repeat(32), &"3".repeat(64), "alice", "bob").is_err());
    assert!(message.validate(&"2".repeat(32), &"6".repeat(64), "alice", "bob").is_err());
}

#[test]
fn experimental_messages_domain_pairing_and_lab_separation() {
    let a = NativeVault::open_existing_or_create(":memory:".into(),vec![61;32]).unwrap();
    let b = NativeVault::open_existing_or_create(":memory:".into(),vec![62;32]).unwrap();
    let offer = call(&a,json!({"operation":"Offer","production":true}));
    let bundle: Value = serde_json::from_str(offer["bundle"].as_str().unwrap()).unwrap();
    assert_eq!(bundle["domain"],crate::lab_schema::MESSAGE_DOMAIN);
    let answer = call(&b,json!({"operation":"Join","bundle":offer["bundle"]}));
    let paired = call(&a,json!({"operation":"Answer","id":offer["id"],"bundle":answer["bundle"]}));
    assert_eq!(answer["code"],paired["code"]);
    for vault in [&a,&b] {call(vault,json!({"operation":"Confirm","id":offer["id"],"code":answer["code"]}));}
    let id = offer["id"].as_str().unwrap();
    let named = call(&a,json!({"operation":"Rename","id":id,"name":"Local name"}));
    assert_eq!(named["name"],"Local name");
    let packet = send(&a,id,1,"Experimental message");
    let mut altered: Value = serde_json::from_str(&packet).unwrap();
    altered["domain"] = json!(crate::lab_schema::DOMAIN);
    assert!(b.laboratory(json!({"operation":"Import","packet":altered.to_string()}).to_string()).is_err());
    let clear = receive(&b,id,&packet);
    assert_eq!(clear["domain"],crate::lab_schema::MESSAGE_DOMAIN);
    assert_eq!(clear["text"],"Experimental message");
    assert_eq!(receive(&a,id,&send(&b,id,2,"Reply"))["text"],"Reply");
}