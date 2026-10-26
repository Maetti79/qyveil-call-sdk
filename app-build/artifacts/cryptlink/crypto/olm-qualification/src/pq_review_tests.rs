//! Synthetic release-review probes. Passing a limitation probe reproduces a
//! release blocker; it does NOT certify that behavior as safe.
use super::*;

#[test]
fn review_identity_substitution_and_cross_connection_fail_without_consuming_state() {
    let (a, _, id) = pair();
    let mut offered = empty_state().to_string();
    let offer = run(&mut offered, json!({"operation":"Offer"}));
    let mut forged: Bundle = parse(offer["bundle"].as_str().unwrap()).unwrap();
    forged.identity = "0".repeat(96);
    assert!(request(empty_state(), &json!({"operation":"Join","bundle":enc(&forged).unwrap()}).to_string()).is_err());
    let mut responder = empty_state().to_string();
    let answer = run(&mut responder, json!({"operation":"Join","bundle":offer["bundle"]}));
    let mut wrong: Bundle = parse(answer["bundle"].as_str().unwrap()).unwrap();
    wrong.identity = "0".repeat(96);
    assert!(request(&offered, &json!({"operation":"Answer","id":offer["id"],"bundle":enc(&wrong).unwrap()}).to_string()).is_err());
    wrong = parse(answer["bundle"].as_str().unwrap()).unwrap();
    wrong.parent = "0".repeat(96);
    assert!(request(&offered, &json!({"operation":"Answer","id":offer["id"],"bundle":enc(&wrong).unwrap()}).to_string()).is_err());
    assert!(request(&a, &json!({"operation":"Answer","id":id,"bundle":answer["bundle"]}).to_string()).is_err());
    // A rejected answer must leave the original KeyPackage usable.
    run(&mut offered, json!({"operation":"Answer","id":offer["id"],"bundle":answer["bundle"]}));
}

#[test]
fn review_confirm_accepts_local_fingerprint_without_remote_proof() {
    let mut initiator = empty_state().to_string();
    let mut responder = empty_state().to_string();
    let offer = run(&mut initiator, json!({"operation":"Offer"}));
    let answer = run(&mut responder, json!({"operation":"Join","bundle":offer["bundle"]}));
    // Deliberately never deliver the answer to the initiator.
    let local = run(&mut responder, json!({"operation":"Confirm","id":offer["id"],"code":answer["code"]}));
    assert_eq!(local["can_send"], true);
    let a = run(&mut initiator, json!({"operation":"List"}));
    assert_eq!(a["connections"][0]["confirmed"], false);
    // This is the camera-provenance trust model, NOT mutual proof of identity.
}

#[test]
fn review_native_authenticated_snapshot_rollback_reaccepts_deleted_message() {
    let (mut sender, receiver, id) = pair();
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("review.sqlite");
    let key = vec![71; 32]; // synthetic only
    let vault = NativeVault::open_existing_or_create(path.to_str().unwrap().into(), key.clone()).unwrap();
    let old = seal(&key, DOMAIN.as_bytes(), receiver.as_bytes()).unwrap();
    vault.database.lock().unwrap().execute_batch(
        "CREATE TABLE pq_messages (id INTEGER PRIMARY KEY CHECK(id=1), encrypted BLOB NOT NULL)"
    ).unwrap();
    vault.database.lock().unwrap().execute("INSERT INTO pq_messages VALUES (1,?1)", [&old]).unwrap();
    let packet = send(&mut sender, &id, 'a', "rollback probe");
    let import = json!({"operation":"Import","packet":packet}).to_string();
    let r: Value = serde_json::from_str(&vault.pq_messaging(import.clone()).unwrap()).unwrap();
    let read = json!({"operation":"Read","id":id,"receipt":r["receipt"]}).to_string();
    assert_eq!(serde_json::from_str::<Value>(&vault.pq_messaging(read.clone()).unwrap()).unwrap()["text"], "rollback probe");
    vault.pq_messaging(json!({"operation":"DeleteMessage","id":id,"message":r["receipt"]}).to_string()).unwrap();
    drop(vault);
    // Model restoration of an OLD AUTHENTICATED row, without learning the key
    // or forging ciphertext. The meta/key-check row remains unchanged.
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute("UPDATE pq_messages SET encrypted=?1 WHERE id=1", [&old]).unwrap();
    drop(db);
    let vault = NativeVault::open_existing_or_create(path.to_str().unwrap().into(), key).unwrap();
    let r: Value = serde_json::from_str(&vault.pq_messaging(import).unwrap()).unwrap();
    assert_eq!(r["duplicate"], false);
    assert_eq!(serde_json::from_str::<Value>(&vault.pq_messaging(read).unwrap()).unwrap()["text"], "rollback probe");
}

#[test]
fn review_missing_native_pq_row_fails_closed() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("review.sqlite");
    let vault = NativeVault::open_existing_or_create(path.to_str().unwrap().into(), vec![72;32]).unwrap();
    vault.pq_messaging(r#"{"operation":"Offer"}"#.into()).unwrap();
    vault.database.lock().unwrap().execute("DELETE FROM pq_messages", []).unwrap();
    assert!(vault.pq_messaging(r#"{"operation":"List"}"#.into()).is_err());
    assert!(vault.pq_checkpoint().is_err());
    vault.database.lock().unwrap().execute_batch("DROP TABLE pq_messages").unwrap();
    assert!(vault.pq_messaging(r#"{"operation":"List"}"#.into()).is_err());
}

#[test]
fn native_external_witness_rejects_restores_and_recovers_commit_boundaries() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("freshness.sqlite");
    let vault = NativeVault::open_existing_or_create(path.to_str().unwrap().into(), vec![74;32]).unwrap();
    assert_eq!(vault.pq_verify_freshness("empty".into(), false).unwrap(), "empty");
    vault.pq_messaging(r#"{"operation":"Offer"}"#.into()).unwrap();
    let first: Value = serde_json::from_str(&vault.pq_checkpoint().unwrap()).unwrap();
    let first = first["current"].as_str().unwrap().to_owned();
    let old: Vec<u8> = vault.database.lock().unwrap().query_row("SELECT encrypted FROM pq_messages",[],|r|r.get(0)).unwrap();
    // Crash before SQL commit: pending witness still matches the current row.
    assert_eq!(vault.pq_verify_freshness(first.clone(), true).unwrap(), first);
    let attested: Value = serde_json::from_str(&vault.pq_messaging_attested(r#"{"operation":"List"}"#.into()).unwrap()).unwrap();
    assert_eq!(attested["previous"], first);
    // Crash after SQL commit, before Keychain finalization: authenticated parent.
    let second = vault.pq_verify_freshness(first.clone(), true).unwrap();
    assert_eq!(attested["checkpoint"], second);
    assert_ne!(second, first);
    assert!(vault.pq_verify_freshness(first, false).is_err());
    assert_eq!(vault.pq_verify_freshness(second.clone(), false).unwrap(), second);
    vault.database.lock().unwrap().execute("UPDATE pq_messages SET encrypted=?1",[old]).unwrap();
    assert!(vault.pq_verify_freshness(second.clone(), false).is_err());
    assert!(vault.pq_verify_freshness(second.clone(), true).is_err());
    vault.database.lock().unwrap().execute_batch("DROP TABLE pq_messages; DROP TABLE pq_initialized;").unwrap();
    assert!(vault.pq_verify_freshness(second, false).is_err());
}

#[test]
fn review_compromised_snapshot_keeps_decrypting_later_application_messages() {
    let (mut a, mut b, id) = pair();
    let mut stolen = b.clone();
    for (n, text) in [('a', "first future message"), ('b', "second future message")] {
        let packet = send(&mut a, &id, n, text);
        for receiver in [&mut b, &mut stolen] {
            let r = run(receiver, json!({"operation":"Import","packet":packet}));
            assert_eq!(run(receiver, json!({"operation":"Read","id":id,"receipt":r["receipt"]}))["text"], text);
        }
    }
}

#[test]
fn review_valid_upstream_epoch_update_is_authenticated_and_accepted() {
    let (mut a, mut b, id) = pair();
    let mut state: State = serde_json::from_str(&a).unwrap();
    let peer = state.connections.get_mut(&id).unwrap();
    let provider = Provider::load(&peer.storage).unwrap();
    let signer: SignatureKeyPair = serde_json::from_str(&peer.signer).unwrap();
    let mut g = group(peer, &provider).unwrap();
    let update = g.self_update(&provider, &signer, LeafNodeParameters::default()).unwrap();
    let commit = update.into_commit().tls_serialize_detached().unwrap();
    let envelope = Envelope { domain: DOMAIN.into(), version: 3, suite: CS as u16,
        connection: id.clone(), body: B64.encode(commit) };
    // Prove this is a valid remote epoch commit, not merely well-framed bytes:
    // the upstream engine accepts it independently of the app's Read filter.
    let receiver: State = serde_json::from_str(&b).unwrap();
    let receiver = receiver.connections.get(&id).unwrap();
    let receiver_provider = Provider::load(&receiver.storage).unwrap();
    let mut receiver_group = group(receiver, &receiver_provider).unwrap();
    let wire = MlsMessageIn::tls_deserialize_exact(decode(&envelope.body).unwrap().as_slice()).unwrap();
    let processed = receiver_group.process_message(&receiver_provider, wire.try_into_protocol_message().unwrap()).unwrap();
    assert!(matches!(processed.into_content(), ProcessedMessageContent::StagedCommitMessage(_)));
    let r = run(&mut b, json!({"operation":"Import","packet":enc(&envelope).unwrap()}));
    let read = json!({"operation":"Read","id":id,"receipt":r["receipt"]}).to_string();
    let (next, result) = request(&b, &read).unwrap();
    b = next;
    assert_eq!(serde_json::from_str::<Value>(&result).unwrap()["kind"],"key-update");
    assert!(run(&mut b,json!({"operation":"List"}))["connections"][0]["recovery_ack"].is_string());
}

#[test]
fn manual_epoch_recovery_both_roles_blocks_stolen_snapshots_and_retries() {
    for updater_is_a in [true,false] {
        let (mut a,mut b,id)=pair();
        let (updater,other)=if updater_is_a {(&mut a,&mut b)} else {(&mut b,&mut a)};
        let mut stolen=updater.clone();
        let update=json!({"operation":"UpdateKeys","id":id,"operation_id":"e".repeat(32)});
        let first=run(updater,update.clone());
        assert_eq!(first,run(updater,update));
        assert_eq!(run(updater,json!({"operation":"List"}))["connections"][0]["can_send"],false);
        assert!(request(updater,&json!({"operation":"Send","id":id,"operation_id":"f".repeat(32),"text":"blocked","created_at":1,"reply_to":null}).to_string()).is_err());
        let received=run(other,json!({"operation":"Import","packet":first["packet"]}));
        let notice=run(other,json!({"operation":"Read","id":id,"receipt":received["receipt"]}));
        assert_eq!(notice["kind"],"key-update");
        assert_eq!(run(other,json!({"operation":"Import","packet":first["packet"]}))["duplicate"],true);
        let list=run(other,json!({"operation":"List"}));
        let ack_id=&list["connections"][0]["recovery_ack"];
        let ack=run(other,json!({"operation":"Resend","id":id,"message":ack_id}));
        let ack_import=run(updater,json!({"operation":"Import","packet":ack["packet"]}));
        assert_eq!(run(updater,json!({"operation":"Read","id":id,"receipt":ack_import["receipt"]}))["kind"],"key-update-ack");
        assert_eq!(run(updater,json!({"operation":"List"}))["connections"][0]["can_send"],true);
        // A sequential renewal is not a conflicting local fork: the peer may
        // still retain the previous acknowledgement until ordinary traffic.
        let again=run(updater,json!({"operation":"UpdateKeys","id":id,"operation_id":"d".repeat(32)}));
        let r=run(other,json!({"operation":"Import","packet":again["packet"]}));
        assert_eq!(run(other,json!({"operation":"Read","id":id,"receipt":r["receipt"]}))["kind"],"key-update");
        let list=run(other,json!({"operation":"List"}));
        let ack=run(other,json!({"operation":"Resend","id":id,"message":list["connections"][0]["recovery_ack"]}));
        let r=run(updater,json!({"operation":"Import","packet":ack["packet"]}));
        run(updater,json!({"operation":"Read","id":id,"receipt":r["receipt"]}));
        // The recovered participant's old leaf/path secrets cannot open new traffic.
        let packet=send(other,&id,'a',"after recovery");
        let real=run(updater,json!({"operation":"Import","packet":packet}));
        assert_eq!(run(updater,json!({"operation":"Read","id":id,"receipt":real["receipt"]}))["text"],"after recovery");
        let r=run(&mut stolen,json!({"operation":"Import","packet":packet}));
        assert!(request(&stolen,&json!({"operation":"Read","id":id,"receipt":r["receipt"]}).to_string()).is_err());
        // Reciprocal traffic finishes the responder's acknowledgement phase.
        let packet=send(updater,&id,'b',"new epoch reply");
        let r=run(other,json!({"operation":"Import","packet":packet}));
        run(other,json!({"operation":"Read","id":id,"receipt":r["receipt"]}));
        assert!(run(other,json!({"operation":"List"}))["connections"][0]["recovery_ack"].is_null());
    }
}

#[test]
fn concurrent_recovery_is_rejected_without_consuming_receiver_state() {
    let(mut a,mut b,id)=pair();
    let packet=run(&mut a,json!({"operation":"UpdateKeys","id":id,"operation_id":"e".repeat(32)}));
    run(&mut b,json!({"operation":"UpdateKeys","id":id,"operation_id":"f".repeat(32)}));
    let r=run(&mut b,json!({"operation":"Import","packet":packet["packet"]}));
    let before=b.clone();
    assert!(request(&b,&json!({"operation":"Read","id":id,"receipt":r["receipt"]}).to_string()).is_err());
    assert_eq!(b,before);
}

#[test]
fn damaged_recovery_commit_does_not_prevent_intact_retry() {
    let(mut a,mut b,id)=pair();
    let packet=run(&mut a,json!({"operation":"UpdateKeys","id":id,"operation_id":"d".repeat(32)}))["packet"].as_str().unwrap().to_owned();
    let mut damaged: Envelope=parse(&packet).unwrap();
    let mut body=decode(&damaged.body).unwrap(); let last=body.len()-1; body[last]^=1;
    damaged.body=B64.encode(body);
    let r=run(&mut b,json!({"operation":"Import","packet":enc(&damaged).unwrap()}));
    assert!(request(&b,&json!({"operation":"Read","id":id,"receipt":r["receipt"]}).to_string()).is_err());
    let r=run(&mut b,json!({"operation":"Import","packet":packet}));
    assert_eq!(run(&mut b,json!({"operation":"Read","id":id,"receipt":r["receipt"]}))["kind"],"key-update");
}

#[test]
fn delayed_pre_update_application_is_bounded_but_readable() {
    let(mut a,mut b,id)=pair();
    let delayed=send(&mut b,&id,'9',"delayed before update");
    let packet=run(&mut a,json!({"operation":"UpdateKeys","id":id,"operation_id":"d".repeat(32)}));
    let r=run(&mut b,json!({"operation":"Import","packet":packet["packet"]}));
    run(&mut b,json!({"operation":"Read","id":id,"receipt":r["receipt"]}));
    let r=run(&mut a,json!({"operation":"Import","packet":delayed}));
    assert_eq!(run(&mut a,json!({"operation":"Read","id":id,"receipt":r["receipt"]}))["text"],"delayed before update");
    // An old-epoch ordinary message is not the new-epoch confirmation.
    assert_eq!(run(&mut a,json!({"operation":"List"}))["connections"][0]["recovery_pending"],true);
}

#[test]
fn failed_native_update_commit_releases_no_packet_and_retry_is_durable() {
    let(a,_b,id)=pair();
    let dir=tempfile::tempdir().unwrap(); let path=dir.path().join("update.sqlite");
    let key=vec![76;32];
    let vault=NativeVault::open_existing_or_create(path.to_str().unwrap().into(),key.clone()).unwrap();
    let row=seal(&key,DOMAIN.as_bytes(),a.as_bytes()).unwrap();
    vault.database.lock().unwrap().execute_batch("CREATE TABLE pq_messages(id INTEGER PRIMARY KEY CHECK(id=1),encrypted BLOB NOT NULL)").unwrap();
    vault.database.lock().unwrap().execute("INSERT INTO pq_messages VALUES(1,?1)",[row]).unwrap();
    let before=vault.pq_checkpoint().unwrap();
    vault.database.lock().unwrap().execute_batch("CREATE TRIGGER fail_recovery BEFORE UPDATE ON pq_messages BEGIN SELECT RAISE(ABORT,'test write failure'); END").unwrap();
    let request=json!({"operation":"UpdateKeys","id":id,"operation_id":"c".repeat(32)}).to_string();
    assert!(vault.pq_messaging(request.clone()).is_err());
    assert_eq!(vault.pq_checkpoint().unwrap(),before);
    vault.database.lock().unwrap().execute_batch("DROP TRIGGER fail_recovery").unwrap();
    let committed=vault.pq_messaging(request.clone()).unwrap();
    drop(vault);
    let reopened=NativeVault::open_existing_or_create(path.to_str().unwrap().into(),key).unwrap();
    assert_eq!(reopened.pq_messaging(request).unwrap(),committed);
}

#[test]
fn review_provider_snapshot_rejects_truncation_duplicates_trailing_and_limits() {
    let provider = Provider::default();
    provider.storage().values.write().unwrap().insert(vec![1], vec![2, 3]);
    let saved = provider.save().unwrap();
    for n in 0..saved.len() { assert!(Provider::load(&saved[..n]).is_err()); }
    assert!(Provider::load(&saved).is_ok());
    let mut trailing = saved.to_vec(); trailing.push(0);
    assert!(Provider::load(&trailing).is_err());
    let mut duplicate = saved.to_vec(); duplicate[..4].copy_from_slice(&2u32.to_be_bytes());
    duplicate.extend_from_slice(&saved[4..]);
    assert!(Provider::load(&duplicate).is_err());
    assert!(Provider::load(&513u32.to_be_bytes()).is_err());
    assert!(Provider::load(&vec![0; 1024*1024+1]).is_err());
}
