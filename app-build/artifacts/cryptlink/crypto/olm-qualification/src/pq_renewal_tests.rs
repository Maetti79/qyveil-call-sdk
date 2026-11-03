use super::*;

#[test]
fn counters_are_epoch_bound_non_consuming_and_do_not_count_retries_or_archives() {
    let (mut a, mut b, id) = pair();
    let packet = send(&mut a, &id, 'a', "tracked");
    assert_eq!(send(&mut a, &id, 'a', "tracked"), packet);
    assert_eq!(run(&mut a, json!({"operation":"RenewalStatus","id":id}))["traffic"], json!({"sent":1,"received":0}));
    let receipt = run(&mut b, json!({"operation":"Import","packet":packet}))["receipt"].clone();
    assert_eq!(run(&mut b, json!({"operation":"RenewalStatus","id":id}))["traffic"], json!({"sent":0,"received":0}));
    for _ in 0..2 { run(&mut b, json!({"operation":"Read","id":id,"receipt":receipt})); }
    assert_eq!(run(&mut b, json!({"operation":"RenewalStatus","id":id}))["traffic"], json!({"sent":0,"received":1}));
    let update = run(&mut a, json!({"operation":"UpdateKeys","id":id,"operation_id":"b".repeat(32)}));
    assert_eq!(run(&mut a, json!({"operation":"RenewalStatus","id":id}))["traffic"], json!({"sent":0,"received":0}));
    let receipt = run(&mut b, json!({"operation":"Import","packet":update["packet"]}))["receipt"].clone();
    run(&mut b, json!({"operation":"ProcessControl","id":id,"receipt":receipt}));
    assert_eq!(run(&mut b, json!({"operation":"RenewalStatus","id":id}))["traffic"], json!({"sent":0,"received":0}));
}

#[test]
fn password_failure_does_not_claim_inbound_processing() {
    let (mut a, mut b, id) = pair();
    let sent = run(&mut a, json!({"operation":"Send","id":id,"operation_id":"c".repeat(32),
        "text":"protected","created_at":1,"reply_to":null,"one_time":true,"password":"fixture-password"}));
    let receipt = run(&mut b, json!({"operation":"Import","packet":sent["packet"]}))["receipt"].clone();
    run(&mut b, json!({"operation":"Read","id":id,"receipt":receipt}));
    assert_eq!(run(&mut b, json!({"operation":"RenewalStatus","id":id}))["traffic"]["received"], 0);
    run(&mut b, json!({"operation":"Read","id":id,"receipt":receipt,"password":"fixture-password"}));
    assert_eq!(run(&mut b, json!({"operation":"RenewalStatus","id":id}))["traffic"]["received"], 1);
}

#[test]
fn old_epochs_are_untracked_until_an_explicit_manual_renewal() {
    let (mut a, mut b, id) = pair();
    let mut old: Value = serde_json::from_str(&a).unwrap();
    old["connections"][&id].as_object_mut().unwrap().remove("renewal_traffic");
    a = old.to_string();
    assert!(run(&mut a, json!({"operation":"RenewalStatus","id":id}))["traffic"].is_null());
    assert!(request(&a, &json!({"operation":"ReserveRenewal","id":id,"operation_id":"d".repeat(32)}).to_string()).is_err());
    let update = run(&mut a, json!({"operation":"UpdateKeys","id":id,"operation_id":"d".repeat(32)}));
    let receipt = run(&mut b, json!({"operation":"Import","packet":update["packet"]}))["receipt"].clone();
    run(&mut b, json!({"operation":"ProcessControl","id":id,"receipt":receipt}));
    assert_eq!(run(&mut a, json!({"operation":"RenewalStatus","id":id}))["traffic"], json!({"sent":0,"received":0}));
}

#[test]
fn panic_preserves_authenticated_reserved_controls_but_not_application_messages() {
    let (mut a, mut b, id) = pair();
    let message = send(&mut a, &id, 'e', "must be deleted by panic");
    run(&mut a, json!({"operation":"TransportDelivery","id":id,"message":"e".repeat(32),"state":"stored"}));
    let op = "f".repeat(32);
    for state in [&mut a, &mut b] { run(state, json!({"operation":"ReserveRenewal","id":id,"operation_id":op})); }
    let update = run(&mut a, json!({"operation":"UpdateKeys","id":id,"operation_id":op,"reservation":op}));
    let app = run(&mut b, json!({"operation":"Import","packet":message}))["receipt"].clone();
    let commit = run(&mut b, json!({"operation":"Import","packet":update["packet"]}))["receipt"].clone();
    run(&mut b, json!({"operation":"PanicClear","name_prefix":"Contact"}));
    assert!(request(&b, &json!({"operation":"Read","id":id,"receipt":app}).to_string()).is_err());
    let result = run(&mut b, json!({"operation":"ProcessControl","id":id,"receipt":commit,"reservation":op}));
    let ack = run(&mut b, json!({"operation":"Resend","id":id,"message":result["ack_id"]}));
    let receipt = run(&mut a, json!({"operation":"Import","packet":ack["packet"]}))["receipt"].clone();
    run(&mut a, json!({"operation":"PanicClear","name_prefix":"Contact"}));
    assert_eq!(run(&mut a, json!({"operation":"ProcessControl","id":id,"receipt":receipt,"reservation":op}))["control"], "ack");
    let list = run(&mut a, json!({"operation":"List"}));
    assert_eq!(list["connections"][0]["archives"], json!([]));
}
