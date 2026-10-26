//! Test-only wire contract. Never accepted by the production message importer.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use vodozemac::{Curve25519PublicKey, Ed25519PublicKey, Ed25519Signature, olm::Account};

pub const DOMAIN: &str = "qyveil-isolated-test-olm2";
pub const MESSAGE_DOMAIN: &str = "qyveil-messages-olm2";
fn known_domain(domain: &str) -> bool { domain == DOMAIN || domain == MESSAGE_DOMAIN }
pub const MAX_WIRE: usize = 24576;
pub const MAX_TEXT: usize = 2048;

#[derive(Debug, thiserror::Error)]
#[error("Invalid isolated-test packet")]
pub struct Invalid;
pub type Result<T> = std::result::Result<T, Invalid>;
pub fn checked<T, E>(result: std::result::Result<T, E>) -> Result<T> {
    result.map_err(|_| Invalid)
}
pub fn encode<T: Serialize>(value: &T) -> Result<String> {
    checked(serde_json::to_string(value))
}
pub fn decode<T: serde::de::DeserializeOwned>(text: &str) -> Result<T> {
    if text.len() > MAX_WIRE { return Err(Invalid); }
    checked(serde_json::from_str(text))
}
pub fn hex(bytes: &[u8]) -> String { bytes.iter().map(|b| format!("{b:02x}")).collect() }
pub fn digest(bytes: &[u8]) -> String { hex(&Sha256::digest(bytes)) }
pub fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Bundle {
    pub domain: String,
    pub version: u8,
    pub connection: String,
    pub role: String,
    pub parent: String,
    pub identity: String,
    pub signing_key: String,
    pub one_time_key: String,
    pub signature: String,
}
impl Bundle {
    fn signed_bytes(&self) -> Result<Vec<u8>> {
        // Fixed-position, typed tuple: no JSON object ordering ambiguity.
        Ok(encode(&(&self.domain, self.version, &self.connection, &self.role, &self.parent,
                    &self.identity, &self.signing_key, &self.one_time_key))?.into_bytes())
    }
    pub fn create(account: &Account, connection: String, role: &str,
                  parent: String, one_time_key: String) -> Result<Self> {
        Self::create_in_domain(account, connection, role, parent, one_time_key, DOMAIN)
    }
    pub fn create_in_domain(account: &Account, connection: String, role: &str,
                  parent: String, one_time_key: String, domain: &str) -> Result<Self> {
        let mut bundle = Self { domain: domain.into(), version: 2, connection,
            role: role.into(), parent, identity: account.curve25519_key().to_base64(),
            signing_key: account.ed25519_key().to_base64(), one_time_key,
            signature: String::new() };
        bundle.signature = account.sign(bundle.signed_bytes()?).to_base64();
        bundle.validate()?;
        Ok(bundle)
    }
    pub fn validate(&self) -> Result<()> {
        if !known_domain(&self.domain) || self.version != 2 || !valid_id(&self.connection)
            || !matches!(self.role.as_str(), "offer" | "answer")
            || (self.role == "offer" && !self.parent.is_empty())
            || (self.role == "answer" && (self.parent.len() != 64
                || !self.parent.bytes().all(|b| b.is_ascii_hexdigit())))
        { return Err(Invalid); }
        let identity = checked(Curve25519PublicKey::from_base64(&self.identity))?;
        let otk = checked(Curve25519PublicKey::from_base64(&self.one_time_key))?;
        let signing = checked(Ed25519PublicKey::from_base64(&self.signing_key))?;
        let signature = checked(Ed25519Signature::from_base64(&self.signature))?;
        if identity.to_base64() != self.identity || otk.to_base64() != self.one_time_key
            || signing.to_base64() != self.signing_key || signature.to_base64() != self.signature
        { return Err(Invalid); }
        checked(signing.verify(&self.signed_bytes()?, &signature))
    }
    pub fn fingerprint(&self) -> Result<String> { Ok(digest(encode(self)?.as_bytes())) }
}
pub fn transcript(offer: &Bundle, answer: &Bundle) -> Result<String> {
    offer.validate()?; answer.validate()?;
    if offer.role != "offer" || answer.role != "answer"
        || offer.domain != answer.domain || offer.connection != answer.connection || offer.identity == answer.identity
        || answer.parent != offer.fingerprint()? { return Err(Invalid); }
    Ok(digest(encode(&(&offer.domain, offer, answer))?.as_bytes()))
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Metadata {
    pub created_at: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Message {
    pub domain: String,
    pub version: u8,
    pub kind: String,
    pub id: String,
    pub connection: String,
    pub transcript: String,
    pub sender: String,
    pub recipient: String,
    pub text: String,
    pub metadata: Metadata,
    // Missing only on messages written before padding was introduced.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub padding: String,
}
impl Message {
    pub fn validate(&self, connection: &str, transcript: &str, sender: &str,
                    recipient: &str) -> Result<()> {
        if !known_domain(&self.domain) || self.version != 2 || self.kind != "text"
            || !valid_id(&self.id) || self.connection != connection
            || self.transcript != transcript || self.sender != sender || self.recipient != recipient
            || self.text.is_empty() || self.text.len() > MAX_TEXT || self.text.chars().count() > 700
            || self.metadata.created_at > 4_102_444_800_000
            || self.metadata.reply_to.as_ref().is_some_and(|id| !valid_id(id))
            || (!self.padding.is_empty() && (self.padding.len() < 512 || self.padding.len() > 2558
                || self.padding.len() % 2 != 0
                || !self.padding.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))))
        { return Err(Invalid); }
        Ok(())
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Envelope {
    pub domain: String,
    pub version: u8,
    pub connection: String,
    pub message_type: u8,
    pub body: String,
}
impl Envelope {
    pub fn validate(&self, connection: &str) -> Result<()> {
        if !known_domain(&self.domain) || self.version != 2 || self.connection != connection
            || self.body.len() > MAX_WIRE || self.body.is_empty() { return Err(Invalid); }
        let canonical = match self.message_type {
            0 => checked(vodozemac::olm::PreKeyMessage::from_base64(&self.body))?.to_base64(),
            1 => checked(vodozemac::olm::Message::from_base64(&self.body))?.to_base64(),
            _ => return Err(Invalid),
        };
        if canonical != self.body { return Err(Invalid); }
        Ok(())
    }
}