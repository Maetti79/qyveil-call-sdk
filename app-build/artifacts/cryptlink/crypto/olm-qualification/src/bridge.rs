//! Identical full-MAC operations for UniFFI and WASM qualification.
//! Pickles returned here contain secrets: not a production storage boundary.
use serde::Deserialize;
use serde_json::{json, Value};
use vodozemac::olm::{Account, OlmMessage, PreKeyMessage, Session};
use vodozemac::Curve25519PublicKey;

#[derive(Debug, thiserror::Error)]
#[cfg_attr(feature = "native", derive(uniffi::Error))]
pub enum BridgeError {
    #[error("Olm operation rejected")]
    Rejected,
}

#[derive(Deserialize)]
#[serde(tag = "operation", deny_unknown_fields)]
enum Request {
    NewAccount {},
    Outbound { account: String, verified_identity: String, one_time_key: String },
    Inbound { account: String, verified_identity: String, body: String },
    Encrypt { session: String, plaintext: String },
    Decrypt { session: String, message_type: u8, body: String },
}

fn rejected<T, E>(result: Result<T, E>) -> Result<T, BridgeError> {
    result.map_err(|_| BridgeError::Rejected)
}
fn key(value: &str) -> Result<Curve25519PublicKey, BridgeError> {
    rejected(Curve25519PublicKey::from_base64(value))
}
fn account(value: &str) -> Result<Account, BridgeError> {
    Ok(Account::from_pickle(rejected(serde_json::from_str(value))?))
}
fn session(value: &str) -> Result<Session, BridgeError> {
    let session = Session::from_pickle(rejected(serde_json::from_str(value))?);
    if session.session_config().version() != 2 { return Err(BridgeError::Rejected); }
    Ok(session)
}
fn pickle<T: serde::Serialize>(value: &T) -> Result<String, BridgeError> {
    rejected(serde_json::to_string(value))
}
fn session_result(session: &Session) -> Result<Value, BridgeError> {
    Ok(json!({"session":pickle(&session.pickle())?, "session_id":session.session_id()}))
}

// Deliberately not exported via UniFFI: production native callers must use
// NativeVault, not move plaintext key pickles through the language boundary.
pub fn process(request: String) -> Result<String, BridgeError> {
    // Bound input before parsing even for this isolated qualification adapter.
    if request.len() > 1024 * 1024 { return Err(BridgeError::Rejected); }
    let parsed: Request = rejected(serde_json::from_str(&request))?;
    let result = match parsed {
        Request::NewAccount {} => {
            let mut account = Account::new();
            account.generate_one_time_keys(1);
            let otk = *account.one_time_keys().values().next().ok_or(BridgeError::Rejected)?;
            account.mark_keys_as_published();
            json!({"account":pickle(&account.pickle())?, "identity":account.curve25519_key().to_base64(),
                "one_time_key":otk.to_base64()})
        }
        Request::Outbound { account: stored, verified_identity, one_time_key } => {
            let account = account(&stored)?;
            let session = rejected(super::outbound(&account, key(&verified_identity)?, key(&one_time_key)?))?;
            session_result(&session)?
        }
        Request::Inbound { account: stored, verified_identity, body } => {
            let mut account = account(&stored)?;
            let message = rejected(PreKeyMessage::from_base64(&body))?;
            let (session, plaintext) = rejected(super::inbound(&mut account, key(&verified_identity)?, &message))?;
            let mut result = session_result(&session)?;
            result["account"] = json!(pickle(&account.pickle())?);
            result["plaintext"] = json!(rejected(String::from_utf8(plaintext))?);
            result
        }
        Request::Encrypt { session: stored, plaintext } => {
            if plaintext.len() > 16384 { return Err(BridgeError::Rejected); }
            let mut session = session(&stored)?;
            let message = rejected(session.encrypt(plaintext.as_bytes()))?;
            let (kind, body) = match message {
                OlmMessage::PreKey(p) => (0, p.to_base64()),
                OlmMessage::Normal(p) => (1, p.to_base64()),
            };
            let mut result = session_result(&session)?;
            result["message_type"] = json!(kind);
            result["body"] = json!(body);
            result
        }
        Request::Decrypt { session: stored, message_type, body } => {
            let mut session = session(&stored)?;
            let message = match message_type {
                0 => OlmMessage::PreKey(rejected(PreKeyMessage::from_base64(&body))?),
                1 => OlmMessage::Normal(rejected(vodozemac::olm::Message::from_base64(&body))?),
                _ => return Err(BridgeError::Rejected),
            };
            let plaintext = rejected(super::decrypt(&mut session, &message))?;
            let mut result = session_result(&session)?;
            result["plaintext"] = json!(rejected(String::from_utf8(plaintext))?);
            result
        }
    };
    pickle(&result)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn invoke(v: Value) -> Value { serde_json::from_str(&process(v.to_string()).unwrap()).unwrap() }
    #[test]
    fn boundary_roundtrip_and_reject_unknown_fields() {
        let a = invoke(json!({"operation":"NewAccount"}));
        let b = invoke(json!({"operation":"NewAccount"}));
        let s = invoke(json!({"operation":"Outbound","account":a["account"],"verified_identity":b["identity"],"one_time_key":b["one_time_key"]}));
        let packet = invoke(json!({"operation":"Encrypt","session":s["session"],"plaintext":"synthetic JSON"}));
        let received = invoke(json!({"operation":"Inbound","account":b["account"],"verified_identity":a["identity"],"body":packet["body"]}));
        assert_eq!(received["plaintext"],"synthetic JSON");
        assert!(process(r#"{"operation":"NewAccount","extra":1}"#.into()).is_err());
        assert!(process(r#"{"operation":"NewAccount","operation":"NewAccount"}"#.into()).is_err());
    }
}