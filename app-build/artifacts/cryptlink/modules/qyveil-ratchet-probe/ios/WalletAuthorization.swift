// Pure state machine. No custody, signing, secret export or JavaScript
// consumption API. The eventual native signer must reconstruct the intent
// from the transaction it will sign and consume the matching approval once.
struct WalletAuthorizationIntent: Equatable {
    enum Purpose: String { case create, restore, backup, payment, deleteWallet }
    enum Network: String { case testnet, mainnet }
    let purpose: Purpose
    let network: Network
    let digest: String

    init?(purpose: String, network: String, digest: String) {
        guard let p = Purpose(rawValue: purpose), let n = Network(rawValue: network),
              digest.utf8.count == 64,
              digest.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
        else { return nil }
        self.purpose = p; self.network = n; self.digest = digest
    }
}

final class WalletAuthorization {
    enum Session { case locked, normal, panic }
    struct Ticket: Equatable {
        fileprivate let epoch: UInt64
        fileprivate let intent: WalletAuthorizationIntent
        fileprivate let created: Double
    }
    private(set) var session = Session.locked
    private var epoch: UInt64 = 0
    private var pending: Ticket?
    private var approved: Ticket?

    var normalSession: Bool { session == .normal }

    func invalidate() {
        epoch &+= 1
        pending = nil; approved = nil
    }
    func unlock(panic: Bool) {
        invalidate()
        session = panic ? .panic : .normal
    }
    func lock() {
        invalidate()
        session = .locked
    }
    func begin(_ intent: WalletAuthorizationIntent, now: Double) -> Ticket? {
        // Every attempt revokes the previous approval, including a rejected one.
        invalidate()
        guard normalSession, now.isFinite, now >= 0 else { return nil }
        let ticket = Ticket(epoch: epoch, intent: intent, created: now)
        pending = ticket
        return ticket
    }
    private func current(_ ticket: Ticket, now: Double) -> Bool {
        normalSession && epoch == ticket.epoch && now.isFinite &&
            now >= ticket.created && now - ticket.created < 30
    }
    func approveAfterNormalPIN(_ ticket: Ticket, now: Double) -> Bool {
        guard pending == ticket, current(ticket, now: now) else {
            invalidate(); return false
        }
        pending = nil; approved = ticket
        return true
    }
    func consume(_ intent: WalletAuthorizationIntent, now: Double) -> Bool {
        let ticket = approved
        defer { invalidate() }
        guard let ticket, ticket.intent == intent, current(ticket, now: now) else { return false }
        return true
    }
}
