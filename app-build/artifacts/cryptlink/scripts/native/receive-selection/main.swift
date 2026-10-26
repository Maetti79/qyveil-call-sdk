func option(_ session: String, _ peer: String = "peer", _ allowed: String = "peer",
            _ enabled: Bool = true, _ origin: String = "https://transport.example") -> TransportReceiveOption {
    TransportReceiveOption(origin: origin, session: session, peer: peer, allowedPeer: allowed, enabled: enabled)
}
let contacts = [option("first"), option("second"), option("third"), option("hint")]
precondition(TransportReceiveSelection.indices(hint: "hint", options: contacts) == [3, 0],
             "The fourth contact's hinted session must take the first slot.")
precondition(TransportReceiveSelection.indices(hint: "missing", options: contacts) == [0, 1])
precondition(TransportReceiveSelection.indices(hint: "hint", options: [
    option("hint", "stranger"), option("first"), option("hint")
]) == [2, 1], "A push hint cannot authorize the wrong peer.")
precondition(TransportReceiveSelection.indices(hint: "hint", options: [
    option("hint", "peer", "peer", false), option("first"), option("second")
]) == [1, 2], "Disabled contacts cannot claim the hinted slot.")
precondition(TransportReceiveSelection.indices(hint: "hint", options: [
    option("hint"), option("hint"), option("second")
]) == [0, 2], "One session cannot consume both slots.")
precondition(TransportReceiveSelection.indices(hint: "hint", options: [
    option("first"), option("hint", "peer", "peer", true, "https://other.example")
]) == [1, 0], "A hint on another configured origin still takes priority.")
precondition(TransportReceiveSelection.indices(hint: "hint", options: []) == [])
precondition(TransportReceiveSelection.indices(hint: "hint", options: contacts, limit: 0) == [])
precondition(TransportReceiveSelection.indices(hint: "hint", options: contacts, limit: 1) == [3])
print("PASS: actual Swift selection policy: hinted session across multiple contacts/origins, authorization, disabled peers, deduplication, empty/missing hints and slot bounds. No iOS runtime claim.")
