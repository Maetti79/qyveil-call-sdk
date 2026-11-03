//! Device-local notes reuse authenticated archive encryption and protected reads.
//! No MLS session, exported transport key, packet or remote participant exists.
use super::*;

pub(super) const ID: &str = "00000000000000000000000000000000";

pub(super) fn count(s: &State) -> usize {
    s.connections.values().filter(|p| !p.personal_notes).count()
}

pub(super) fn validate(s: &State) -> Result<(), VaultError> {
    if s.connections.len() > 9 || count(s) > 8
        || s.connections.iter().any(|(id, p)| p.personal_notes != (id == ID)) {
        return Err(VaultError::Rejected);
    }
    Ok(())
}

pub(super) fn ensure(s: &mut State) -> Result<(), VaultError> {
    if !s.connections.contains_key(ID) {
        let (mut p, _, _) = new_peer(ID.into(), "offer")?;
        p.personal_notes = true;
        p.confirmed = true;
        // These identities bind local attachment/archive metadata only.
        p.other = Some(p.own.clone());
        s.connections.insert(ID.into(), p);
    }
    Ok(())
}

pub(super) fn guard(r: &Request) -> Result<(), VaultError> {
    let prohibited = match r {
        Request::Answer { id, .. } | Request::Confirm { id, .. }
        | Request::UpdateKeys { id, .. } | Request::ProcessControl { id, .. }
        | Request::RenewalStatus { id } | Request::ReserveRenewal { id, .. }
        | Request::CancelRenewal { id, .. } | Request::CompleteRenewal { id, .. }
        | Request::Resend { id, .. } | Request::Retire { id } | Request::Rename { id, .. }
        | Request::TransportExport { id } | Request::CallExport { id, .. }
        | Request::TransportDeliveries { id } | Request::TransportDelivery { id, .. } => id == ID,
        Request::Import { packet, .. } => parse::<Envelope>(packet)?.connection == ID,
        Request::Join { bundle } => parse::<Bundle>(bundle)?.connection == ID,
        _ => false,
    };
    if prohibited { Err(VaultError::Rejected) } else { Ok(()) }
}

pub(super) fn store(p: &mut Peer, message: &Message, input: String, plain: &[u8]) -> Result<Value, VaultError> {
    if p.archives.len() >= HISTORY_LIMIT { return Err(VaultError::Capacity); }
    p.archives.insert(message.id.clone(), seal(&p.archive_key, &archive_aad(ID, &message.id), plain)?);
    p.outbox.insert(message.id.clone(), Outbox { input, packet: String::new() });
    if message.metadata.created_at > 0 {
        p.message_times.insert(message.id.clone(), message.metadata.created_at);
    }
    Ok(json!({"packet":"","personal_notes":true}))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn call(state: &mut String, value: Value) -> Value {
        let (next, result) = request(state, &value.to_string()).unwrap();
        *state = next;
        serde_json::from_str(&result).unwrap()
    }
    fn send(n: usize, extra: Value) -> Value {
        let mut value = json!({"operation":"Send","id":ID,"operation_id":format!("{n:032x}"),
            "text":"Private local note","created_at":1700000000000u64+n as u64,"reply_to":null});
        for (key, value_extra) in extra.as_object().unwrap() { value[key] = value_extra.clone(); }
        value
    }
    #[test]
    fn notes_capacity_persistence_and_isolation() {
        let mut state = empty_state().to_owned();
        let list = call(&mut state, json!({"operation":"List"}));
        assert_eq!(list["connections"].as_array().unwrap().len(), 1);
        assert_eq!(list["connections"][0]["personal_notes"], true);
        let binding = call(&mut state, json!({"operation":"NotesBinding","id":ID}));
        assert_eq!(binding["own"], binding["peer"]);
        for n in 1..=100 {
            assert_eq!(call(&mut state, send(n,json!({})))["packet"], "");
        }
        let before = state.clone();
        assert!(request(&state, &send(101,json!({})).to_string()).is_err());
        assert_eq!(state, before);
        assert!(!state.contains("Private local note"));
        let list = call(&mut state, json!({"operation":"List"}));
        assert_eq!(list["connections"][0]["archives"].as_array().unwrap().len(),100);
        assert_eq!(list["connections"][0]["can_send"], false);
        let old = format!("{:032x}",1);
        assert_eq!(call(&mut state,json!({"operation":"Read","id":ID,"receipt":old}))["text"], "Private local note");
        call(&mut state,json!({"operation":"DeleteMessage","id":ID,"message":old}));
        call(&mut state,send(101,json!({})));
        for operation in ["Retire","Rename","Resend","TransportExport","CallExport","UpdateKeys","ReserveRenewal"] {
            assert!(request(&state,&json!({"operation":operation,"id":ID,"message":old,
                "name":"Rename","context":"a".repeat(64),"operation_id":format!("{:032x}",102)}).to_string()).is_err());
        }
        // The real operations, not just unknown-field rejection.
        for value in [json!({"operation":"Retire","id":ID}),json!({"operation":"Rename","id":ID,"name":"Other"}),
            json!({"operation":"Resend","id":ID,"message":old}),json!({"operation":"TransportExport","id":ID}),
            json!({"operation":"CallExport","id":ID,"context":"a".repeat(64)})] {
            assert!(request(&state,&value.to_string()).is_err());
        }
        for _ in 0..8 { call(&mut state,json!({"operation":"Offer"})); }
        assert_eq!(call(&mut state,json!({"operation":"List"}))["connections"].as_array().unwrap().len(),9);
        assert!(request(&state,r#"{"operation":"Offer"}"#).is_err());
        call(&mut state,json!({"operation":"PanicClear","name_prefix":"Contact"}));
        let list = call(&mut state,json!({"operation":"List"}));
        let notes = list["connections"].as_array().unwrap().iter().find(|p|p["personal_notes"]==true).unwrap();
        assert_eq!(notes["archives"],json!([]));
        assert_eq!(notes["can_send"],true);
    }
    #[test]
    fn notes_password_and_one_time_use_existing_reader() {
        let mut state = empty_state().to_owned();
        call(&mut state,json!({"operation":"List"}));
        let receipt = format!("{:032x}",1);
        call(&mut state,send(1,json!({"one_time":true,"password":"randompass123"})));
        assert_eq!(call(&mut state,json!({"operation":"Inspect","id":ID,"receipt":receipt}))["password_protected"],true);
        assert_eq!(call(&mut state,json!({"operation":"Read","id":ID,"receipt":receipt,"automatic":true}))["tap_required"],true);
        assert!(request(&state,&json!({"operation":"Read","id":ID,"receipt":receipt,"password":"wrongpass123"}).to_string()).is_err());
        assert_eq!(call(&mut state,json!({"operation":"Read","id":ID,"receipt":receipt,"password":"randompass123"}))["text"],"Private local note");
        assert!(request(&state,&json!({"operation":"Read","id":ID,"receipt":receipt,"password":"randompass123"}).to_string()).is_err());
        assert_eq!(call(&mut state,json!({"operation":"List"}))["connections"][0]["archives"],json!([]));
    }
}
