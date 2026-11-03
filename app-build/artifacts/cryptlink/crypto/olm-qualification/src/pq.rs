//! Normal messaging: one fixed upstream PQ suite, same core on native and WASM.
//! All mutations are temporary until the native SQL/browser worker commits.
use super::*;
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use openmls::prelude::*;
use openmls::prelude::tls_codec::{Deserialize as TlsDeserialize, Serialize as TlsSerialize};
use openmls_basic_credential::SignatureKeyPair;
use openmls_traits::OpenMlsProvider;
use sha2::{Digest, Sha384};
#[path = "pq_storage.rs"]
mod engine;
use engine::Provider;
#[path = "pq_renewal.rs"]
mod renewal;
#[path = "pq_notes.rs"]
mod notes;

const DOMAIN: &str = "qyveil-messages-mls3";
const CS: Ciphersuite = Ciphersuite::MLS_128_MLKEM768X25519_CHACHA20POLY1305_SHA384_MLDSA44;
const MAX_ITEMS: usize = 128;
const HISTORY_LIMIT: usize = 100;
fn enc<T: Serialize>(v: &T) -> Result<String, VaultError> { reject(serde_json::to_string(v)) }
fn parse<T: serde::de::DeserializeOwned>(s: &str) -> Result<T, VaultError> {
    if s.len() > 24576 { return Err(VaultError::Capacity); }
    reject(serde_json::from_str(s))
}
fn hash(b: &[u8]) -> String { crate::lab_schema::hex(&Sha384::digest(b)) }
fn id() -> Result<String, VaultError> { Ok(crate::lab_schema::hex(&random_key()?[..16])) }
fn valid_id(id: &str) -> bool { id.len() == 32 && id.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)) }
fn decode(s: &str) -> Result<Vec<u8>, VaultError> {
    if s.len() > 22528 { return Err(VaultError::Capacity); }
    let b = reject(B64.decode(s))?;
    if b.len() > 16896 || B64.encode(&b) != s { return Err(VaultError::Rejected); }
    Ok(b)
}
pub(super) fn empty_state() -> &'static str { r#"{"version":3,"connections":{},"retired":[]}"# }
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct State { version: u8, connections: BTreeMap<String, Peer>, retired: BTreeSet<String> }
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Bundle { domain: String, version: u8, suite: u16, connection: String, role: String, parent: String, identity: String, data: String }
impl Bundle {
    fn validate(&self) -> Result<(), VaultError> {
        if self.domain != DOMAIN || self.version != 3 || self.suite != CS as u16
            || !valid_id(&self.connection) || self.identity.len() != 96
            || !["offer","answer"].contains(&self.role.as_str())
            || (self.role == "offer" && !self.parent.is_empty()) || (self.role == "answer" && self.parent.len() != 96) {
            return Err(VaultError::Rejected);
        }
        decode(&self.data)?; Ok(())
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope { domain: String, version: u8, suite: u16, connection: String, body: String }
impl Envelope {
    fn validate(&self) -> Result<(), VaultError> {
        if self.domain != DOMAIN || self.version != 3 || self.suite != CS as u16 || !valid_id(&self.connection) {
            return Err(VaultError::Rejected);
        }
        reject(MlsMessageIn::tls_deserialize_exact(decode(&self.body)?.as_slice()))?;
        Ok(())
    }
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Outbox { input: String, packet: String }
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Peer {
    #[serde(default)]
    personal_notes: bool,
    name: String, signer: String, storage: Vec<u8>, own: Bundle, other: Option<Bundle>,
    confirmed: bool, archive_key: [u8; 32], pending: BTreeMap<String, Envelope>,
    outbox: BTreeMap<String, Outbox>, archives: BTreeMap<String, Vec<u8>>,
    consumed: BTreeSet<String>, receipt_ids: BTreeMap<String, String>, used_ids: BTreeSet<String>,
    #[serde(default)] recovery_id: Option<String>,
    #[serde(default)] recovery_ack: Option<String>,
    // Local timeline metadata lives inside the existing PIN-protected state.
    // It is not sent to the peer and never requires decrypting a pending message.
    #[serde(default)] message_times: BTreeMap<String, u64>,
    #[serde(default)] transport_secret: Option<[u8; 32]>,
    #[serde(default)] transport_epoch: u64,
    #[serde(default)] transport_deliveries: BTreeMap<String, Delivery>,
    #[serde(default)] hidden_controls: BTreeSet<String>,
    #[serde(default)] once_receipts: BTreeSet<String>,
    #[serde(default)] media_waiting: BTreeSet<String>,
    #[serde(default)] history_order: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    renewal: Option<renewal::Reservation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    renewal_finished: Option<renewal::Finished>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    renewal_traffic: Option<renewal::Traffic>,
}
impl Drop for Peer { fn drop(&mut self) { self.signer.zeroize(); self.storage.zeroize(); self.archive_key.zeroize(); self.transport_secret.zeroize(); } }
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Delivery { state: String, attempts: u32 }
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Message {
    domain: String, version: u8, kind: String, id: String, connection: String,
    transcript: String, sender: String, recipient: String, text: String,
    metadata: crate::lab_schema::Metadata, padding: String,
    #[serde(default, skip_serializing_if = "Option::is_none")] options: Option<MessageOptions>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct MessageOptions { version: u8, one_time: bool, password: Option<PasswordEnvelope> }
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct PasswordEnvelope { salt: String, body: String }
#[derive(Deserialize)]
#[serde(transparent)]
struct Password(String);
impl Drop for Password { fn drop(&mut self) { self.0.zeroize(); } }
fn password_key(password: &Password, salt: &[u8]) -> Result<Zeroizing<[u8;32]>, VaultError> {
    if !(8..=20).contains(&password.0.chars().count()) || salt.len()!=16 { return Err(VaultError::Rejected); }
    let params=reject(argon2::Params::new(65536,3,1,Some(32)))?;
    let kdf=argon2::Argon2::new(argon2::Algorithm::Argon2id,argon2::Version::V0x13,params);
    let mut key=Zeroizing::new([0u8;32]);
    reject(kdf.hash_password_into(password.0.as_bytes(),salt,&mut *key))?; Ok(key)
}
fn password_aad(m: &Message) -> Result<Vec<u8>,VaultError> {
    Ok(enc(&(DOMAIN,"message-password-v1",&m.connection,&m.id,&m.transcript,&m.sender,&m.recipient,
        &m.metadata,m.options.as_ref().map(|o|o.one_time).unwrap_or(false)))?.into_bytes())
}
fn reveal_message(m: &Message,password: Option<&Password>) -> Result<serde_json::Value,VaultError> {
    let mut value=reject(serde_json::to_value(m))?;
    let once=m.options.as_ref().is_some_and(|o|o.one_time);
    if let Some(options)=&m.options {
        if options.version!=1 || m.kind!="text" { return Err(VaultError::Rejected); }
        if let Some(envelope)=&options.password {
            let Some(password)=password else { return Ok(json!({"password_required":true})); };
            let salt=decode(&envelope.salt)?;
            let key=password_key(password,&salt)?;
            let text=open(key.as_ref(),&password_aad(m)?,&decode(&envelope.body)?)?;
            let text=reject(std::str::from_utf8(&text))?;
            if text.is_empty() || text.len()>4096 || text.chars().count()>700 { return Err(VaultError::Rejected); }
            value["text"]=json!(text);
        }
    }
    value.as_object_mut().ok_or(VaultError::Rejected)?.remove("options");
    value["one_time"]=json!(once);
    // The encrypted archive remains until the reader acknowledges actual media
    // exposure. This does not store the additional message password.
    if once && media_kind(&value).is_some() { value["media_pending"]=json!(true); }
    Ok(value)
}
fn media_kind(value: &Value) -> Option<&'static str> {
    let manifest: Value = serde_json::from_str(value.get("text")?.as_str()?.strip_prefix("QYVEIL_IMAGE_V1\n")?).ok()?;
    match (manifest.get("version")?.as_u64()?, manifest.get("type")?.as_str()?) {
        (1, "image/jpeg") => Some("image"),
        (2, "audio/mp4") => Some("voice"),
        (2, "application/octet-stream") => Some("file"),
        _ => None,
    }
}
impl Drop for Message { fn drop(&mut self) { self.text.zeroize(); self.padding.zeroize(); } }
#[derive(Deserialize)]
#[serde(tag = "operation", deny_unknown_fields)]
enum Request {
    PanicClear { name_prefix: String },
    List {}, Offer { #[serde(default)] production: bool }, Join { bundle: String },
    Answer { id: String, bundle: String }, Confirm { id: String, code: String },
    Send { id: String, operation_id: String, text: String, created_at: u64, reply_to: Option<String>,
        #[serde(default)] one_time: bool, #[serde(default)] password: Option<Password> },
    UpdateKeys { id: String, operation_id: String, #[serde(default)] reservation: Option<String> },
    Import { packet: String, #[serde(default)] received_at: Option<u64> }, Read { id: String, receipt: String, #[serde(default)] password: Option<Password>,
        #[serde(default)] automatic: bool },
    Inspect { id: String, receipt: String },
    ControlStatus {},
    ProcessControl { id: String, receipt: String, #[serde(default)] reservation: Option<String> },
    RenewalStatus { id: String },
    ReserveRenewal { id: String, operation_id: String },
    CancelRenewal { id: String, operation_id: String },
    CompleteRenewal { id: String, operation_id: String },
    CompleteMedia { id: String, receipt: String },
    FileStatus {},
    Resend { id: String, message: String }, DeleteMessage { id: String, message: String },
    Retire { id: String }, Rename { id: String, name: String },
    TransportExport { id: String },
    NotesBinding { id: String },
    CallExport { id: String, context: String },
    CallStatus {},
    TransportDeliveries { id: String },
    TransportDelivery { id: String, message: String, state: String },
}
fn new_peer(connection: String, role: &str) -> Result<(Peer, Provider, SignatureKeyPair), VaultError> {
    let signer = reject(SignatureKeyPair::new(CS.signature_algorithm()))?;
    let identity = hash(&signer.to_public_vec());
    let own = Bundle { domain: DOMAIN.into(), version: 3, suite: CS as u16,
        connection, role: role.into(), parent: String::new(), identity, data: String::new() };
    let peer = Peer { personal_notes: false, name: String::new(), signer: enc(&signer)?, storage: vec![], own, other: None,
        confirmed: false, archive_key: random_key()?, pending: BTreeMap::new(), outbox: BTreeMap::new(),
        archives: BTreeMap::new(), consumed: BTreeSet::new(), receipt_ids: BTreeMap::new(), used_ids: BTreeSet::new(),
        recovery_id: None, recovery_ack: None, message_times: BTreeMap::new(),
        history_order: Vec::new(), renewal: None, renewal_finished: None,
        renewal_traffic: Some(renewal::Traffic::default()),
        transport_secret: None, transport_epoch: 0, transport_deliveries: BTreeMap::new(), hidden_controls: BTreeSet::new(), once_receipts: BTreeSet::new(), media_waiting: BTreeSet::new() };
    Ok((peer, Provider::default(), signer))
}
fn credential(signer: &SignatureKeyPair) -> CredentialWithKey {
    CredentialWithKey { credential: BasicCredential::new(hash(&signer.to_public_vec()).into_bytes()).into(),
        signature_key: signer.to_public_vec().into() }
}
fn binding(p: &Peer) -> Result<String, VaultError> {
    let other = p.other.as_ref().ok_or(VaultError::Rejected)?;
    let (offer, answer) = if p.own.role == "offer" { (&p.own, other) } else { (other, &p.own) };
    Ok(hash(format!("{DOMAIN}/verification\0{}\0{}", enc(offer)?, enc(answer)?).as_bytes()))
}
fn code(p: &Peer) -> Result<String, VaultError> {
    // Retain the full SHA-384 transcript fingerprint, not a short classical SAS.
    Ok(binding(p)?.as_bytes().chunks(4).map(|b| std::str::from_utf8(b).unwrap()).collect::<Vec<_>>().join("-"))
}
fn summary(id: &str, p: &Peer) -> Result<Value, VaultError> {
    Ok(json!({"id":id,"name":p.name,"personal_notes":p.personal_notes,"bundle":if p.personal_notes {String::new()} else {enc(&p.own)?},"role":p.own.role,"confirmed":p.confirmed,
        "code": if !p.personal_notes && p.other.is_some() { Some(code(p)?) } else { None },
        "can_send":p.confirmed && p.other.is_some() && p.recovery_id.is_none() && p.renewal.is_none() && (!p.personal_notes || p.archives.len() < HISTORY_LIMIT),
        "recovery_pending":p.recovery_id.is_some(),"recovery_ack":p.recovery_ack,
        "recovery_packet":p.outbox.iter().find(|(_,o)| p.recovery_id.as_ref().is_some_and(|r| &hash(o.packet.as_bytes())[..32] == r)).map(|(id,_)|id),
        "pending":p.pending.keys().collect::<Vec<_>>(),
        "outbox":p.outbox.keys().filter(|id| !p.hidden_controls.contains(*id)).collect::<Vec<_>>(),
        "archives":p.archives.keys().filter(|id| !p.hidden_controls.contains(*id)).collect::<Vec<_>>(),
        "message_time_support":1,"message_times":p.message_times,
        "history_limit":HISTORY_LIMIT,"removed_messages":removed_attachment_ids(p),
        "protocol":"MLS/X-Wing/ML-DSA-44","protocol_version":3}))
}
fn group(p: &Peer, provider: &Provider) -> Result<MlsGroup, VaultError> {
    let mut group = reject(MlsGroup::load(provider.storage(), &GroupId::from_slice(p.own.connection.as_bytes())))?
        .ok_or(VaultError::Rejected)?;
    if group.ciphersuite() != CS || group.members().count() != 2 { return Err(VaultError::Rejected); }
    let other = p.other.as_ref().ok_or(VaultError::Rejected)?;
    let identities = group.members().map(|m| hash(&m.signature_key)).collect::<BTreeSet<_>>();
    if !identities.contains(&p.own.identity) || !identities.contains(&other.identity) { return Err(VaultError::Rejected); }
    if group.configuration().sender_ratchet_configuration().out_of_order_tolerance() != HISTORY_LIMIT as u32 {
        // Apply to established pairings too. Keep the existing two past epochs
        // and wire/padding policy; bound skipped generations by replay capacity.
        let config = MlsGroupJoinConfig::builder().max_past_epochs(2)
            .wire_format_policy(group.configuration().wire_format_policy())
            .padding_size(group.configuration().padding_size())
            .use_ratchet_tree_extension(true)
            .sender_ratchet_configuration(SenderRatchetConfiguration::new(HISTORY_LIMIT as u32, 4096)).build();
        reject(group.set_configuration(provider.storage(), &config))?;
    }
    Ok(group)
}
fn archive_aad(id: &str, message: &str) -> Vec<u8> { format!("{DOMAIN}/archive/{id}/{message}").into_bytes() }
fn ready(p: &Peer) -> Result<(), VaultError> { if p.confirmed { Ok(()) } else { Err(VaultError::Rejected) } }
fn removed_attachment_ids(p: &Peer) -> BTreeSet<String> {
    let mut removed = BTreeSet::new();
    for message in &p.used_ids {
        if !p.archives.contains_key(message) && !p.outbox.contains_key(message) {
            removed.insert(message.clone());
        }
    }
    for receipt in &p.consumed {
        if !p.pending.contains_key(receipt)
            && !p.receipt_ids.get(receipt).is_some_and(|id| p.archives.contains_key(id)) {
            removed.insert(receipt[..32].to_owned());
        }
    }
    removed
}
fn retain_history(p: &mut Peer, connection: &str) -> Result<Vec<String>, VaultError> {
    if p.personal_notes { return Ok(Vec::new()); }
    let mut order = std::mem::take(&mut p.history_order);
    // A read changes a pending receipt into its authenticated application ID.
    for item in &mut order {
        if let Some(id) = p.receipt_ids.get(item) { *item = id.clone(); }
    }
    let live = |id: &String| p.pending.contains_key(id) || p.archives.contains_key(id);
    let mut seen = BTreeSet::new();
    order.retain(|id| live(id) && seen.insert(id.clone()));
    let candidates: BTreeSet<String> = p.pending.keys().chain(p.archives.keys()).cloned().collect();
    for item in candidates {
        if !seen.contains(&item)
            && inspect(p, connection, &item).is_ok_and(|v| v["history_message"] == true) {
            seen.insert(item.clone()); order.push(item);
        }
    }
    // Only local send/receive timestamps participate. Stable ordering keeps
    // insertion order when timestamps tie; old undated test rows sort first.
    order.sort_by_key(|id| p.message_times.get(id).copied().unwrap_or(0));
    let mut removed = Vec::new();
    while order.len() > HISTORY_LIMIT {
        let oldest = order.remove(0);
        if p.pending.remove(&oldest).is_some() {
            if p.consumed.len() >= 4096 { return Err(VaultError::Capacity); }
            p.consumed.insert(oldest.clone());
        } else {
            p.archives.remove(&oldest); p.outbox.remove(&oldest);
            p.transport_deliveries.remove(&oldest); p.media_waiting.remove(&oldest);
        }
        p.message_times.remove(&oldest);
        removed.push(oldest[..32].to_owned());
        for (receipt, id) in &p.receipt_ids {
            if id == &oldest { removed.push(receipt[..32].to_owned()); }
        }
    }
    p.history_order = order;
    Ok(removed)
}
// Deliberately allowlisted output: never serialize Message or call reveal_message.
// Password bodies stay encrypted; their presence and one-time policy are MLS-authenticated.
fn protection(m: &Message) -> Result<Value, VaultError> {
    if let Some(o) = &m.options {
        if o.version != 1 || m.kind != "text" { return Err(VaultError::Rejected); }
        if let Some(e) = &o.password {
            if m.text != "Password protected" || decode(&e.salt)?.len() != 16
                || decode(&e.body)?.len() < 28 { return Err(VaultError::Rejected); }
        }
    }
    let once = m.options.as_ref().is_some_and(|o| o.one_time);
    let password = m.options.as_ref().is_some_and(|o| o.password.is_some());
    Ok(json!({"protection_version":1,"one_time":once,"password_protected":password,"history_message":m.kind == "text",
        "tap_required":m.kind != "text" || once || password}))
}
fn inspect(p: &Peer, id: &str, receipt: &str) -> Result<Value, VaultError> {
    ready(p)?;
    let archive_id = p.receipt_ids.get(receipt).map(String::as_str).unwrap_or(receipt);
    if let Some(a) = p.archives.get(archive_id) {
        let plain = open(&p.archive_key, &archive_aad(id,archive_id), a)?;
        let value: Value = reject(serde_json::from_slice(&plain))?;
        if value["kind"] == "key-update" {
            return Ok(json!({"protection_version":1,"one_time":false,"password_protected":false,"tap_required":true}));
        }
        let m: Message = reject(serde_json::from_slice(&plain))?;
        validate_message(&m,p,m.sender != p.own.identity)?;
        return protection(&m);
    }
    let e = p.pending.get(receipt).ok_or(VaultError::Rejected)?;
    // process_message mutates only this disposable provider. Never save it, merge
    // commits, archive plaintext, assign IDs, or create once/replay receipts.
    let provider = Provider::load(&p.storage)?;
    let mut g = group(p,&provider)?;
    let wire = reject(MlsMessageIn::tls_deserialize_exact(decode(&e.body)?.as_slice()))?;
    let result = reject(g.process_message(&provider,reject(wire.try_into_protocol_message())?))?;
    match result.sender() {
        Sender::Member(index) if *index != g.own_leaf_index() => (),
        _ => return Err(VaultError::Rejected),
    }
    match result.into_content() {
        ProcessedMessageContent::ApplicationMessage(m) => {
            let plain = Zeroizing::new(m.into_bytes());
            let m: Message = reject(serde_json::from_slice(&plain))?;
            validate_message(&m,p,true)?;
            if p.used_ids.contains(&m.id) { return Err(VaultError::Rejected); }
            protection(&m)
        },
        ProcessedMessageContent::StagedCommitMessage(_) =>
            Ok(json!({"protection_version":1,"one_time":false,"password_protected":false,"tap_required":true})),
        _ => Err(VaultError::Rejected),
    }
}
fn validate_message(m: &Message, p: &Peer, incoming: bool) -> Result<(), VaultError> {
    let other = p.other.as_ref().ok_or(VaultError::Rejected)?;
    let (sender, recipient) = if incoming { (&other.identity, &p.own.identity) } else { (&p.own.identity, &other.identity) };
    if m.domain != DOMAIN || ![3,4].contains(&m.version) || !["text","key-update-ack"].contains(&m.kind.as_str()) || !valid_id(&m.id)
        || m.connection != p.own.connection || m.transcript != binding(p)?
        || &m.sender != sender || &m.recipient != recipient || m.text.is_empty()
        || m.text.len() > 4096 || m.text.chars().count() > 700 || m.metadata.created_at > 4_102_444_800_000
        || m.metadata.reply_to.as_ref().is_some_and(|id| !valid_id(id)) {
        return Err(VaultError::Rejected);
    }
    let padding_range = if m.version == 3 {512..=2558} else {256..=1278};
    if !padding_range.contains(&m.padding.len())
        || !m.padding.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) { return Err(VaultError::Rejected); }
    Ok(())
}
pub(super) fn request(state: &str, request: &str) -> Result<(String, String), VaultError> {
    if state.len() > MAX_STATE { return Err(VaultError::Capacity); }
    let mut state: State = reject(serde_json::from_str(state))?;
    if state.version != 3 { return Err(VaultError::Rejected); }
    notes::validate(&state)?;
    let operation: Request = parse(request)?;
    notes::guard(&operation)?;
    let contact = match &operation {
        Request::Send { id, .. } => Some(id.clone()),
        Request::Import { packet, .. } => Some(parse::<Envelope>(packet)?.connection),
        _ => None,
    };
    let mut removed = Vec::new();
    if let Some(id) = &contact {
        if let Some(peer) = state.connections.get_mut(id) {
            // This is still a temporary state: failed requests commit nothing.
            if peer.confirmed { removed.extend(retain_history(peer, id)?); }
        }
    }
    let mut result = dispatch(&mut state, operation)?;
    if let Some(id) = &contact {
        if let Some(peer) = state.connections.get_mut(id) {
            if peer.confirmed { removed.extend(retain_history(peer, id)?); }
        }
        if !removed.is_empty() { result["pruned_messages"] = json!({"id":id,"messages":removed}); }
    }
    let next = Zeroizing::new(enc(&state)?);
    if next.len() > MAX_STATE { return Err(VaultError::Capacity); }
    Ok((next.to_string(), enc(&result)?))
}
fn dispatch(s: &mut State, r: Request) -> Result<Value, VaultError> {
    // Internal control processing must never use the generic Read result as a
    // fallback. Normalize only the control operation, retaining this private
    // discriminator through every archive/application return path below.
    let control_only = matches!(&r, Request::ProcessControl { .. });
    let control_reservation = match &r {
        Request::ProcessControl { reservation, .. } => reservation.clone(),
        _ => None,
    };
    let r = match r {
        Request::ProcessControl { id, receipt, .. } =>
            Request::Read { id, receipt, password: None, automatic: false },
        other => other,
    };
    match r {
        Request::FileStatus {} => Ok(json!({"pending_file_version":1})),
        Request::ControlStatus {} => Ok(json!({"control_processing_version":1})),
        Request::ProcessControl { .. } => Err(VaultError::Rejected),
        Request::RenewalStatus { id } => {
            let p = s.connections.get(&id).ok_or(VaultError::Rejected)?; ready(p)?;
            renewal::status(p)
        }
        Request::ReserveRenewal { id, operation_id } => {
            let p = s.connections.get_mut(&id).ok_or(VaultError::Rejected)?; ready(p)?;
            renewal::reserve(p, &operation_id)
        }
        Request::CancelRenewal { id, operation_id } => {
            let p = s.connections.get_mut(&id).ok_or(VaultError::Rejected)?; ready(p)?;
            renewal::cancel(p, &operation_id)
        }
        Request::CompleteRenewal { id, operation_id } => {
            let p = s.connections.get_mut(&id).ok_or(VaultError::Rejected)?; ready(p)?;
            renewal::complete(p, &operation_id)
        }
        Request::Inspect { id, receipt } => {
            let value = inspect(s.connections.get(&id).ok_or(VaultError::Rejected)?,&id,&receipt)?;
            // Internal retention classification is not part of the reader API.
            // Keep this public response metadata-only and contract-stable.
            Ok(json!({"protection_version":value["protection_version"],"one_time":value["one_time"],
                "password_protected":value["password_protected"],"tap_required":value["tap_required"]}))
        }
        Request::CompleteMedia { id, receipt } => {
            let p = s.connections.get_mut(&id).ok_or(VaultError::Rejected)?; ready(p)?;
            let message = p.receipt_ids.get(&receipt).unwrap_or(&receipt).clone();
            if !p.media_waiting.contains(&message) {
                if p.once_receipts.contains(&receipt) { return Ok(json!({"consumed":true})); }
                return Err(VaultError::Rejected);
            }
            if p.once_receipts.len() >= 4096 { return Err(VaultError::Capacity); }
            p.media_waiting.remove(&message);
            p.archives.remove(&message); p.outbox.remove(&message); p.message_times.remove(&message);
            p.once_receipts.insert(receipt);
            for (r, m) in &p.receipt_ids { if m == &message { p.once_receipts.insert(r.clone()); } }
            Ok(json!({"consumed":true}))
        }
        Request::CallStatus {} => Ok(json!({"version":1})),
        Request::CallExport { id, context } => {
            let p = s.connections.get_mut(&id).ok_or(VaultError::Rejected)?; ready(p)?;
            if p.renewal.is_some() || p.recovery_id.is_some() || context.len() != 64 ||
                !context.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()) {
                return Err(VaultError::Rejected);
            }
            let transcript = binding(p)?;
            let provider = Provider::load(&p.storage)?;
            let g = group(p, &provider)?;
            // Fresh, transcript-bound RFC 9420 exporter context per call.
            // Never derive media keys from the persistent background transport key.
            let bound = format!("qyveil-live-call-v1:{transcript}:{context}");
            let secret = Zeroizing::new(reject(g.export_secret(provider.crypto(),
                "qyveil-live-call-v1", bound.as_bytes(), 32))?);
            Ok(json!({"key":B64.encode(secret.as_slice()),"epoch":g.epoch().as_u64(),
                "own":p.own.identity,"peer":p.other.as_ref().ok_or(VaultError::Rejected)?.identity}))
        }
        Request::TransportExport { id } => {
            let p = s.connections.get_mut(&id).ok_or(VaultError::Rejected)?; ready(p)?;
            if p.recovery_id.is_some() { return Err(VaultError::Rejected); }
            let transcript = binding(p)?;
            if p.transport_secret.is_none() {
                let provider = Provider::load(&p.storage)?;
                let g = group(p, &provider)?;
                // RFC 9420 exporter: a separate application secret, never an MLS
                // message/decryption/PIN key. Bind to the QR-verified transcript.
                let exported = Zeroizing::new(reject(g.export_secret(provider.crypto(),
                    "qyveil-transport-v1", transcript.as_bytes(), 32))?);
                p.transport_secret = Some(exported.as_slice().try_into().map_err(|_| VaultError::Rejected)?);
                p.transport_epoch = g.epoch().as_u64();
            }
            Ok(json!({"connection":id,"key":B64.encode(p.transport_secret.as_ref().ok_or(VaultError::Rejected)?),
                "epoch":p.transport_epoch,"transcript":transcript,"own":p.own.identity,
                "peer":p.other.as_ref().ok_or(VaultError::Rejected)?.identity}))
        }
        Request::TransportDeliveries { id } => {
            let p = s.connections.get(&id).ok_or(VaultError::Rejected)?; ready(p)?;
            reject(serde_json::to_value(&p.transport_deliveries))
        }
        Request::TransportDelivery { id, message, state } => {
            let p = s.connections.get_mut(&id).ok_or(VaultError::Rejected)?; ready(p)?;
            if !p.outbox.contains_key(&message) || !["queued","sending","retry","stored"].contains(&state.as_str()) {
                return Err(VaultError::Rejected);
            }
            let previous = p.transport_deliveries.get(&message);
            // A lost ack may retry; a durable ack is terminal for these bytes.
            if previous.is_some_and(|d| d.state == "stored") {
                return reject(serde_json::to_value(previous));
            }
            let attempts = previous.map_or(0, |d| d.attempts);
            let delivery = Delivery { attempts: if state == "sending" { attempts.saturating_add(1) } else { attempts }, state };
            p.transport_deliveries.insert(message, delivery.clone());
            reject(serde_json::to_value(delivery))
        }
        Request::List {} => {
            notes::ensure(s)?;
            let contacts = s.connections.iter().filter(|(_,p)| !p.personal_notes);
            let local = s.connections.iter().filter(|(_,p)| p.personal_notes);
            Ok(json!({"connections":contacts.chain(local).map(|(id,p)|summary(id,p)).collect::<Result<Vec<_>,_>>()?}))
        },
        Request::NotesBinding { id } => {
            let p = s.connections.get(&id).ok_or(VaultError::Rejected)?;
            if !p.personal_notes { return Err(VaultError::Rejected); }
            Ok(json!({"own":p.own.identity,"peer":p.own.identity}))
        },
        Request::PanicClear { name_prefix } => {
            if name_prefix != "Contact" && name_prefix != "Kontakt" { return Err(VaultError::Rejected); }
            let mut contact_index = 0;
            for p in s.connections.values_mut() {
                // Preserve ratchet state, identities and replay protection. A key
                // renewal in flight still needs its non-message control packet.
                let controls: BTreeSet<String> = p.outbox.iter().filter(|(id,o)|
                    p.recovery_ack.as_ref() == Some(*id)
                    || renewal::protects(p, id)
                    || p.recovery_id.as_ref().is_some_and(|r| &hash(o.packet.as_bytes())[..32] == r))
                    .map(|(id,_)| id.clone()).collect();
                // Preserve only authenticated renewal controls, never pending
                // application ciphertext, when a reserved exchange is in flight.
                let pending_controls = renewal::pending_controls(p);
                p.consumed.extend(p.pending.keys().filter(|r| !pending_controls.contains(*r)).cloned());
                p.pending.retain(|r, _| pending_controls.contains(r));
                p.archives.clear();
                p.media_waiting.clear();
                p.outbox.retain(|id,_| controls.contains(id));
                p.hidden_controls = controls;
                p.message_times.clear();
                p.transport_deliveries.clear();
                if !p.personal_notes { contact_index += 1; p.name = format!("{name_prefix} {contact_index}"); }
            }
            Ok(json!({"cleared":true}))
        }
        Request::Offer { production } => {
            // This entrypoint always uses PQ, independent of the legacy UI flag.
            let _ = production;
            if notes::count(s) >= 8 { return Err(VaultError::Capacity); }
            let connection = id()?;
            let (mut p, provider, signer) = new_peer(connection.clone(), "offer")?;
            let kp = reject(KeyPackage::builder().build(CS, &provider, &signer, credential(&signer)))?;
            p.own.data = B64.encode(reject(kp.key_package().tls_serialize_detached())?);
            p.storage = provider.save()?.to_vec();
            let out = summary(&connection, &p)?; s.connections.insert(connection, p); Ok(out)
        }
        Request::Join { bundle } => {
            if notes::count(s) >= 8 { return Err(VaultError::Capacity); }
            let offer: Bundle = parse(&bundle)?; offer.validate()?;
            if offer.role != "offer" || s.connections.contains_key(&offer.connection) || s.retired.contains(&offer.connection) { return Err(VaultError::Rejected); }
            let (mut p, provider, signer) = new_peer(offer.connection.clone(), "answer")?;
            let kp = reject(KeyPackageIn::tls_deserialize_exact(decode(&offer.data)?.as_slice()))?;
            let kp = reject(kp.validate(provider.crypto(), ProtocolVersion::Mls10))?;
            if kp.ciphersuite() != CS || hash(kp.leaf_node().signature_key().as_slice()) != offer.identity { return Err(VaultError::Rejected); }
            let config = MlsGroupCreateConfig::builder().ciphersuite(CS).max_past_epochs(2).use_ratchet_tree_extension(true).build();
            let mut g = reject(MlsGroup::new_with_group_id(&provider, &signer, &config,
                GroupId::from_slice(offer.connection.as_bytes()), credential(&signer)))?;
            let (_, welcome, _) = reject(g.add_members(&provider, &signer, &[kp]))?;
            reject(g.merge_pending_commit(&provider))?;
            p.own.data = B64.encode(reject(welcome.tls_serialize_detached())?);
            p.own.parent = hash(enc(&offer)?.as_bytes()); p.other = Some(offer);
            p.own.validate()?; p.storage = provider.save()?.to_vec();
            let out = summary(&p.own.connection, &p)?; s.connections.insert(p.own.connection.clone(), p); Ok(out)
        }
        Request::Answer { id, bundle } => {
            let answer: Bundle = parse(&bundle)?; answer.validate()?;
            let p = s.connections.get_mut(&id).ok_or(VaultError::Rejected)?;
            if p.own.role != "offer" || answer.role != "answer" || answer.connection != id
                || answer.parent != hash(enc(&p.own)?.as_bytes()) { return Err(VaultError::Rejected); }
            if let Some(other) = &p.other {
                if enc(other)? != enc(&answer)? { return Err(VaultError::Rejected); }
            } else {
                let provider = Provider::load(&p.storage)?;
                let welcome = match reject(MlsMessageIn::tls_deserialize_exact(decode(&answer.data)?.as_slice()))?.extract() {
                    MlsMessageBodyIn::Welcome(w) => w, _ => return Err(VaultError::Rejected),
                };
                let join = MlsGroupJoinConfig::builder().max_past_epochs(2).build();
                reject(reject(StagedWelcome::new_from_welcome(&provider, &join, welcome, None))?.into_group(&provider))?;
                p.other = Some(answer); group(p, &provider)?;
                p.storage.zeroize(); p.storage = provider.save()?.to_vec();
            }
            summary(&id, p)
        }
        Request::Confirm { id, code: supplied } => {
            let p = s.connections.get_mut(&id).ok_or(VaultError::Rejected)?;
            if supplied != code(p)? { return Err(VaultError::Rejected); }
            let provider = Provider::load(&p.storage)?; group(p, &provider)?;
            p.confirmed = true; summary(&id, p)
        }
        Request::Send { id, operation_id, text, created_at, reply_to, one_time, password } => {
            let p = s.connections.get_mut(&id).ok_or(VaultError::Rejected)?; ready(p)?;
            // Protected retries must not expose a fast verifier for either the
            // password OR low-entropy message text. Verify content via the KDF.
            let input = if password.is_some() {
                hash(enc(&("password-retry-v1",created_at,&reply_to,one_time))?.as_bytes())
            } else if one_time {
                hash(enc(&("once-retry-v1",text.as_str(),created_at,&reply_to))?.as_bytes())
            } else {
                hash(enc(&(text.as_str(),created_at,&reply_to))?.as_bytes())
            };
            if let Some(old) = p.outbox.get(&operation_id) {
                if old.input != input { return Err(VaultError::Rejected); }
                if password.is_some() {
                    let saved=p.archives.get(&operation_id).ok_or(VaultError::Rejected)?;
                    let saved=open(&p.archive_key,&archive_aad(&id,&operation_id),saved)?;
                    let message: Message=reject(serde_json::from_slice(&saved))?;
                    if reveal_message(&message,password.as_ref())?["text"]!=text {return Err(VaultError::Rejected);}
                }
                return Ok(json!({"packet":old.packet}));
            }
            if p.personal_notes {
                if p.archives.len() >= HISTORY_LIMIT { return Err(VaultError::Capacity); }
                if serde_json::from_str::<Value>(&text).is_ok_and(|v| v["domain"] == "qyveil-stellar-payment-v1") {
                    return Err(VaultError::Rejected);
                }
            }
             if p.renewal.is_some() || p.recovery_id.is_some() { return Err(VaultError::Rejected); }
            if p.used_ids.contains(&operation_id) || p.archives.len() >= MAX_ITEMS || p.outbox.len() >= MAX_ITEMS || p.used_ids.len() >= 4096 { return Err(VaultError::Capacity); }
            let padding_len = 128 + (u16::from_le_bytes([random_key()?[0], random_key()?[1]]) & 511) as usize;
            let mut padding = vec![0; padding_len]; reject(getrandom::fill(&mut padding))?;
            let mut message = Message { domain: DOMAIN.into(), version: 4, kind: "text".into(), id: operation_id.clone(),
                connection: id.clone(), transcript: binding(p)?, sender: p.own.identity.clone(),
                recipient: p.other.as_ref().ok_or(VaultError::Rejected)?.identity.clone(), text,
                metadata: crate::lab_schema::Metadata { created_at, reply_to }, padding: crate::lab_schema::hex(&padding),
                options: if one_time || password.is_some() {Some(MessageOptions{version:1,one_time,password:None})} else {None} };
            validate_message(&message, p, false)?;
            if let Some(password)=&password {
                let salt=random_key()?;
                let key=password_key(password,&salt[..16])?;
                let body=seal(key.as_ref(),&password_aad(&message)?,message.text.as_bytes())?;
                message.text.zeroize();message.text="Password protected".into();
                message.options.as_mut().ok_or(VaultError::Rejected)?.password=Some(PasswordEnvelope{salt:B64.encode(&salt[..16]),body:B64.encode(body)});
            }
            let plain = Zeroizing::new(enc(&message)?);
            if p.personal_notes { return notes::store(p, &message, input, plain.as_bytes()); }
            let provider = Provider::load(&p.storage)?; let mut g = group(p, &provider)?;
            let signer: SignatureKeyPair = reject(serde_json::from_str(&p.signer))?;
            if signer.signature_scheme() != CS.signature_algorithm()
                || g.own_leaf_node().ok_or(VaultError::Rejected)?.signature_key().as_slice() != signer.to_public_vec() {
                return Err(VaultError::Rejected);
            }
            let wire = reject(reject(g.create_message(&provider, &signer, plain.as_bytes()))?.tls_serialize_detached())?;
            let envelope = Envelope { domain: DOMAIN.into(), version: 3, suite: CS as u16, connection: id.clone(), body: B64.encode(wire) };
            envelope.validate()?; let packet = enc(&envelope)?;
            if packet.len() > 22528 { return Err(VaultError::Capacity); }
            p.storage.zeroize(); p.storage = provider.save()?.to_vec();
            p.archives.insert(operation_id.clone(), seal(&p.archive_key, &archive_aad(&id,&operation_id), plain.as_bytes())?);
            if created_at > 0 { p.message_times.insert(operation_id.clone(), created_at); }
            p.used_ids.insert(operation_id.clone()); p.outbox.insert(operation_id, Outbox { input, packet: packet.clone() });
            renewal::sent(p)?;
            Ok(json!({"packet":packet}))
        }
        Request::UpdateKeys { id, operation_id, reservation } => {
            let p = s.connections.get_mut(&id).ok_or(VaultError::Rejected)?; ready(p)?;
            renewal::check_update(p, &operation_id, reservation.as_deref())?;
            if let Some(old) = p.outbox.get(&operation_id) {
                if old.input != "key-update" { return Err(VaultError::Rejected); }
                return Ok(json!({"packet":old.packet}));
            }
            if !valid_id(&operation_id) || p.recovery_id.is_some() || p.recovery_ack.is_some()
                || !p.pending.is_empty() || p.outbox.len() >= MAX_ITEMS || p.archives.len() >= MAX_ITEMS
                || p.used_ids.contains(&operation_id) || p.used_ids.len() >= 4096 { return Err(VaultError::Rejected); }
            let provider = Provider::load(&p.storage)?; let mut g = group(p,&provider)?;
            let signer: SignatureKeyPair = reject(serde_json::from_str(&p.signer))?;
            // OpenMLS creates fresh leaf/path secrets; no application-defined ratchet.
            let update = reject(g.self_update(&provider,&signer,LeafNodeParameters::default()))?;
            let body = B64.encode(reject(update.into_commit().tls_serialize_detached())?);
            reject(g.merge_pending_commit(&provider))?;
            group(p,&provider)?;
            let envelope = Envelope {domain:DOMAIN.into(),version:3,suite:CS as u16,connection:id.clone(),body};
            envelope.validate()?; let packet = enc(&envelope)?;
            p.recovery_id = Some(hash(packet.as_bytes())[..32].into());
            renewal::committed(p, None);
            p.storage.zeroize(); p.storage = provider.save()?.to_vec();
            let plain = Zeroizing::new(enc(&json!({"kind":"key-update","text":"Key renewal: share this packet, then open the other phone's confirmation. / Schlüsselerneuerung: dieses Paket teilen, dann die Bestätigung des anderen Telefons öffnen."}))?);
            p.archives.insert(operation_id.clone(),seal(&p.archive_key,&archive_aad(&id,&operation_id),plain.as_bytes())?);
            p.used_ids.insert(operation_id.clone());
            if p.renewal.is_some() { p.hidden_controls.insert(operation_id.clone()); }
            p.outbox.insert(operation_id,Outbox{input:"key-update".into(),packet:packet.clone()});
            Ok(json!({"packet":packet}))
        }
        Request::Import { packet, received_at } => {
            if received_at.is_some_and(|time| time == 0 || time > 4_102_444_800_000) { return Err(VaultError::Rejected); }
            let e: Envelope = parse(&packet)?; e.validate()?;
            let p = s.connections.get_mut(&e.connection).ok_or(VaultError::Rejected)?; ready(p)?;
            let receipt = hash(enc(&e)?.as_bytes());
            if p.once_receipts.contains(&receipt) {return Err(VaultError::Rejected);}
            if p.pending.contains_key(&receipt) || p.consumed.contains(&receipt) { return Ok(json!({"id":e.connection,"receipt":receipt,"duplicate":true})); }
            if p.pending.len() >= MAX_ITEMS { return Err(VaultError::Capacity); }
            let result = json!({"id":e.connection,"receipt":receipt,"duplicate":false});
            if let Some(time) = received_at { p.message_times.insert(receipt.clone(), time); }
            p.pending.insert(receipt, e); Ok(result)
        }
        Request::Read { id, receipt, password, automatic } => {
            let p = s.connections.get_mut(&id).ok_or(VaultError::Rejected)?; ready(p)?;
            if control_only { renewal::access(p, control_reservation.as_deref())?; }
            if control_only && !p.pending.contains_key(&receipt) {
                // Retry after a committed control operation is metadata-only.
                // Do not open an archived application message on this path.
                return if p.consumed.contains(&receipt) {
                    Ok(json!({"control_processing_version":1,"processed":false}))
                } else { Err(VaultError::Rejected) };
            }
            let archive_id = p.receipt_ids.get(&receipt).unwrap_or(&receipt);
            if let Some(a) = p.archives.get(archive_id) {
                let plain = open(&p.archive_key, &archive_aad(&id,archive_id), a)?;
                let value:serde_json::Value=reject(serde_json::from_slice(&plain))?;
                if value["kind"]=="key-update" {return Ok(if automatic {json!({"tap_required":true})} else {value});}
                let m:Message=reject(serde_json::from_slice(&plain))?;
                if automatic && (m.kind != "text" || m.options.as_ref().is_some_and(|o|o.one_time || o.password.is_some())) {
                    return Ok(json!({"tap_required":true}));
                }
                let value=reveal_message(&m,password.as_ref())?;
                if value["password_required"]==true {return Ok(value);}
                if value["media_pending"]==true {
                    p.media_waiting.insert(archive_id.clone());
                } else if value["one_time"]==true {
                    let archive_id=archive_id.clone();
                    p.archives.remove(&archive_id);p.outbox.remove(&archive_id);
                    p.message_times.remove(&archive_id);
                }
                return Ok(value);
            }
            if p.archives.len() >= MAX_ITEMS || p.used_ids.len() >= 4096 || p.consumed.len() >= 4096 { return Err(VaultError::Capacity); }
            let e = p.pending.get(&receipt).ok_or(VaultError::Rejected)?;
            let provider = Provider::load(&p.storage)?; let mut g = group(p, &provider)?;
            let wire = reject(MlsMessageIn::tls_deserialize_exact(decode(&e.body)?.as_slice()))?;
            let protocol = reject(wire.try_into_protocol_message())?;
            let message_epoch = protocol.epoch();
            let current_epoch = g.epoch();
            let result = reject(g.process_message(&provider, protocol))?;
            match result.sender() {
                Sender::Member(index) if *index != g.own_leaf_index() => (),
                _ => return Err(VaultError::Rejected),
            }
            let plain = match result.into_content() {
                ProcessedMessageContent::ApplicationMessage(m) => Zeroizing::new(m.into_bytes()),
                ProcessedMessageContent::StagedCommitMessage(commit) => {
                    if automatic { return Ok(json!({"tap_required":true})); }
                    renewal::check_commit(p, control_reservation.as_deref(), current_epoch.as_u64())?;
                     // Never skip another unread packet to advance its epoch.
                     // This is necessary, but NOT sufficient, for automation:
                     // bilateral preparation and send/call coordination are
                     // still required before starting an automatic renewal.
                     if control_only && (p.pending.len() != 1 || !p.media_waiting.is_empty()) {
                         return Err(VaultError::Rejected);
                     }
                    // Concurrent locally initiated commits fail closed; do not silently fork.
                    if p.recovery_id.is_some() || p.archives.len()+2 > MAX_ITEMS
                        || p.outbox.len() >= MAX_ITEMS { return Err(VaultError::Rejected); }
                    reject(g.merge_staged_commit(&provider,*commit))?;
                    group(p,&provider)?; // No added/removed/substituted member identities.
                    let ack_id = self::id()?;
                    let ack = Message {domain:DOMAIN.into(),version:4,kind:"key-update-ack".into(),id:ack_id.clone(),
                        connection:id.clone(),transcript:binding(p)?,sender:p.own.identity.clone(),
                        recipient:p.other.as_ref().ok_or(VaultError::Rejected)?.identity.clone(),
                        text:"Key renewal confirmed / Schlüsselerneuerung bestätigt".into(),
                        metadata:crate::lab_schema::Metadata{created_at:0,reply_to:Some(receipt[..32].into())},
                        padding:"0".repeat(256),options:None};
                    validate_message(&ack,p,false)?;
                    let ack_plain = Zeroizing::new(enc(&ack)?);
                    let signer: SignatureKeyPair = reject(serde_json::from_str(&p.signer))?;
                    let wire = reject(reject(g.create_message(&provider,&signer,ack_plain.as_bytes()))?.tls_serialize_detached())?;
                    let envelope = Envelope{domain:DOMAIN.into(),version:3,suite:CS as u16,connection:id.clone(),body:B64.encode(wire)};
                    envelope.validate()?; let packet = enc(&envelope)?;
                    let notice = Zeroizing::new(enc(&json!({"kind":"key-update","text":"Keys renewed. Share the confirmation packet below. / Schlüssel erneuert. Das Bestätigungspaket unten teilen."}))?);
                    p.archives.insert(receipt.clone(),seal(&p.archive_key,&archive_aad(&id,&receipt),notice.as_bytes())?);
                    p.archives.insert(ack_id.clone(),seal(&p.archive_key,&archive_aad(&id,&ack_id),ack_plain.as_bytes())?);
                    p.outbox.insert(ack_id.clone(),Outbox{input:"key-update-ack".into(),packet});
                    p.used_ids.insert(ack_id.clone()); p.recovery_ack=Some(ack_id.clone());
                    if p.renewal.is_some() {
                        p.hidden_controls.insert(receipt.clone()); p.hidden_controls.insert(ack_id.clone());
                    }
                    renewal::committed(p, Some(ack_id.clone()));
                    p.storage.zeroize(); p.storage=provider.save()?.to_vec();
                    p.pending.remove(&receipt); p.consumed.insert(receipt);
                    return if control_only {
                        Ok(json!({"control_processing_version":1,"processed":true,
                            "control":"commit","ack_id":ack_id}))
                    } else { reject(serde_json::from_str(&notice)) };
                },
                _ => return Err(VaultError::Rejected),
            };
            let message: Message = reject(serde_json::from_slice(&plain))?; validate_message(&message, p, true)?;
             // Check the authenticated kind before password handling, media
             // exposure, one-time consumption or any application-state write.
             if control_only && message.kind != "key-update-ack" {
                 return Err(VaultError::Rejected);
             }
            if automatic && (message.kind != "text" || message.options.as_ref().is_some_and(|o|o.one_time || o.password.is_some())) {
                return Ok(json!({"tap_required":true}));
            }
            let revealed=reveal_message(&message,password.as_ref())?;
            if revealed["password_required"]==true {return Ok(revealed);}
            if message.kind == "key-update-ack" {
                renewal::check_ack(p, control_reservation.as_deref(), current_epoch.as_u64())?;
                if message_epoch != current_epoch || p.recovery_id.is_none()
                    || message.metadata.reply_to != p.recovery_id { return Err(VaultError::Rejected); }
                p.recovery_id = None;
                if p.renewal.is_some() { p.hidden_controls.insert(message.id.clone()); }
                renewal::confirmed(p);
            } else if message_epoch == current_epoch { p.recovery_ack = None; }
            if message.kind == "text" && message_epoch == current_epoch { renewal::received(p)?; }
            if p.used_ids.contains(&message.id) { return Err(VaultError::Rejected); }
            p.storage.zeroize(); p.storage = provider.save()?.to_vec();
            if revealed["one_time"]!=true || revealed["media_pending"]==true {
                p.archives.insert(message.id.clone(), seal(&p.archive_key,&archive_aad(&id,&message.id),&plain)?);
                if revealed["media_pending"]==true { p.media_waiting.insert(message.id.clone()); }
            } else {p.once_receipts.insert(receipt.clone());}
            if let Some(time) = p.message_times.remove(&receipt) {
                p.message_times.insert(message.id.clone(), time);
            }
            p.used_ids.insert(message.id.clone()); p.pending.remove(&receipt);
            p.receipt_ids.insert(receipt.clone(), message.id.clone()); p.consumed.insert(receipt);
            Ok(if control_only {
                json!({"control_processing_version":1,"processed":true,"control":"ack"})
            } else { revealed })
        }
        Request::Resend { id, message } => {
            let p = s.connections.get(&id).ok_or(VaultError::Rejected)?; ready(p)?;
            Ok(json!({"packet":p.outbox.get(&message).ok_or(VaultError::Rejected)?.packet}))
        }
        Request::DeleteMessage { id, message } => {
            let p = s.connections.get_mut(&id).ok_or(VaultError::Rejected)?;
            let media_id = p.receipt_ids.get(&message).unwrap_or(&message).clone();
            p.media_waiting.remove(&media_id);
            if renewal::protects(p, &message) || p.recovery_ack.as_ref() == Some(&message)
                || p.outbox.get(&message).is_some_and(|o|p.recovery_id.as_ref().is_some_and(|r| &hash(o.packet.as_bytes())[..32] == r)) {
                return Err(VaultError::Rejected);
            }
            if p.pending.remove(&message).is_some() {
                if p.consumed.len() >= 4096 { return Err(VaultError::Capacity); }
                p.message_times.remove(&message);
                p.consumed.insert(message);
            } else {
                let archive_id = p.receipt_ids.get(&message).unwrap_or(&message);
                p.archives.remove(archive_id); p.outbox.remove(archive_id);
                p.transport_deliveries.remove(archive_id);
                p.message_times.remove(archive_id);
            }
            Ok(json!({"deleted":true}))
        }
        Request::Retire { id } => {
            if s.retired.len() >= 1024 { return Err(VaultError::Capacity); }
            if s.connections.remove(&id).is_none() { return Err(VaultError::Rejected); }
            s.retired.insert(id); Ok(json!({"retired":true}))
        }
        Request::Rename { id, name } => {
            let name = name.trim();
            if name.is_empty() || name.chars().count() > 60 || name.len() > 240 { return Err(VaultError::Rejected); }
            let p = s.connections.get_mut(&id).ok_or(VaultError::Rejected)?; p.name = name.into(); summary(&id, p)
        }
    }
}

#[cfg(feature = "native")]
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct StoredState { previous: String, state: String }

#[cfg(feature = "native")]
fn saved_row(db: &rusqlite::Connection) -> Result<Option<Vec<u8>>, VaultError> {
    let table: bool = storage(db.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='pq_messages')", [], |r| r.get(0)))?;
    let guard: bool = storage(db.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='pq_initialized')", [], |r| r.get(0)))?;
    let established = guard && storage(db.query_row("SELECT EXISTS(SELECT 1 FROM pq_initialized)", [], |r| r.get::<_,bool>(0)))?;
    let row = if table { storage(db.query_row("SELECT encrypted FROM pq_messages WHERE id=1", [], |r| r.get(0)).optional())? } else { None };
    if established && row.is_none() { return Err(VaultError::Storage); }
    Ok(row)
}
#[cfg(feature = "native")]
fn unpack_saved(key: &[u8], row: &[u8]) -> Result<StoredState, VaultError> {
    let clear = open(key, DOMAIN.as_bytes(), row)?;
    if let Ok(value) = serde_json::from_slice::<StoredState>(&clear) { return Ok(value); }
    // Preserve existing developer data when enabling the native freshness anchor.
    let state: State = reject(serde_json::from_slice(&clear))?;
    if state.version != 3 { return Err(VaultError::Rejected); }
    Ok(StoredState { previous: String::new(), state: reject(String::from_utf8(clear.to_vec()))? })
}
#[cfg(feature = "native")]
impl Drop for StoredState { fn drop(&mut self) { self.state.zeroize(); } }

#[cfg(feature = "native")]
#[uniffi::export]
impl NativeVault {
    pub fn pq_verify_freshness(&self, witness: String, pending: bool) -> Result<String, VaultError> {
        let checkpoint: Value = reject(serde_json::from_str(&self.pq_checkpoint()?))?;
        let current = checkpoint["current"].as_str().ok_or(VaultError::Rejected)?;
        if current != witness && !(pending && checkpoint["previous"].as_str() == Some(witness.as_str())) {
            return Err(VaultError::Storage);
        }
        Ok(current.into())
    }
    /// Native-only witness metadata. Never expose this or an anchor setter to JS.
    pub fn pq_checkpoint(&self) -> Result<String, VaultError> {
        let db = storage(self.database.lock())?;
        match saved_row(&db)? {
            None => enc(&json!({"current":"empty","previous":""})),
            Some(row) => {
                let value = unpack_saved(&self.key, &row)?;
                enc(&json!({"current":hash(&row),"previous":value.previous}))
            }
        }
    }
    pub fn pq_messaging(&self, input: String) -> Result<String, VaultError> {
        let raw = Zeroizing::new(self.pq_messaging_attested(input)?);
        let value = SecretJson(reject(serde_json::from_str(&raw))?);
        value.0["result"].as_str().map(str::to_owned).ok_or(VaultError::Rejected)
    }
    /// Result and exact committed checkpoint are captured in the same SQL operation.
    /// The native owner must finalize that checkpoint, not infer it by rereading.
    pub fn pq_messaging_attested(&self, input: String) -> Result<String, VaultError> {
        let input = Zeroizing::new(input);
        let mut db = storage(self.database.lock())?;
        let tx = storage(db.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let saved = saved_row(&tx)?;
        let previous = saved.as_ref().map(|b| hash(b)).unwrap_or_else(|| "empty".into());
        let state = match saved { Some(b) => Zeroizing::new(unpack_saved(&self.key,&b)?.state.clone()), None => Zeroizing::new(empty_state().into()) };
        let (next, result) = request(&state, &input)?;
        let next = Zeroizing::new(next); let result = Zeroizing::new(result);
        if matches!(parse::<Request>(&input)?, Request::Inspect { .. } | Request::FileStatus {} | Request::ControlStatus {} | Request::RenewalStatus { .. }) {
            // Read-only SQL path: keep even the encrypted row/checkpoint unchanged.
            // The owner still reconciles and finalizes the existing freshness witness.
            return enc(&json!({"result":result.as_str(),"checkpoint":previous,"previous":previous}));
        }
        let wrapped = Zeroizing::new(enc(&StoredState { previous: previous.clone(), state: next.to_string() })?);
        let encrypted = seal(&self.key, DOMAIN.as_bytes(), wrapped.as_bytes())?;
        let checkpoint = hash(&encrypted);
        storage(tx.execute_batch("CREATE TABLE IF NOT EXISTS pq_messages (id INTEGER PRIMARY KEY CHECK(id=1), encrypted BLOB NOT NULL);
            CREATE TABLE IF NOT EXISTS pq_initialized (id INTEGER PRIMARY KEY CHECK(id=1));
            INSERT OR IGNORE INTO pq_initialized VALUES(1);"))?;
        storage(tx.execute("INSERT INTO pq_messages VALUES (1,?1) ON CONFLICT(id) DO UPDATE SET encrypted=excluded.encrypted", [encrypted]))?;
        storage(tx.commit())?;
        enc(&json!({"result":result.as_str(),"checkpoint":checkpoint,"previous":previous}))
    }
}

#[cfg(test)]
#[path = "pq_tests.rs"]
mod tests;
