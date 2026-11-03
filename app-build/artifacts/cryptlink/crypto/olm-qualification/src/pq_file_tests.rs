use super::*;

fn manifest() -> String {
    // The MLS core transports authenticated manifests; sidecar authentication is
    // tested at the attachment boundary, not replaced by a fake file reader here.
    format!("QYVEIL_IMAGE_V1\n{}", json!({"version":2,"type":"application/octet-stream",
        "name":"fixture.bin","size":4,"key":"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8",
        "nonce":"AAECAwQFBgcICQoL","digest":"a".repeat(96)}))
}

#[test]
fn one_time_files_wait_for_explicit_ack_across_retry_and_restart() {
    for protected in [false, true] {
        let (mut a, mut b, id) = pair();
        let message = "a".repeat(32);
        let text = manifest();
        let mut send = json!({"operation":"Send","id":id,"operation_id":message,
            "text":text,"created_at":1,"reply_to":null,"one_time":true});
        if protected { send["password"] = json!("private words 123"); }
        let packet = run(&mut a, send)["packet"].clone();
        let receipt = run(&mut b, json!({"operation":"Import","packet":packet}))["receipt"].clone();
        let complete = json!({"operation":"CompleteMedia","id":id,"receipt":receipt});
        assert!(request(&b, &complete.to_string()).is_err(), "unread files cannot be consumed");
        let mut read = json!({"operation":"Read","id":id,"receipt":receipt});
        if protected { read["password"] = json!("private words 123"); }
        for _ in 0..3 {
            // No sidecar/reader availability is needed to keep the encrypted
            // archive retryable. Drop all process-local state between attempts.
            let opened = run(&mut b, read.clone());
            assert_eq!(opened["media_pending"], true);
            assert_eq!(opened["text"], text);
            let state: State = serde_json::from_str(&b).unwrap();
            let peer = &state.connections[&id];
            assert!(peer.media_waiting.contains(&message));
            assert!(peer.archives.contains_key(&message));
            assert!(!b.contains("fixture.bin"), "archive must not persist a plaintext manifest");
            b = enc(&state).unwrap();
            if protected {
                let before = b.clone();
                assert_eq!(run(&mut b, json!({"operation":"Read","id":id,"receipt":receipt}))["password_required"], true);
                assert_eq!(b, before);
                assert!(request(&b, &json!({"operation":"Read","id":id,"receipt":receipt,"password":"incorrect password"}).to_string()).is_err());
            }
        }
        assert_eq!(run(&mut b, complete.clone())["consumed"], true);
        // Completion is durable and idempotent, including after restore.
        let state: State = serde_json::from_str(&b).unwrap();
        assert!(!state.connections[&id].archives.contains_key(&message));
        assert!(!state.connections[&id].media_waiting.contains(&message));
        b = enc(&state).unwrap();
        assert_eq!(run(&mut b, complete)["consumed"], true);
        assert!(request(&b, &read.to_string()).is_err());
        assert!(request(&b, &json!({"operation":"Read","id":id,"receipt":message}).to_string()).is_err());
        assert!(request(&b, &json!({"operation":"Import","packet":packet}).to_string()).is_err());
        // Consumption must not break subsequent messages.
        let next = send_followup(&mut a, &id);
        let r = run(&mut b, json!({"operation":"Import","packet":next}))["receipt"].clone();
        assert_eq!(run(&mut b, json!({"operation":"Read","id":id,"receipt":r}))["text"], "next generation");
    }
}
fn send_followup(a: &mut String, id: &str) -> String { send(a, id, 'b', "next generation") }

#[cfg(feature = "native")]
#[test]
fn native_vault_file_pending_and_ack_survive_database_reopen() {
    use crate::vault::NativeVault;
    for protected in [false, true] {
        let (mut a, b, id) = pair();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("files.sqlite").to_str().unwrap().to_owned();
        let key = vec![42; 32];
        let vault = NativeVault::open_existing_or_create(path.clone(), key.clone()).unwrap();
        {
            let db = vault.database.lock().unwrap();
            db.execute_batch("CREATE TABLE pq_messages (id INTEGER PRIMARY KEY, encrypted BLOB NOT NULL);
                CREATE TABLE pq_initialized (id INTEGER PRIMARY KEY); INSERT INTO pq_initialized VALUES(1);").unwrap();
            db.execute("INSERT INTO pq_messages VALUES(1,?1)", [seal(&key, DOMAIN.as_bytes(), b.as_bytes()).unwrap()]).unwrap();
        }
        let mut send = json!({"operation":"Send","id":id,"operation_id":"a".repeat(32),
            "text":manifest(),"created_at":1,"reply_to":null,"one_time":true});
        if protected { send["password"] = json!("private words 123"); }
        let packet = run(&mut a, send)["packet"].clone();
        let call = |v: &NativeVault, r: Value| -> Value {
            serde_json::from_str(&v.pq_messaging(r.to_string()).unwrap()).unwrap()
        };
        let receipt = call(&vault, json!({"operation":"Import","packet":packet}))["receipt"].clone();
        let mut read = json!({"operation":"Read","id":id,"receipt":receipt});
        if protected { read["password"] = json!("private words 123"); }
        assert_eq!(call(&vault, read.clone())["media_pending"], true);
        drop(vault);
        let vault = NativeVault::open_existing_or_create(path.clone(), key.clone()).unwrap();
        if protected {
            assert_eq!(call(&vault, json!({"operation":"Read","id":id,"receipt":receipt}))["password_required"], true);
        }
        assert_eq!(call(&vault, read.clone())["text"], manifest());
        // A storage error must not report acknowledgement or erase the archive.
        let checkpoint = vault.pq_checkpoint().unwrap();
        vault.database.lock().unwrap().execute_batch(
            "CREATE TRIGGER reject_file_ack BEFORE UPDATE ON pq_messages BEGIN SELECT RAISE(ABORT,'test disk failure'); END;"
        ).unwrap();
        assert!(vault.pq_messaging(json!({"operation":"CompleteMedia","id":id,"receipt":receipt}).to_string()).is_err());
        assert_eq!(vault.pq_checkpoint().unwrap(), checkpoint);
        vault.database.lock().unwrap().execute_batch("DROP TRIGGER reject_file_ack;").unwrap();
        assert_eq!(call(&vault, read.clone())["media_pending"], true);
        assert_eq!(call(&vault, json!({"operation":"CompleteMedia","id":id,"receipt":receipt}))["consumed"], true);
        drop(vault);
        let vault = NativeVault::open_existing_or_create(path, key).unwrap();
        assert!(vault.pq_messaging(read.to_string()).is_err());
        assert!(vault.pq_messaging(json!({"operation":"Import","packet":packet}).to_string()).is_err());
        let db = vault.database.lock().unwrap();
        let encrypted: Vec<u8> = db.query_row("SELECT encrypted FROM pq_messages WHERE id=1", [], |r| r.get(0)).unwrap();
        assert!(!encrypted.windows(b"fixture.bin".len()).any(|w| w == b"fixture.bin"));
    }
}
