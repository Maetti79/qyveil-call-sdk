// Pure Swift selection policy, independently executable without UIKit/WebRTC.
// Input sessions must already have come from an authenticated pending response.
struct TransportReceiveOption {
    let origin: String
    let session: String
    let peer: String
    let allowedPeer: String
    let enabled: Bool
}

enum TransportReceiveSelection {
    static func indices(hint: String, options: [TransportReceiveOption], limit: Int = 2) -> [Int] {
        guard limit > 0 else { return [] }
        let authorized = options.indices.filter {
            options[$0].enabled && !options[$0].allowedPeer.isEmpty
                && options[$0].peer == options[$0].allowedPeer
        }
        let sorted = authorized.sorted {
            let a = options[$0].session == hint, b = options[$1].session == hint
            if a != b { return a }
            return $0 < $1
        }
        var seen = Set<String>()
        var result: [Int] = []
        for index in sorted {
            let key = options[index].origin + "\n" + options[index].session
            guard seen.insert(key).inserted else { continue }
            result.append(index)
            if result.count == limit { break }
        }
        return result
    }
}
