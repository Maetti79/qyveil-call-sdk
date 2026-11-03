#[test]
fn old_digest_buffer_keeps_cursor_valid_after_compression_panic() {
    use block_buffer::{EagerBuffer, generic_array::typenum::U4};
    let mut buffer = EagerBuffer::<U4>::new(&[1, 2]);
    let failed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        buffer.digest_blocks(&[3, 0xff], |_| panic!("compression failure fixture"));
    }));
    assert!(failed.is_err());
    // 0.10 has a separate cursor, unlike the inline-cursor advisory's PoC.
    assert_eq!(buffer.get_pos(), 2);
    buffer.reset();
    let mut seen = Vec::new();
    buffer.digest_blocks(&[4, 5, 6, 7], |blocks| seen.extend_from_slice(&blocks[0]));
    assert_eq!(seen, [4, 5, 6, 7]);
    assert_eq!(buffer.get_pos(), 0);
}

use super::*;
#[path = "pq_padding_tests.rs"]
mod padding;
#[path = "pq_review_tests.rs"]
mod release_review;
#[path = "pq_transport_tests.rs"]
mod transport;
#[path = "pq_inspection_tests.rs"]
mod inspection;
#[path = "pq_file_tests.rs"]
mod files;
#[path = "pq_renewal_tests.rs"]
mod renewal_tracking;
fn run(s: &mut String, r: Value) -> Value {
    let (next, out) = request(s, &r.to_string()).unwrap(); *s = next;
    serde_json::from_str(&out).unwrap()
}
fn pair() -> (String, String, String) {
    let mut a = empty_state().to_string(); let mut b = empty_state().to_string();
    let offer = run(&mut a,json!({"operation":"Offer","production":true}));
    let id = offer["id"].as_str().unwrap().to_string();
    let answer = run(&mut b,json!({"operation":"Join","bundle":offer["bundle"]}));
    let accepted = run(&mut a,json!({"operation":"Answer","id":id,"bundle":answer["bundle"]}));
    assert_eq!(accepted["code"],answer["code"]);
    assert_eq!(accepted["protocol_version"],3);
    for state in [&mut a,&mut b] { run(state,json!({"operation":"Confirm","id":id,"code":accepted["code"]})); }
    (a,b,id)
}
fn send(s: &mut String, id: &str, n: char, text: &str) -> String {
    run(s,json!({"operation":"Send","id":id,"operation_id":n.to_string().repeat(32),"text":text,"created_at":1,"reply_to":null}))["packet"].as_str().unwrap().into()
}
#[test]
fn panic_clears_history_but_keeps_verified_pairing_and_ratchet() {
    let (mut a,mut b,id)=pair();
    run(&mut b,json!({"operation":"Rename","id":id,"name":"Private name"}));
    let packet=send(&mut a,&id,'a',"private text");
    run(&mut b,json!({"operation":"Import","packet":packet}));
    send(&mut b,&id,'b',"outgoing private text");
    let before: State=serde_json::from_str(&b).unwrap();
    run(&mut b,json!({"operation":"PanicClear","name_prefix":"Contact"}));
    let after: State=serde_json::from_str(&b).unwrap();
    assert_eq!(before.connections[&id].storage,after.connections[&id].storage);
    assert_eq!(before.connections[&id].signer,after.connections[&id].signer);
    let p=&run(&mut b,json!({"operation":"List"}))["connections"][0];
    assert_eq!(p["name"],"Contact 1");
    assert_eq!(p["confirmed"],true);
    for key in ["pending","outbox","archives"] { assert_eq!(p[key],json!([])); }
    // A duplicate may be acknowledged idempotently, but never restored.
    let _=run(&mut b,json!({"operation":"Import","packet":packet}));
    assert_eq!(run(&mut b,json!({"operation":"List"}))["connections"][0]["pending"],json!([]));
    let fresh=send(&mut a,&id,'c',"new after cleanup");
    let receipt=run(&mut b,json!({"operation":"Import","packet":fresh}));
    assert_eq!(run(&mut b,json!({"operation":"Read","id":id,"receipt":receipt["receipt"]}))["text"],"new after cleanup");
    run(&mut b,json!({"operation":"PanicClear","name_prefix":"Kontakt"}));
    assert_eq!(run(&mut b,json!({"operation":"List"}))["connections"][0]["name"],"Kontakt 1");
}

#[test]
fn message_options_are_combinable_and_password_failure_is_non_consuming() {
    for once in [false,true] {for protected in [false,true] {
        let (mut a,mut b,id)=pair();
        let mut req=json!({"operation":"Send","id":id,"operation_id":"f".repeat(32),
            "text":"Only the recipient should read this","created_at":1,"reply_to":null,"one_time":once});
        if protected {req["password"]=json!("private words 123");}
        let packet=run(&mut a,req.clone())["packet"].as_str().unwrap().to_string();
        assert_eq!(run(&mut a,req.clone())["packet"],packet);
        if protected {
            let mut changed=req.clone();changed["text"]=json!("Different content, same operation");
            assert!(request(&a,&changed.to_string()).is_err());
            req["password"]=json!("incorrect password");
            let before=a.clone();assert!(request(&a,&req.to_string()).is_err());assert_eq!(a,before);
        }
        let receipt=run(&mut b,json!({"operation":"Import","packet":packet}))["receipt"].as_str().unwrap().to_string();
        let mut read=json!({"operation":"Read","id":id,"receipt":receipt});
        if once || protected {
            let before=b.clone();
            let mut auto=read.clone();auto["automatic"]=json!(true);
            assert_eq!(run(&mut b,auto)["tap_required"],true);
            assert_eq!(before,b,"automatic inspection must not consume protected messages");
            let before=a.clone();
            assert_eq!(run(&mut a,json!({"operation":"Read","id":id,"receipt":"f".repeat(32),"automatic":true}))["tap_required"],true);
            assert_eq!(before,a);
        }
        if protected {
            let before=b.clone();
            assert_eq!(run(&mut b,read.clone())["password_required"],true);assert_eq!(b,before);
            read["password"]=json!("incorrect password");
            assert!(request(&b,&read.to_string()).is_err());assert_eq!(b,before);
            read["password"]=json!("private words 123");
        }
        if !once && !protected {
            let mut auto=read.clone();auto["automatic"]=json!(true);
            assert_eq!(run(&mut b,auto)["text"],"Only the recipient should read this");
        }
        let result=run(&mut b,read.clone());
        assert_eq!(result["text"],"Only the recipient should read this");
        assert_eq!(result["one_time"],once);
        if once {
            assert!(request(&b,&read.to_string()).is_err());
            assert!(request(&b,&json!({"operation":"Import","packet":packet}).to_string()).is_err());
            assert!(run(&mut b,json!({"operation":"List"}))["connections"][0]["archives"].as_array().unwrap().is_empty());
        } else {assert_eq!(run(&mut b,read)["text"],result["text"]);}
        let follow=send(&mut a,&id,'e',"Ratchet still works");
        let receipt=run(&mut b,json!({"operation":"Import","packet":follow}))["receipt"].clone();
        assert_eq!(run(&mut b,json!({"operation":"Read","id":id,"receipt":receipt}))["text"],"Ratchet still works");
    }}
}

#[test]
fn message_password_boundaries_and_binding() {
    let password=|s:&str|Password(s.to_string());
    let salt=[0u8;16];
    assert!(password_key(&password("1234567"),&salt).is_err());
    assert!(password_key(&password(&"a".repeat(21)),&salt).is_err());
    assert!(password_key(&password("12345678"),&salt).is_ok());
    assert!(password_key(&password(&"é".repeat(20)),&salt).is_ok());
    let (mut a,_,id)=pair();
    let req=json!({"operation":"Send","id":id,"operation_id":"d".repeat(32),"text":"secret","created_at":1,
        "reply_to":null,"password":"private words 123","one_time":true});
    run(&mut a,req);
    let state:State=serde_json::from_str(&a).unwrap();let p=&state.connections[&id];
    let plain=open(&p.archive_key,&archive_aad(&id,&"d".repeat(32)),&p.archives[&"d".repeat(32)]).unwrap();
    let mut m:Message=serde_json::from_slice(&plain).unwrap();
    assert_eq!(m.text,"Password protected");
    m.options.as_mut().unwrap().one_time=false;
    assert!(reveal_message(&m,Some(&password("private words 123"))).is_err());
}
#[test]
fn shared_core_pairs_and_exchanges_protected_json_in_both_directions() {
    let (mut a,mut b,id)=pair();
    let packet=send(&mut a,&id,'a',"Meet me at 4pm at Central Park");
    assert!(!packet.contains("Central Park"));
    let r=run(&mut b,json!({"operation":"Import","packet":packet}));
    let msg=run(&mut b,json!({"operation":"Read","id":id,"receipt":r["receipt"]}));
    assert_eq!(msg["text"],"Meet me at 4pm at Central Park");
    assert_eq!(msg["version"],4);
    let reply=send(&mut b,&id,'b',"🔒 reply");
    let r=run(&mut a,json!({"operation":"Import","packet":reply}));
    assert_eq!(run(&mut a,json!({"operation":"Read","id":id,"receipt":r["receipt"]}))["text"],"🔒 reply");
}
#[test]
fn corrupt_then_intact_out_of_order_and_durable_retry_keep_state() {
    let (mut a,mut b,id)=pair();
    let first=send(&mut a,&id,'a',"first"); let second=send(&mut a,&id,'b',"second");
    let mut damaged: Envelope=parse(&second).unwrap();
    let mut bytes=decode(&damaged.body).unwrap(); *bytes.last_mut().unwrap()^=1;
    damaged.body=B64.encode(bytes);
    let r=run(&mut b,json!({"operation":"Import","packet":enc(&damaged).unwrap()}));
    let saved=b.clone();
    assert!(request(&b,&json!({"operation":"Read","id":id,"receipt":r["receipt"]}).to_string()).is_err());
    assert_eq!(b,saved);
    let r=run(&mut b,json!({"operation":"Import","packet":second}));
    assert_eq!(run(&mut b,json!({"operation":"Read","id":id,"receipt":r["receipt"]}))["text"],"second");
    let r=run(&mut b,json!({"operation":"Import","packet":first}));
    assert_eq!(run(&mut b,json!({"operation":"Read","id":id,"receipt":r["receipt"]}))["text"],"first");
    assert_eq!(run(&mut b,json!({"operation":"Import","packet":first}))["duplicate"],true);
    assert_eq!(send(&mut a,&id,'a',"first"),first);
    assert!(request(&a,&json!({"operation":"Send","id":id,"operation_id":"a".repeat(32),"text":"different","created_at":1,"reply_to":null}).to_string()).is_err());
}
#[test]
fn rejects_legacy_classical_wrong_confirmation_and_unconfirmed_send() {
    let mut a=empty_state().to_string();
    let offer=run(&mut a,json!({"operation":"Offer"}));
    let mut old: Value=serde_json::from_str(offer["bundle"].as_str().unwrap()).unwrap();
    old["version"]=json!(2); old["domain"]=json!("qyveil-messages-olm2");
    assert!(request(empty_state(),&json!({"operation":"Join","bundle":old.to_string()}).to_string()).is_err());
    assert!(request(&a,&json!({"operation":"Send","id":offer["id"],"operation_id":"a".repeat(32),"text":"no","created_at":1,"reply_to":null}).to_string()).is_err());
    assert!(request(&a,&json!({"operation":"Confirm","id":offer["id"],"code":"fake"}).to_string()).is_err());
    assert!(request(r#"{"connections":{},"retired":[]}"#,r#"{"operation":"List"}"#).is_err());
}
#[test]
fn rejects_modified_key_package_and_welcome_without_consuming_pairing() {
    let mut a=empty_state().to_string(); let mut b=empty_state().to_string();
    let offer=run(&mut a,json!({"operation":"Offer"}));
    let mut bad: Bundle=parse(offer["bundle"].as_str().unwrap()).unwrap();
    let mut bytes=decode(&bad.data).unwrap(); *bytes.last_mut().unwrap()^=1; bad.data=B64.encode(bytes);
    assert!(request(&b,&json!({"operation":"Join","bundle":enc(&bad).unwrap()}).to_string()).is_err());
    let answer=run(&mut b,json!({"operation":"Join","bundle":offer["bundle"]}));
    let mut bad: Bundle=parse(answer["bundle"].as_str().unwrap()).unwrap();
    let mut bytes=decode(&bad.data).unwrap(); *bytes.last_mut().unwrap()^=1; bad.data=B64.encode(bytes);
    assert!(request(&a,&json!({"operation":"Answer","id":offer["id"],"bundle":enc(&bad).unwrap()}).to_string()).is_err());
    let accepted=run(&mut a,json!({"operation":"Answer","id":offer["id"],"bundle":answer["bundle"]}));
    assert_eq!(accepted["code"],answer["code"]);
    assert_eq!(accepted["code"].as_str().unwrap().replace('-',"").len(),96);
}
#[test]
fn rejects_a_valid_mls_welcome_with_a_third_participant() {
    let mut a=empty_state().to_string();
    let out=run(&mut a,json!({"operation":"Offer"}));
    let offer: Bundle=parse(out["bundle"].as_str().unwrap()).unwrap();
    let (mut malicious,provider,signer)=new_peer(offer.connection.clone(),"answer").unwrap();
    let kp=KeyPackageIn::tls_deserialize_exact(decode(&offer.data).unwrap().as_slice()).unwrap()
        .validate(provider.crypto(),ProtocolVersion::Mls10).unwrap();
    let third=SignatureKeyPair::new(CS.signature_algorithm()).unwrap();
    let third_kp=KeyPackage::builder().build(CS,&provider,&third,credential(&third)).unwrap();
    let config=MlsGroupCreateConfig::builder().ciphersuite(CS).use_ratchet_tree_extension(true).build();
    let mut g=MlsGroup::new_with_group_id(&provider,&signer,&config,
        GroupId::from_slice(offer.connection.as_bytes()),credential(&signer)).unwrap();
    let (_,welcome,_)=g.add_members(&provider,&signer,&[kp,third_kp.key_package().clone()]).unwrap();
    malicious.own.data=B64.encode(welcome.tls_serialize_detached().unwrap());
    malicious.own.parent=hash(enc(&offer).unwrap().as_bytes());
    assert!(request(&a,&json!({"operation":"Answer","id":out["id"],"bundle":enc(&malicious.own).unwrap()}).to_string()).is_err());
    let mut b=empty_state().to_string();
    let legit=run(&mut b,json!({"operation":"Join","bundle":out["bundle"]}));
    run(&mut a,json!({"operation":"Answer","id":out["id"],"bundle":legit["bundle"]}));
}
#[test]
fn native_vault_commits_pq_only_after_sqlite_success_and_reopens() {
    let dir=tempfile::tempdir().unwrap(); let path=dir.path().join("vault.db").to_str().unwrap().to_string();
    let vault=NativeVault::open_existing_or_create(path.clone(),vec![42;32]).unwrap();
    let offer: Value=serde_json::from_str(&vault.pq_messaging(r#"{"operation":"Offer"}"#.into()).unwrap()).unwrap();
    let mut b=empty_state().to_string();
    let answer=run(&mut b,json!({"operation":"Join","bundle":offer["bundle"]}));
    let id=offer["id"].as_str().unwrap();
    vault.pq_messaging(json!({"operation":"Answer","id":id,"bundle":answer["bundle"]}).to_string()).unwrap();
    vault.pq_messaging(json!({"operation":"Confirm","id":id,"code":answer["code"]}).to_string()).unwrap();
    run(&mut b,json!({"operation":"Confirm","id":id,"code":answer["code"]}));
    let packet=send(&mut b,id,'c',"sqlite commit");
    let r: Value=serde_json::from_str(&vault.pq_messaging(json!({"operation":"Import","packet":packet}).to_string()).unwrap()).unwrap();
    vault.database.lock().unwrap().execute_batch("CREATE TRIGGER fail_pq BEFORE UPDATE ON pq_messages BEGIN SELECT RAISE(FAIL,'synthetic'); END;").unwrap();
    let read=json!({"operation":"Read","id":id,"receipt":r["receipt"]}).to_string();
    assert!(vault.pq_messaging(read.clone()).is_err());
    vault.database.lock().unwrap().execute_batch("DROP TRIGGER fail_pq").unwrap();
    drop(vault);
    let vault=NativeVault::open_existing_or_create(path,vec![42;32]).unwrap();
    let msg: Value=serde_json::from_str(&vault.pq_messaging(read).unwrap()).unwrap();
    assert_eq!(msg["text"],"sqlite commit");
}
