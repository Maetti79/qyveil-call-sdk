// Pure policy shared by the production native preview and host regressions.
// No persisted plaintext or timer survives close/lock/process restart.
struct QyveilFileExposure {
    private var since: Double?
    private var acknowledged = false
    mutating func sample(visible: Bool, now: Double) -> Bool {
        guard !acknowledged else { return false }
        guard visible, now.isFinite else { since = nil; return false }
        guard let start = since, now >= start else { since = now; return false }
        guard now - start >= 1 else { return false }
        acknowledged = true
        return true
    }
}
