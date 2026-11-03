#if canImport(Foundation)
import Foundation
import CoreFoundation
#endif

// Public operation intent, never caller-supplied XDR, digest, fee or sequence.
// All signing bytes are rebuilt by WalletTransaction after native Horizon reads.
struct WalletPaymentRequest {
    let network: WalletChain
    let source: String
    let destination: String
    let asset: String
    let amount: String
    let memo: WalletTransaction.Memo
    let activate: Bool
    let trustline: Bool

    #if canImport(Foundation)
    init(_ raw: String) throws {
        guard raw.utf8.count <= 2048, let data = raw.data(using: .utf8),
              let fields = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw WalletTransactionError.invalid }
        try self.init(fields: fields)
    }
    #endif
    private static func boolean(_ value: Any?) -> Bool? {
        #if canImport(Foundation)
        guard let value = value as? NSNumber, CFGetTypeID(value) == CFBooleanGetTypeID() else { return nil }
        return value.boolValue
        #else
        guard let value, type(of: value) == Bool.self else { return nil }
        return value as? Bool
        #endif
    }
    init(fields: [String: Any]) throws {
        guard let network = fields["network"] as? String, let chain = WalletChain(rawValue: network),
              let source = fields["source"] as? String,
              let asset = fields["asset"] as? String, ["XLM", "USDC", "EURC"].contains(asset),
              let action = fields["action"] as? String else { throw WalletTransactionError.invalid }
        _ = try WalletTransaction.publicKey(source)
        self.network = chain; self.source = source; self.asset = asset
        if action == "trustline" {
            guard fields.keys.count == 4, Set(fields.keys) == Set(["action", "network", "source", "asset"]),
                  asset != "XLM" else { throw WalletTransactionError.invalid }
            destination = source; amount = "0"; memo = .none; activate = false; trustline = true
        } else {
            guard action == "payment",
                  Set(fields.keys) == Set(["action", "network", "source", "destination", "asset", "amount", "memo", "activate"]),
                  let destination = fields["destination"] as? String,
                  let amount = fields["amount"] as? String,
                  let activation = Self.boolean(fields["activate"]),
                  let memo = fields["memo"] as? [String: Any],
                  let type = memo["type"] as? String else { throw WalletTransactionError.invalid }
            _ = try WalletTransaction.publicKey(destination)
            _ = try WalletTransaction.positiveStroops(amount)
            guard source != destination else { throw WalletTransactionError.invalid }
            let decodedMemo: WalletTransaction.Memo
            if type == "none" {
                guard Set(memo.keys) == Set(["type"]) else { throw WalletTransactionError.invalid }
                decodedMemo = .none
            } else {
                guard Set(memo.keys) == Set(["type", "value"]), let value = memo["value"] as? String else {
                    throw WalletTransactionError.invalid
                }
                if type == "text", value.utf8.count <= 28 { decodedMemo = .text(value) }
                else if type == "id", !value.isEmpty, value.utf8.count <= 20,
                        value.utf8.allSatisfy({ (48...57).contains($0) }), UInt64(value) != nil { decodedMemo = .id(value) }
                else { throw WalletTransactionError.invalid }
            }
            guard !activation || asset == "XLM" else { throw WalletTransactionError.invalid }
            self.destination = destination; self.amount = amount; self.memo = decodedMemo
            activate = activation; trustline = false
        }
    }
}
