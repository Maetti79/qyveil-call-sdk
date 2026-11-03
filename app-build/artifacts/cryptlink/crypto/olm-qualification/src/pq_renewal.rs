//! Durable LOCAL exclusion, not remote readiness or an automatic scheduler.
//! The caller must still authenticate both peers and drain all transport paths.
use super::*;

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Phase { Prepared, Committed, Confirmed }

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Reservation {
    operation_id: String,
    epoch: u64,
    phase: Phase,
    ack_id: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Finished { operation_id: String, outcome: String }

#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Traffic { sent: u64, received: u64 }
pub(super) fn sent(p: &mut Peer) -> Result<(), VaultError> {
    if let Some(t) = &mut p.renewal_traffic { t.sent = t.sent.checked_add(1).ok_or(VaultError::Capacity)?; }
    Ok(())
}
pub(super) fn received(p: &mut Peer) -> Result<(), VaultError> {
    if let Some(t) = &mut p.renewal_traffic { t.received = t.received.checked_add(1).ok_or(VaultError::Capacity)?; }
    Ok(())
}

pub(super) fn status(p: &Peer) -> Result<Value, VaultError> {
    let provider = Provider::load(&p.storage)?;
    let g = group(p, &provider)?;
    Ok(json!({
        "renewal_reservation_version":2,
        "traffic":p.renewal_traffic,
        "epoch":g.epoch().as_u64(),
        "role":if p.own.role == "offer" { "initiator" } else { "receiver" },
        "last":p.renewal_finished,
        "reservation":p.renewal.as_ref().map(|r| json!({
            "operation_id":r.operation_id,"epoch":r.epoch,"phase":r.phase,"ack_id":r.ack_id
        }))
    }))
}

fn matching<'a>(p: &'a Peer, operation_id: &str) -> Result<&'a Reservation, VaultError> {
    let r = p.renewal.as_ref().ok_or(VaultError::Rejected)?;
    if !valid_id(operation_id) || r.operation_id != operation_id {
        return Err(VaultError::Rejected);
    }
    Ok(r)
}

pub(super) fn reserve(p: &mut Peer, operation_id: &str) -> Result<Value, VaultError> {
    if !valid_id(operation_id) { return Err(VaultError::Rejected); }
    if p.renewal.is_some() {
        matching(p, operation_id)?;
        return status(p); // Idempotent retry never resets a committed phase.
    }
    if p.renewal_traffic.is_none() || p.used_ids.len() >= 4096 || p.used_ids.contains(operation_id)
        || p.recovery_id.is_some() || p.recovery_ack.is_some()
        || !p.pending.is_empty() || !p.media_waiting.is_empty()
        // "stored" means durable ciphertext, NOT read or application readiness.
        // Missing delivery evidence (e.g. Share) is deliberately not guessed.
        || p.outbox.iter().any(|(id, _)| !p.hidden_controls.contains(id)
            && !p.transport_deliveries.get(id).is_some_and(|d| d.state == "stored"))
    {
        return Err(VaultError::Rejected);
    }
    let provider = Provider::load(&p.storage)?;
    let epoch = group(p, &provider)?.epoch().as_u64();
    p.renewal = Some(Reservation { operation_id: operation_id.into(), epoch, phase: Phase::Prepared, ack_id: None });
    status(p)
}

pub(super) fn access(p: &Peer, supplied: Option<&str>) -> Result<(), VaultError> {
    match (&p.renewal, supplied) {
        (None, None) => Ok(()), // Existing explicit/manual protocol unchanged.
        (Some(r), Some(token)) if r.operation_id == token => Ok(()),
        _ => Err(VaultError::Rejected),
    }
}

pub(super) fn check_update(p: &Peer, operation_id: &str, supplied: Option<&str>) -> Result<(), VaultError> {
    access(p, supplied)?;
    if let Some(r) = &p.renewal {
        if p.own.role != "offer" || r.operation_id != operation_id || r.phase == Phase::Confirmed {
            return Err(VaultError::Rejected);
        }
        let provider = Provider::load(&p.storage)?;
        let epoch = group(p, &provider)?.epoch().as_u64();
        if r.phase == Phase::Prepared && epoch != r.epoch { return Err(VaultError::Rejected); }
        // Only the original persisted packet may be returned after commit.
        if r.phase == Phase::Committed && !p.outbox.get(operation_id).is_some_and(|o| o.input == "key-update") {
            return Err(VaultError::Rejected);
        }
    }
    Ok(())
}

pub(super) fn check_commit(p: &Peer, supplied: Option<&str>, epoch: u64) -> Result<(), VaultError> {
    access(p, supplied)?;
    if let Some(r) = &p.renewal {
        if p.own.role != "answer" || r.phase != Phase::Prepared || epoch != r.epoch {
            return Err(VaultError::Rejected);
        }
    }
    Ok(())
}

pub(super) fn check_ack(p: &Peer, supplied: Option<&str>, epoch: u64) -> Result<(), VaultError> {
    access(p, supplied)?;
    if let Some(r) = &p.renewal {
        if p.own.role != "offer" || r.phase != Phase::Committed || r.epoch.checked_add(1) != Some(epoch) {
            return Err(VaultError::Rejected);
        }
    }
    Ok(())
}

pub(super) fn committed(p: &mut Peer, ack_id: Option<String>) {
    p.renewal_traffic = Some(Traffic::default());
    if let Some(r) = &mut p.renewal { r.phase = Phase::Committed; r.ack_id = ack_id; }
}

pub(super) fn confirmed(p: &mut Peer) {
    if let Some(r) = &mut p.renewal { r.phase = Phase::Confirmed; }
}

pub(super) fn cancel(p: &mut Peer, operation_id: &str) -> Result<Value, VaultError> {
    if p.renewal_finished.as_ref().is_some_and(|r| r.operation_id == operation_id && r.outcome == "cancelled") {
        return status(p);
    }
    let r = matching(p, operation_id)?;
    if r.phase != Phase::Prepared { return Err(VaultError::Rejected); }
    // Reject stale reuse/cancellation after reopening. No wall-clock expiry,
    // snapshot rollback or automatic release of a post-commit reservation.
    p.used_ids.insert(operation_id.into());
    p.renewal = None;
    p.renewal_finished = Some(Finished { operation_id: operation_id.into(), outcome: "cancelled".into() });
    status(p)
}

pub(super) fn complete(p: &mut Peer, operation_id: &str) -> Result<Value, VaultError> {
    if p.renewal_finished.as_ref().is_some_and(|r| r.operation_id == operation_id && r.outcome == "completed") {
        return status(p);
    }
    let r = matching(p, operation_id)?;
    let provider = Provider::load(&p.storage)?;
    let epoch = group(p, &provider)?.epoch().as_u64();
    let finished = if p.own.role == "offer" {
        r.phase == Phase::Confirmed && p.recovery_id.is_none()
    } else {
        r.phase == Phase::Committed && r.ack_id.as_ref().is_some_and(|id|
            p.transport_deliveries.get(id).is_some_and(|d| d.state == "stored"))
    };
    if !finished || r.epoch.checked_add(1) != Some(epoch) { return Err(VaultError::Rejected); }
    p.used_ids.insert(operation_id.into());
    p.renewal = None;
    p.renewal_finished = Some(Finished { operation_id: operation_id.into(), outcome: "completed".into() });
    status(p)
}

pub(super) fn protects(p: &Peer, message: &str) -> bool {
    p.renewal.as_ref().is_some_and(|r|
        r.operation_id == message || r.ack_id.as_deref() == Some(message))
}

// Disposable MLS providers authenticate classification without committing a
// read, returning application text or advancing an inbound secret tree.
pub(super) fn pending_controls(p: &Peer) -> BTreeSet<String> {
    if p.renewal.is_none() { return BTreeSet::new(); }
    p.pending.iter().filter_map(|(receipt, envelope)| {
        let classify = || -> Result<bool, VaultError> {
            let provider = Provider::load(&p.storage)?;
            let mut g = group(p, &provider)?;
            let wire = reject(MlsMessageIn::tls_deserialize_exact(decode(&envelope.body)?.as_slice()))?;
            let processed = reject(g.process_message(&provider, reject(wire.try_into_protocol_message())?))?;
            match processed.sender() {
                Sender::Member(index) if *index != g.own_leaf_index() => (),
                _ => return Err(VaultError::Rejected),
            }
            match processed.into_content() {
                ProcessedMessageContent::StagedCommitMessage(_) => Ok(true),
                ProcessedMessageContent::ApplicationMessage(m) => {
                    let plain = Zeroizing::new(m.into_bytes());
                    let m: Message = reject(serde_json::from_slice(&plain))?;
                    validate_message(&m, p, true)?;
                    Ok(m.kind == "key-update-ack" && m.metadata.reply_to == p.recovery_id
                        && p.recovery_id.is_some())
                }
                _ => Ok(false),
            }
        };
        classify().ok().filter(|control| *control).map(|_| receipt.clone())
    }).collect()
}
