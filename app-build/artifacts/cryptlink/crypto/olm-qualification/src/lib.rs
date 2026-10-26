//! Qualification only. This is not connected to the Qyveil application.
//! Never silently negotiate down to the truncated-MAC version.
use vodozemac::olm::{Account, Session, SessionConfig, OlmMessage, PreKeyMessage};
use vodozemac::Curve25519PublicKey;
mod bridge;
mod lab_schema;
#[cfg(all(feature = "web", not(feature = "native")))]
mod web_lab;
pub use bridge::process;
#[cfg(feature = "native")]
mod vault;
#[cfg(feature = "native")]
pub use vault::{NativeVault, VaultError};
#[cfg(feature = "native")]
mod pin_wrap;
#[cfg(feature = "native")]
mod transport_control;

#[cfg(feature = "native")]
uniffi::setup_scaffolding!();

#[cfg(feature = "web")]
#[wasm_bindgen::prelude::wasm_bindgen]
pub fn process_web(request: &str) -> Result<String, wasm_bindgen::JsValue> {
    process(request.to_owned()).map_err(|_| wasm_bindgen::JsValue::from_str("Olm operation rejected"))
}

pub fn outbound(
    account: &Account,
    verified_identity: Curve25519PublicKey,
    one_time_key: Curve25519PublicKey,
) -> Result<Session, String> {
    account.create_outbound_session(SessionConfig::version_2(), verified_identity, one_time_key)
        .map_err(|_| "Session setup failed".into())
}

pub fn inbound(
    account: &mut Account,
    verified_identity: Curve25519PublicKey,
    message: &PreKeyMessage,
) -> Result<(Session, Vec<u8>), String> {
    // The caller supplies an independently verified identity, never a value
    // trusted merely because it appeared in the incoming message.
    let result = account.create_inbound_session(SessionConfig::version_2(), verified_identity, message)
        .map_err(|_| "Session authentication failed".to_string())?;
    Ok((result.session, result.plaintext))
}

pub fn decrypt(session: &mut Session, message: &OlmMessage) -> Result<Vec<u8>, String> {
    session.decrypt(message).map_err(|_| "Message authentication failed".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (Account, Account, Session) {
        let alice = Account::new();
        let mut bob = Account::new();
        bob.generate_one_time_keys(1);
        let key = *bob.one_time_keys().values().next().unwrap();
        let session = outbound(&alice, bob.curve25519_key(), key).unwrap();
        (alice, bob, session)
    }

    #[test]
    fn full_mac_json_roundtrip_reordering_and_reload() {
        let (alice, mut bob, mut send) = setup();
        let json = br#"{"v":2,"type":"text","id":"test","text":"offline","metadata":{"createdAt":1700000000000}}"#;
        let first = send.encrypt(json).unwrap();
        let OlmMessage::PreKey(first) = first else { panic!("Expected prekey"); };
        let (mut receive, clear) = inbound(&mut bob, alice.curve25519_key(), &first).unwrap();
        assert_eq!(clear, json);
        let reply = receive.encrypt(b"ack").unwrap();
        assert_eq!(decrypt(&mut send, &reply).unwrap(), b"ack");
        let a = send.encrypt(b"first").unwrap();
        let b = send.encrypt(b"second").unwrap();
        assert_eq!(decrypt(&mut receive, &b).unwrap(), b"second");
        let serialized = serde_json::to_string(&receive.pickle()).unwrap();
        let mut restored = Session::from_pickle(serde_json::from_str(&serialized).unwrap());
        assert_eq!(decrypt(&mut restored, &a).unwrap(), b"first");
        assert!(decrypt(&mut restored, &a).is_err());
        assert!(decrypt(&mut restored, &b).is_err());
    }

    #[test]
    fn rejects_wrong_identity_without_consuming_prekey() {
        let (alice, mut bob, mut send) = setup();
        let wrong = Account::new();
        let OlmMessage::PreKey(first) = send.encrypt(b"test").unwrap() else { panic!() };
        let before = serde_json::to_string(&bob.pickle()).unwrap();
        assert!(inbound(&mut bob, wrong.curve25519_key(), &first).is_err());
        assert_eq!(before, serde_json::to_string(&bob.pickle()).unwrap());
        assert!(inbound(&mut bob, alice.curve25519_key(), &first).is_ok());
    }

    #[test]
    fn rejects_truncated_mac_setup_without_mutation() {
        let alice = Account::new();
        let mut bob = Account::new();
        bob.generate_one_time_keys(1);
        let key = *bob.one_time_keys().values().next().unwrap();
        let mut weak = alice.create_outbound_session(SessionConfig::version_1(), bob.curve25519_key(), key).unwrap();
        let OlmMessage::PreKey(first) = weak.encrypt(b"must not downgrade").unwrap() else { panic!() };
        let before = serde_json::to_string(&bob.pickle()).unwrap();
        assert!(inbound(&mut bob, alice.curve25519_key(), &first).is_err());
        assert_eq!(before, serde_json::to_string(&bob.pickle()).unwrap());
    }

    #[test]
    fn rejects_tampering_and_consumed_messages_after_reload() {
        let (alice, mut bob, mut sender) = setup();
        let OlmMessage::PreKey(first) = sender.encrypt(b"setup").unwrap() else { panic!() };
        let (mut receiver, _) = inbound(&mut bob, alice.curve25519_key(), &first).unwrap();
        let reply = receiver.encrypt(b"ack").unwrap();
        decrypt(&mut sender, &reply).unwrap();
        let original = sender.encrypt(b"protected").unwrap();
        let OlmMessage::Normal(ref packet) = original else { panic!() };
        let mut damaged = packet.to_base64().into_bytes();
        let index = damaged.len() - 4;
        damaged[index] = if damaged[index] == b'A' { b'B' } else { b'A' };
        let damaged = vodozemac::olm::Message::from_base64(
            &String::from_utf8(damaged).unwrap()).unwrap();
        let before = serde_json::to_string(&receiver.pickle()).unwrap();
        assert!(decrypt(&mut receiver, &OlmMessage::Normal(damaged)).is_err());
        assert_eq!(before, serde_json::to_string(&receiver.pickle()).unwrap());
        assert_eq!(decrypt(&mut receiver, &original).unwrap(), b"protected");
        let mut restored = Session::from_pickle(serde_json::from_str(
            &serde_json::to_string(&receiver.pickle()).unwrap()).unwrap());
        assert!(decrypt(&mut restored, &original).is_err());
    }
}