//! Isolated test-data state machine. No production contact or message adapters.
use super::*;
use crate::lab_schema as schema;
use schema::{Bundle, Envelope, Message, Metadata, DOMAIN};
use vodozemac::olm::{Account, Session, OlmMessage};

const LAB_AAD: &[u8] = b"qyveil/isolated-lab/v2";
const MAX_ITEMS: usize = 128;
#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Lab {
    connections: BTreeMap<String, Peer>,
    retired: BTreeSet<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Peer {
    #[serde(default)]
    name: String,
    account: String,
    session: Option<String>,
    own: Bundle,
    other: Option<Bundle>,
    confirmed: bool,
    archive_key: [u8; 32],
    pending: BTreeMap<String, Envelope>,
    outbox: BTreeMap<String, String>,
    archives: BTreeMap<String, Vec<u8>>,
    consumed: BTreeSet<String>,
    receipt_ids: BTreeMap<String, String>,
    used_ids: BTreeSet<String>,
}
impl Drop for Peer {
    fn drop(&mut self) {
        self.account.zeroize();
        if let Some(s) = &mut self.session { s.zeroize(); }
        self.archive_key.zeroize();
    }
}
#[derive(Deserialize)]
#[serde(tag = "operation", deny_unknown_fields)]
enum Request {
    List {},
    Offer { #[serde(default)] production: bool },
    Join { bundle: String },
    Answer { id: String, bundle: String },
    Confirm { id: String, code: String },
    Send { id: String, operation_id: String, text: String, created_at: u64, reply_to: Option<String> },
    Import { packet: String },
    Read { id: String, receipt: String },
    Resend { id: String, message: String },
    DeleteMessage { id: String, message: String },
    Retire { id: String },
    Rename { id: String, name: String },
}
fn enc<T: Serialize>(value: &T) -> Result<String, VaultError> { reject(schema::encode(value)) }
fn parse<T: serde::de::DeserializeOwned>(text: &str) -> Result<T, VaultError> { reject(schema::decode(text)) }
fn new_id() -> Result<String, VaultError> { Ok(schema::hex(&random_key()?[..16])) }
fn message_padding() -> Result<String, VaultError> {
    let entropy = random_key()?;
    // 1024 equiprobable lengths, selected without modulo bias.
    let length = 256 + (u16::from_le_bytes([entropy[0], entropy[1]]) & 1023) as usize;
    let mut bytes = vec![0u8; length];
    reject(getrandom::fill(&mut bytes))?;
    Ok(schema::hex(&bytes))
}
fn account(peer: &Peer) -> Result<Account, VaultError> {
    Ok(Account::from_pickle(reject(serde_json::from_str(&peer.account))?))
}
fn session(peer: &Peer) -> Result<Session, VaultError> {
    let s = Session::from_pickle(reject(serde_json::from_str(peer.session.as_ref().ok_or(VaultError::Rejected)?))?);
    if s.session_config().version() != 2 { return Err(VaultError::Rejected); }
    Ok(s)
}
fn new_peer(id: String, offer: Option<Bundle>, domain: &str) -> Result<Peer, VaultError> {
    let mut account = Account::new();
    account.generate_one_time_keys(1);
    let otk = account.one_time_keys().values().next().ok_or(VaultError::Rejected)?.to_base64();
    account.mark_keys_as_published();
    let parent = match &offer { Some(b) => reject(b.fingerprint())?, None => String::new() };
    let own = reject(Bundle::create_in_domain(&account, id, if offer.is_some() { "answer" } else { "offer" }, parent, otk, domain))?;
    Ok(Peer { name: String::new(), account: enc(&account.pickle())?, session: None, own, other: offer,
        confirmed: false, archive_key: random_key()?, pending: BTreeMap::new(),
        outbox: BTreeMap::new(), archives: BTreeMap::new(), consumed: BTreeSet::new(),
        receipt_ids: BTreeMap::new(), used_ids: BTreeSet::new() })
}
fn binding(peer: &Peer) -> Result<String, VaultError> {
    let other = peer.other.as_ref().ok_or(VaultError::Rejected)?;
    let (offer, answer) = if peer.own.role == "offer" { (&peer.own, other) } else { (other, &peer.own) };
    reject(schema::transcript(offer, answer))
}
fn code(peer: &Peer) -> Result<String, VaultError> {
    Ok(binding(peer)?[..24].as_bytes().chunks(4)
        .map(|s| std::str::from_utf8(s).unwrap_or("")).collect::<Vec<_>>().join("-"))
}
fn summary(id: &str, peer: &Peer) -> Result<Value, VaultError> {
    Ok(json!({ "id": id, "name": peer.name, "bundle": enc(&peer.own)?, "role": peer.own.role,
        "confirmed": peer.confirmed, "code": if peer.other.is_some() { Some(code(peer)?) } else { None },
        "can_send": peer.confirmed && peer.session.is_some(),
        "pending": peer.pending.keys().collect::<Vec<_>>(),
        "outbox": peer.outbox.keys().collect::<Vec<_>>(),
        "archives": peer.archives.keys().collect::<Vec<_>>() }))
}
fn archive_aad(id: &str, message: &str) -> Vec<u8> {
    format!("{DOMAIN}/archive/{id}/{message}").into_bytes()
}
fn ready(peer: &Peer) -> Result<(), VaultError> {
    if !peer.confirmed { return Err(VaultError::Rejected); }
    Ok(())
}

#[cfg(feature = "native")]
#[uniffi::export]
impl NativeVault {
    /// Test-data-only request interface. The native adapter must gate Read with
    /// explicit foreground consent and discard stale results on lifecycle changes.
    pub fn laboratory(&self, request: String) -> Result<String, VaultError> {
        let input = Zeroizing::new(request);
        let request: Request = parse(&input)?;
        let mut db = storage(self.database.lock())?;
        let tx = storage(db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        storage(tx.execute_batch("CREATE TABLE IF NOT EXISTS isolated_lab
            (id INTEGER PRIMARY KEY CHECK(id=1), encrypted BLOB NOT NULL)"))?;
        let data: Option<Vec<u8>> = storage(tx.query_row(
            "SELECT encrypted FROM isolated_lab WHERE id=1", [], |r| r.get(0)).optional())?;
        let mut lab: Lab = match data {
            Some(data) => reject(serde_json::from_slice(&open(&self.key, LAB_AAD, &data)?))?,
            None => Lab::default(),
        };
        let result = dispatch(&mut lab, request)?;
        let plain = Zeroizing::new(enc(&lab)?);
        if plain.len() > MAX_STATE { return Err(VaultError::Capacity); }
        let ciphertext = seal(&self.key, LAB_AAD, plain.as_bytes())?;
        storage(tx.execute("INSERT INTO isolated_lab VALUES (1,?1)
            ON CONFLICT(id) DO UPDATE SET encrypted=excluded.encrypted", [ciphertext]))?;
        storage(tx.commit())?;
        enc(&result)
    }
}
// The browser lab shares the exact native protocol dispatcher. Work on a
// temporary state; publish the updated state only after the operation succeeds.
#[cfg(all(feature = "web", not(feature = "native")))]
pub(super) fn browser_request(state: &str, request: &str, production: bool) -> Result<(String, String), VaultError> {
    let mut input: Request = parse(request)?;
    let domain = if production { schema::MESSAGE_DOMAIN } else { DOMAIN };
    // Domain is fixed for the lifetime of this peer, not selected by a packet.
    if let Request::Offer { production: requested } = &mut input {
        if *requested && !production { return Err(VaultError::Rejected); }
        *requested = production;
    }
    match &input {
        Request::Join { bundle } | Request::Answer { bundle, .. } => {
            let bundle: Bundle = parse(bundle)?;
            if bundle.domain != domain { return Err(VaultError::Rejected); }
        },
        Request::Import { packet } => {
            let packet: Envelope = parse(packet)?;
            if packet.domain != domain { return Err(VaultError::Rejected); }
        },
        _ => {},
    }
    let mut lab: Lab = reject(serde_json::from_str(state))?;
    let result = enc(&dispatch(&mut lab, input)?)?;
    let next = enc(&lab)?;
    if next.len() > MAX_STATE { return Err(VaultError::Capacity); }
    Ok((next, result))
}
fn dispatch(lab: &mut Lab, request: Request) -> Result<Value, VaultError> {
    match request {
        Request::Rename { id, name } => {
            let name = name.trim();
            if name.is_empty() || name.chars().count() > 60 || name.len() > 240 { return Err(VaultError::Rejected); }
            let peer = lab.connections.get_mut(&id).ok_or(VaultError::Rejected)?;
            peer.name = name.into();
            summary(&id, peer)
        }
        Request::List {} => {
            let peers = lab.connections.iter().map(|(id, p)| summary(id, p)).collect::<Result<Vec<_>, _>>()?;
            Ok(json!({"connections": peers}))
        }
        Request::Offer { production } => {
            if lab.connections.len() >= 8 { return Err(VaultError::Capacity); }
            let id = new_id()?;
            if lab.connections.contains_key(&id) || lab.retired.contains(&id) { return Err(VaultError::Rejected); }
            let peer = new_peer(id.clone(), None, if production { schema::MESSAGE_DOMAIN } else { DOMAIN })?;
            let result = summary(&id, &peer)?;
            lab.connections.insert(id, peer);
            Ok(result)
        }
        Request::Join { bundle } => {
            if lab.connections.len() >= 8 { return Err(VaultError::Capacity); }
            let offer: Bundle = parse(&bundle)?;
            reject(offer.validate())?;
            let id = offer.connection.clone();
            if offer.role != "offer" || lab.connections.contains_key(&id) || lab.retired.contains(&id) {
                return Err(VaultError::Rejected);
            }
            let domain = offer.domain.clone();
            let peer = new_peer(id.clone(), Some(offer), &domain)?;
            let result = summary(&id, &peer)?;
            lab.connections.insert(id, peer);
            Ok(result)
        }
        Request::Answer { id, bundle } => {
            let answer: Bundle = parse(&bundle)?;
            let peer = lab.connections.get_mut(&id).ok_or(VaultError::Rejected)?;
            if peer.own.role != "offer" { return Err(VaultError::Rejected); }
            reject(schema::transcript(&peer.own, &answer))?;
            if let Some(other) = &peer.other {
                if enc(other)? != enc(&answer)? { return Err(VaultError::Rejected); }
            } else { peer.other = Some(answer); }
            summary(&id, peer)
        }
        Request::Confirm { id, code: supplied } => {
            let peer = lab.connections.get_mut(&id).ok_or(VaultError::Rejected)?;
            if supplied != code(peer)? { return Err(VaultError::Rejected); }
            if !peer.confirmed && peer.own.role == "offer" {
                let other = peer.other.as_ref().ok_or(VaultError::Rejected)?;
                let s = reject(crate::outbound(&account(peer)?,
                    reject(vodozemac::Curve25519PublicKey::from_base64(&other.identity))?,
                    reject(vodozemac::Curve25519PublicKey::from_base64(&other.one_time_key))?))?;
                peer.session = Some(enc(&s.pickle())?);
            }
            peer.confirmed = true;
            summary(&id, peer)
        }
        Request::Send { id, operation_id, text, created_at, reply_to } => {
            let peer = lab.connections.get_mut(&id).ok_or(VaultError::Rejected)?;
            ready(peer)?;
            if let Some(packet) = peer.outbox.get(&operation_id) { return Ok(json!({"packet":packet})); }
            if peer.used_ids.contains(&operation_id) { return Err(VaultError::Rejected); }
            if peer.archives.len() >= MAX_ITEMS || peer.outbox.len() >= MAX_ITEMS || peer.used_ids.len() >= 4096 {
                return Err(VaultError::Capacity);
            }
            let other = peer.other.as_ref().ok_or(VaultError::Rejected)?;
            let transcript = binding(peer)?;
            let payload = Message { domain: peer.own.domain.clone(), version: 2, kind: "text".into(),
                id: operation_id.clone(), connection: id.clone(), transcript: transcript.clone(),
                sender: peer.own.identity.clone(), recipient: other.identity.clone(), text,
                metadata: Metadata { created_at, reply_to }, padding: message_padding()? };
            reject(payload.validate(&id, &transcript, &peer.own.identity, &other.identity))?;
            let plaintext = Zeroizing::new(enc(&payload)?);
            let mut s = session(peer)?;
            let (message_type, body) = match reject(s.encrypt(plaintext.as_bytes()))? {
                OlmMessage::PreKey(m) => (0, m.to_base64()), OlmMessage::Normal(m) => (1, m.to_base64()),
            };
            let packet = enc(&Envelope { domain: peer.own.domain.clone(), version: 2, connection: id.clone(), message_type, body })?;
            if packet.len() > schema::MAX_WIRE { return Err(VaultError::Capacity); }
            peer.session = Some(enc(&s.pickle())?);
            peer.archives.insert(operation_id.clone(), seal(&peer.archive_key,
                &archive_aad(&id, &operation_id), plaintext.as_bytes())?);
            peer.used_ids.insert(operation_id.clone());
            peer.outbox.insert(operation_id, packet.clone());
            Ok(json!({"packet":packet}))
        }
        Request::Import { packet } => {
            let envelope: Envelope = parse(&packet)?;
            let id = envelope.connection.clone();
            let peer = lab.connections.get_mut(&id).ok_or(VaultError::Rejected)?;
            ready(peer)?;
            if envelope.domain != peer.own.domain { return Err(VaultError::Rejected); }
            reject(envelope.validate(&id))?;
            let receipt = schema::digest(enc(&envelope)?.as_bytes());
            if peer.consumed.contains(&receipt) || peer.pending.contains_key(&receipt) {
                return Ok(json!({"id":id,"receipt":receipt,"duplicate":true}));
            }
            if peer.pending.len() >= MAX_ITEMS { return Err(VaultError::Capacity); }
            peer.pending.insert(receipt.clone(), envelope);
            Ok(json!({"id":id,"receipt":receipt,"duplicate":false}))
        }
        Request::Read { id, receipt } => {
            let peer = lab.connections.get_mut(&id).ok_or(VaultError::Rejected)?;
            ready(peer)?;
            let archive_id = peer.receipt_ids.get(&receipt).unwrap_or(&receipt);
            if let Some(archive) = peer.archives.get(archive_id) {
                let clear = open(&peer.archive_key, &archive_aad(&id,archive_id), archive)?;
                return reject(serde_json::from_slice(&clear));
            }
            if peer.archives.len() >= MAX_ITEMS || peer.consumed.len() >= 4096 || peer.used_ids.len() >= 4096 {
                return Err(VaultError::Capacity);
            }
            let envelope = peer.pending.get(&receipt).ok_or(VaultError::Rejected)?.clone();
            let other = peer.other.as_ref().ok_or(VaultError::Rejected)?;
            let (s, clear) = if peer.session.is_some() {
                let mut s = session(peer)?;
                let msg = match envelope.message_type {
                    0 => OlmMessage::PreKey(reject(vodozemac::olm::PreKeyMessage::from_base64(&envelope.body))?),
                    1 => OlmMessage::Normal(reject(vodozemac::olm::Message::from_base64(&envelope.body))?),
                    _ => return Err(VaultError::Rejected),
                };
                let clear = reject(crate::decrypt(&mut s, &msg))?;
                (s, clear)
            } else {
                if peer.own.role != "answer" || envelope.message_type != 0 { return Err(VaultError::Rejected); }
                let mut a = account(peer)?;
                let result = reject(crate::inbound(&mut a,
                    reject(vodozemac::Curve25519PublicKey::from_base64(&other.identity))?,
                    &reject(vodozemac::olm::PreKeyMessage::from_base64(&envelope.body))?))?;
                peer.account = enc(&a.pickle())?;
                result
            };
            let clear = Zeroizing::new(clear);
            let payload: Message = reject(serde_json::from_slice(&clear))?;
            if payload.domain != peer.own.domain { return Err(VaultError::Rejected); }
            reject(payload.validate(&id, &binding(peer)?, &other.identity, &peer.own.identity))?;
            if peer.used_ids.contains(&payload.id) { return Err(VaultError::Rejected); }
            peer.session = Some(enc(&s.pickle())?);
            peer.archives.insert(payload.id.clone(), seal(&peer.archive_key,
                &archive_aad(&id,&payload.id), &clear)?);
            peer.used_ids.insert(payload.id.clone());
            peer.pending.remove(&receipt);
            peer.receipt_ids.insert(receipt.clone(), payload.id.clone());
            peer.consumed.insert(receipt);
            reject(serde_json::to_value(&payload))
        }
        Request::Resend { id, message } => {
            let peer = lab.connections.get(&id).ok_or(VaultError::Rejected)?;
            ready(peer)?;
            Ok(json!({"packet":peer.outbox.get(&message).ok_or(VaultError::Rejected)?}))
        }
        Request::DeleteMessage { id, message } => {
            let peer = lab.connections.get_mut(&id).ok_or(VaultError::Rejected)?;
            if peer.pending.contains_key(&message) {
                if peer.consumed.len() >= 4096 { return Err(VaultError::Capacity); }
                peer.pending.remove(&message);
                peer.consumed.insert(message);
            } else {
                let archive_id = peer.receipt_ids.get(&message).unwrap_or(&message);
                peer.archives.remove(archive_id); peer.outbox.remove(archive_id);
            }
            Ok(json!({"deleted":true}))
        }
        Request::Retire { id } => {
            if lab.retired.len() >= 1024 { return Err(VaultError::Capacity); }
            if lab.connections.remove(&id).is_none() { return Err(VaultError::Rejected); }
            lab.retired.insert(id);
            Ok(json!({"retired":true}))
        }
    }
}