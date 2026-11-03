#if canImport(Foundation)
import Foundation
import CoreFoundation
#endif

// A bounded, explicit permission for ONE payment to the accepting contact.
// No arbitrary transaction, issuer, sequence, XDR or memo may be supplied.
struct WalletChatOffer: Equatable {
    let kind: String
    let id: String
    let network: WalletChain
    let source: String
    let destination: String
    let asset: String
    let amount: String
    let expiresAt: Int64
    var memo: String { "QV:" + String(id.prefix(20)) }

    init(fields: [String: Any]) throws {
        guard Set(fields.keys) == Set(["domain", "kind", "id", "network", "source", "destination", "asset", "amount", "expiresAt"]),
              fields["domain"] as? String == "qyveil-stellar-payment-v1",
              let kind = fields["kind"] as? String, ["offer", "accept"].contains(kind),
              let id = fields["id"] as? String, Self.identifier(id),
              let net = fields["network"] as? String, let network = WalletChain(rawValue: net),
              let source = fields["source"] as? String, let destination = fields["destination"] as? String,
              let asset = fields["asset"] as? String, ["XLM", "USDC", "EURC"].contains(asset),
              let amount = fields["amount"] as? String else { throw WalletTransactionError.invalid }
        _ = try WalletTransaction.publicKey(source)
        _ = try WalletTransaction.positiveStroops(amount)
        if kind == "offer" {
            guard destination.isEmpty else { throw WalletTransactionError.invalid }
        } else {
            _ = try WalletTransaction.publicKey(destination)
            guard source != destination else { throw WalletTransactionError.invalid }
        }
        #if canImport(Foundation)
        guard let number = fields["expiresAt"] as? NSNumber,
              CFGetTypeID(number) != CFBooleanGetTypeID(), number.doubleValue == Double(number.int64Value) else {
            throw WalletTransactionError.invalid
        }
        let expires = number.int64Value
        #else
        guard let expires = fields["expiresAt"] as? Int64 else { throw WalletTransactionError.invalid }
        #endif
        guard expires > 0, expires <= 4_102_444_800 else { throw WalletTransactionError.invalid }
        self.kind = kind; self.id = id; self.network = network; self.source = source
        self.destination = destination; self.asset = asset; self.amount = amount; self.expiresAt = expires
    }
    static func identifier(_ value: String) -> Bool {
        value.utf8.count == 32 && value.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
    }
    func matches(_ acceptance: Self) -> Bool {
        kind == "offer" && acceptance.kind == "accept" && id == acceptance.id &&
            network == acceptance.network && source == acceptance.source && asset == acceptance.asset &&
            (try? WalletTransaction.positiveStroops(amount)) == (try? WalletTransaction.positiveStroops(acceptance.amount)) &&
            expiresAt == acceptance.expiresAt
    }
    func permits(_ tx: WalletTransaction, now: Double, started: Double, uptime: Double) -> Bool {
        guard now.isFinite, uptime.isFinite, started.isFinite,
              now < Double(expiresAt), uptime >= started, uptime - started < 300,
              tx.network == network, tx.source == source, tx.asset == asset,
              tx.amount == (try? WalletTransaction.positiveStroops(amount)),
              !tx.trustline, !tx.activate, tx.fee <= 10_000, tx.maxTime <= UInt64(expiresAt),
              case .text(let value) = tx.memo, value == memo else { return false }
        return true
    }
    #if canImport(Foundation)
    static func decode(_ raw: String) throws -> (String, Self) {
        guard raw.utf8.count <= 2048, let data = raw.data(using: .utf8),
              let fields = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              Set(fields.keys) == Set(["connection", "payment"]),
              let connection = fields["connection"] as? String, identifier(connection),
              let payment = fields["payment"] as? [String: Any] else { throw WalletTransactionError.invalid }
        return (connection, try Self(fields: payment))
    }
    func paymentRequest() throws -> WalletPaymentRequest {
        guard kind == "accept" else { throw WalletTransactionError.invalid }
        return try WalletPaymentRequest(fields: ["action": "payment", "network": network.rawValue,
            "source": source, "destination": destination, "asset": asset, "amount": amount,
            "memo": ["type": "text", "value": memo], "activate": false])
    }
    #endif
}
