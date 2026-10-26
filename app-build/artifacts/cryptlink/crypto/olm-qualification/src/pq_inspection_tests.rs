use super::*;

fn expected(once: bool, password: bool) -> Value {
    json!({"protection_version":1,"one_time":once,"password_protected":password,"tap_required":once || password})
}

#[test]
fn inspection_is_authenticated_repeatable_and_never_consumes_any_combination() {
    for once in [false,true] { for protected in [false,true] {
        let (mut a,mut b,id) = pair();
        let mut send = json!({"operation":"Send","id":id,"operation_id":"a".repeat(32),
            "text":"secret never returned by inspection","created_at":1,"reply_to":null,"one_time":once});
        if protected { send["password"] = json!("private words 123"); }
        let packet = run(&mut a,send)["packet"].as_str().unwrap().to_owned();
        let receipt = run(&mut b,json!({"operation":"Import","packet":packet}))["receipt"].clone();
        let inspect = json!({"operation":"Inspect","id":id,"receipt":receipt});
        let original = b.clone();
        // Repeat and simulate cancellation/restart by restoring the serialized state.
        for _ in 0..3 {
            assert_eq!(run(&mut b,inspect.clone()),expected(once,protected));
            assert_eq!(b,original,"inspection must preserve ALL state, not just ratchets");
            b = original.clone();
        }
        let sent = a.clone();
        assert_eq!(run(&mut a,json!({"operation":"Inspect","id":id,"receipt":"a".repeat(32)})),expected(once,protected));
        assert_eq!(a,sent,"sender archives must also remain intact");
        let mut read = json!({"operation":"Read","id":id,"receipt":receipt});
        if protected {
            assert_eq!(run(&mut b,read.clone()),json!({"password_required":true}));
            assert_eq!(b,original,"a cancelled password prompt is non-consuming");
            read["password"] = json!("incorrect password");
            assert!(request(&b,&read.to_string()).is_err());
            assert_eq!(b,original);
            assert_eq!(run(&mut b,inspect.clone()),expected(once,protected));
            assert_eq!(b,original);
            read["password"] = json!("private words 123");
        }
        assert_eq!(run(&mut b,read)["text"],"secret never returned by inspection");
        if once {
            assert!(request(&b,&inspect.to_string()).is_err());
            assert!(request(&b,&json!({"operation":"Import","packet":packet}).to_string()).is_err());
        } else {
            let archived = b.clone();
            assert_eq!(run(&mut b,inspect),expected(once,protected));
            assert_eq!(b,archived);
        }
        let next = send_followup(&mut a,&id);
        let r = run(&mut b,json!({"operation":"Import","packet":next}))["receipt"].clone();
        assert_eq!(run(&mut b,json!({"operation":"Read","id":id,"receipt":r}))["text"],"next generation");
    }}
}
fn send_followup(a: &mut String,id: &str) -> String { send(a,id,'b',"next generation") }

#[test]
fn inspection_rejects_forged_flags_corruption_and_unknown_policy() {
    let (mut a,mut b,id) = pair();
    let packet = send(&mut a,&id,'a',"bound payload");
    let mut envelope: Value = serde_json::from_str(&packet).unwrap();
    envelope["one_time"] = json!(true);
    assert!(request(&b,&json!({"operation":"Import","packet":envelope.to_string()}).to_string()).is_err());
    // Corrupt a canonical ciphertext without changing its outer format.
    let mut e: Envelope = serde_json::from_str(&packet).unwrap();
    let mut body = decode(&e.body).unwrap();
    let last = body.len()-1; body[last] ^= 1; e.body = B64.encode(body);
    let corrupt = enc(&e).unwrap();
    if let Ok((next,receipt)) = request(&b,&json!({"operation":"Import","packet":corrupt}).to_string()) {
        let receipt: Value = serde_json::from_str(&receipt).unwrap();
        assert!(request(&next,&json!({"operation":"Inspect","id":id,"receipt":receipt["receipt"]}).to_string()).is_err());
    }
    let receipt = run(&mut b,json!({"operation":"Import","packet":packet}))["receipt"].clone();
    assert!(request(&b,&json!({"operation":"Inspect","id":id,"receipt":receipt,"one_time":true}).to_string()).is_err());
    assert!(request(&b,&json!({"operation":"Inspect","id":"0".repeat(32),"receipt":receipt}).to_string()).is_err());
    // Sender-authenticated but unsupported policies fail closed, too.
    let state: State = serde_json::from_str(&a).unwrap();
    let p = &state.connections[&id];
    let plain = open(&p.archive_key,&archive_aad(&id,&"a".repeat(32)),&p.archives[&"a".repeat(32)]).unwrap();
    let mut m: Message = serde_json::from_slice(&plain).unwrap();
    m.options = Some(MessageOptions{version:2,one_time:true,password:None});
    assert!(protection(&m).is_err());
}

#[cfg(feature="native")]
#[test]
fn native_inspection_survives_reopen_without_changing_sql_checkpoint() {
    for once in [false,true] { for protected in [false,true] {
        let (mut a,b,id) = pair();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("inspection.sqlite").to_str().unwrap().to_owned();
        let key = vec![42;32];
        let vault = NativeVault::open_existing_or_create(path.clone(),key.clone()).unwrap();
        {
            let db = vault.database.lock().unwrap();
            db.execute_batch("CREATE TABLE pq_messages (id INTEGER PRIMARY KEY, encrypted BLOB NOT NULL);
                CREATE TABLE pq_initialized (id INTEGER PRIMARY KEY); INSERT INTO pq_initialized VALUES(1);").unwrap();
            db.execute("INSERT INTO pq_messages VALUES(1,?1)",[seal(&key,DOMAIN.as_bytes(),b.as_bytes()).unwrap()]).unwrap();
        }
        let mut send = json!({"operation":"Send","id":id,"operation_id":"a".repeat(32),
            "text":"native secret","created_at":1,"reply_to":null,"one_time":once});
        if protected { send["password"] = json!("private words 123"); }
        let packet = run(&mut a,send)["packet"].clone();
        let receipt: Value = serde_json::from_str(&vault.pq_messaging(json!({"operation":"Import","packet":packet}).to_string()).unwrap()).unwrap();
        let inspect = json!({"operation":"Inspect","id":id,"receipt":receipt["receipt"]}).to_string();
        let checkpoint = vault.pq_checkpoint().unwrap();
        assert_eq!(serde_json::from_str::<Value>(&vault.pq_messaging(inspect.clone()).unwrap()).unwrap(),expected(once,protected));
        assert_eq!(vault.pq_checkpoint().unwrap(),checkpoint);
        drop(vault);
        let vault = NativeVault::open_existing_or_create(path,key).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&vault.pq_messaging(inspect).unwrap()).unwrap(),expected(once,protected));
        assert_eq!(vault.pq_checkpoint().unwrap(),checkpoint);
        let mut read = json!({"operation":"Read","id":id,"receipt":receipt["receipt"]});
        if protected {
            read["password"] = json!("incorrect password");
            assert!(vault.pq_messaging(read.to_string()).is_err());
            assert_eq!(vault.pq_checkpoint().unwrap(),checkpoint);
            read["password"] = json!("private words 123");
        }
        assert_eq!(serde_json::from_str::<Value>(&vault.pq_messaging(read.to_string()).unwrap()).unwrap()["text"],"native secret");
    }}
}
