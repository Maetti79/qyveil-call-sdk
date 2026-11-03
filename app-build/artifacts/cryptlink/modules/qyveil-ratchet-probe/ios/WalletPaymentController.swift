import UIKit
import Security

// A signed envelope is public ledger data, not custody material. Persist BEFORE
// submission; an uncertain POST blocks fresh signing until Horizon reconciliation.
private struct WalletPaymentJournal: Codable {
    let hash: String
    let envelope: String
    let maxTime: UInt64
    var chatID: String? = nil
    var chatBinding: String? = nil
    private static func query(_ request: WalletPaymentRequest) -> [String: Any] { [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "Qyveil.stellar-wallet.pending.v1",
        kSecAttrAccount as String: "\(request.network.rawValue).\(request.source)",
        kSecAttrSynchronizable as String: false
    ] }
    static func load(_ request: WalletPaymentRequest) throws -> Self? {
        var q = query(request); q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data, data.count <= 16384 else { throw WalletStoreError.unavailable }
        let saved = try JSONDecoder().decode(Self.self, from: data)
        guard saved.hash.utf8.count == 64, saved.hash.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              !saved.envelope.isEmpty, saved.envelope.utf8.count <= 8192 else { throw WalletStoreError.invalid }
        if let id = saved.chatID {
            guard WalletChatOffer.identifier(id), let binding = saved.chatBinding, binding.utf8.count == 64,
                  binding.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { throw WalletStoreError.invalid }
        }
        return saved
    }
    func save(_ request: WalletPaymentRequest) throws {
        guard try Self.load(request) == nil else { throw WalletStoreError.denied }
        var q = Self.query(request)
        q[kSecValueData as String] = try JSONEncoder().encode(self)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
        guard SecItemAdd(q as CFDictionary, nil) == errSecSuccess,
              try Self.load(request)?.hash == hash else { throw WalletStoreError.unavailable }
    }
    func remove(_ request: WalletPaymentRequest) throws {
        guard try Self.load(request)?.hash == hash,
              SecItemDelete(Self.query(request) as CFDictionary) == errSecSuccess else { throw WalletStoreError.unavailable }
    }
}

// Do not follow redirects from the selected fixed Horizon origin.
private final class WalletHorizonDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

final class WalletPaymentController: UIViewController {
    var admitted: (() -> Bool)?
    var sign: ((WalletTransaction, String, @escaping (WalletSignedPayment?, String?) -> Void) -> Void)?
    var finished: ((String?, String?) -> Void)?
    var offerExpiry: UInt64?
    var autoApproved = false
    var chatID: String?
    private let request: WalletPaymentRequest
    private let english: Bool
    private let surface = WalletSecureSurface()
    private let stack = UIStackView()
    private let pin = UITextField()
    private let status = UILabel()
    private var transaction: WalletTransaction?
    private var observers: [NSObjectProtocol] = []
    private var closed = false
    private var busy = false
    private var prepared = false
    private var task: URLSessionDataTask?
    private let horizonDelegate = WalletHorizonDelegate()
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 20; config.timeoutIntervalForResource = 25
        config.httpCookieStorage = nil; config.urlCache = nil
        return URLSession(configuration: config, delegate: horizonDelegate, delegateQueue: nil)
    }()
    var protected: Bool { !closed && surface.protected }
    private var current: Bool { protected && admitted?() == true }
    private var origin: String { request.network == .mainnet ? "https://horizon.stellar.org" : "https://horizon-testnet.stellar.org" }
    private func text(_ de: String, _ en: String) -> String { english ? en : de }

    init(request: WalletPaymentRequest, english: Bool) {
        self.request = request; self.english = english
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen; isModalInPresentation = true
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) unavailable") }
    override func loadView() { view = surface; surface.backgroundColor = WalletStyle.canvas; overrideUserInterfaceStyle = WalletStyle.interfaceStyle }
    override var preferredStatusBarStyle: UIStatusBarStyle { WalletStyle.statusBar }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !prepared else { return }; prepared = true
        guard surface.install(), current else { cancel("WALLET_CAPTURE_REQUIRED"); return }
        let scroll = UIScrollView(); scroll.translatesAutoresizingMaskIntoConstraints = false
        surface.body.addSubview(scroll)
        NSLayoutConstraint.activate([
            scroll.leadingAnchor.constraint(equalTo: surface.body.safeAreaLayoutGuide.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: surface.body.safeAreaLayoutGuide.trailingAnchor),
            scroll.topAnchor.constraint(equalTo: surface.body.safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: surface.body.safeAreaLayoutGuide.bottomAnchor)
        ])
        stack.axis = .vertical; stack.spacing = 16; stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -24),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 24),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -24),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -48)
        ])
        for name in [UIApplication.willResignActiveNotification, UIApplication.protectedDataWillBecomeUnavailableNotification,
                     UIScreen.capturedDidChangeNotification] {
            observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                self?.cancel("WALLET_CANCELLED")
            })
        }
        stack.addArrangedSubview(WalletStyle.header("Qyveil · Wallet"))
        status.numberOfLines = 0; status.textColor = WalletStyle.foreground; status.font = WalletStyle.font(.body)
        status.adjustsFontForContentSizeCategory = true
        stack.addArrangedSubview(status)
        status.text = text("Transaktion wird geprüft …", "Checking transaction …")
        prepare()
    }
    deinit {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        task?.cancel(); session.invalidateAndCancel()
    }
    func cancel(_ code: String) { finish(nil, code) }
    private func finish(_ result: String?, _ code: String?) {
        guard !closed else { return }; closed = true
        pin.text = nil; pin.resignFirstResponder(); task?.cancel()
        let callback = finished; finished = nil; sign = nil; admitted = nil
        dismiss(animated: false) { callback?(result, code) }
    }
    private func fetch(_ path: String, body: String? = nil,
                       completion: @escaping (Int, [String: Any]?) -> Void) {
        guard current, let url = URL(string: origin + path) else { cancel("WALLET_CANCELLED"); return }
        var query = URLRequest(url: url); query.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            query.httpMethod = "POST"
            query.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
            query.httpBody = Data(body.utf8)
        }
        task = session.dataTask(with: query) { [weak self] data, response, _ in
            let fields = data.flatMap { bytes -> [String: Any]? in
                guard bytes.count <= 1048576 else { return nil }
                return (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any]
            }
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            DispatchQueue.main.async {
                guard let self, self.current else { self?.cancel("WALLET_CANCELLED"); return }
                completion(code, fields)
            }
        }
        task?.resume()
    }
    private func prepare() {
        do {
            if let id = chatID, let result = try WalletChatResultStore.load(request, id: id), result.status != "pending" {
                finish(result.raw, nil); return
            }
            if let pending = try WalletPaymentJournal.load(request) {
                fetch("/transactions/\(pending.hash)") { [weak self] code, fields in
                    guard let self else { return }
                    if code == 200, fields?["hash"] as? String == pending.hash,
                       fields?["successful"] is Bool {
                        do {
                            let state = fields?["successful"] as? Bool == true ? "confirmed" : "failed"
                            try WalletChatResultStore.save(self.request, id: pending.chatID, hash: pending.hash, status: state, binding: pending.chatBinding)
                            try pending.remove(self.request)
                            if self.chatID != nil && self.chatID == pending.chatID {
                                self.finish(try WalletChatResultStore.raw(self.request, hash: pending.hash, status: state), nil)
                            } else { self.prepare() }
                        }
                        catch { self.cancel("WALLET_REJECTED") }
                    } else if code == 404 {
                        // Local wall clock is not sufficient to release an unknown
                        // transaction: require a later closed ledger from Horizon.
                        self.fetch("/ledgers?order=desc&limit=1") { [weak self] ledgerCode, fields in
                            guard let self else { return }
                            let records = (fields?["_embedded"] as? [String: Any])?["records"] as? [[String: Any]]
                            let date = (records?.first?["closed_at"] as? String).flatMap { ISO8601DateFormatter().date(from: $0) }
                            guard ledgerCode == 200, let date, date.timeIntervalSince1970 > Double(pending.maxTime) else {
                                self.cancel("WALLET_PAYMENT_PENDING"); return
                            }
                            // Recheck after the ledger observation to avoid a
                            // lookup/indexing race at the original GET.
                            self.fetch("/transactions/\(pending.hash)") { [weak self] code, fields in
                                guard let self else { return }
                                guard code == 404 || (code == 200 && fields?["hash"] as? String == pending.hash &&
                                    fields?["successful"] is Bool) else { self.cancel("WALLET_PAYMENT_PENDING"); return }
                                do {
                                    let state = code == 200 && fields?["successful"] as? Bool == true ? "confirmed" : "failed"
                                    try WalletChatResultStore.save(self.request, id: pending.chatID, hash: pending.hash, status: state, binding: pending.chatBinding)
                                    try pending.remove(self.request)
                                    if self.chatID != nil && self.chatID == pending.chatID {
                                        self.finish(try WalletChatResultStore.raw(self.request, hash: pending.hash, status: state), nil)
                                    } else { self.prepare() }
                                }
                                catch { self.cancel("WALLET_REJECTED") }
                            }
                        }
                    } else { self.cancel("WALLET_PAYMENT_PENDING") }
                }
                return
            }
            if let id = chatID, let result = try WalletChatResultStore.load(request, id: id) {
                // An uncertain result without its journal is NOT permission to
                // construct a fresh transaction for the same request.
                finish(result.raw, nil); return
            }
        } catch { cancel("WALLET_REJECTED"); return }
        fetch("/accounts/\(request.source)") { [weak self] code, account in
            guard let self else { return }
            guard code == 200, account?["account_id"] as? String == self.request.source,
                  let value = account?["sequence"] as? String, let sequence = Int64(value),
                  sequence >= 0, sequence < Int64.max else { self.cancel("WALLET_PAYMENT_ACCOUNT"); return }
            self.fetch("/ledgers?order=desc&limit=1") { [weak self] code, fields in
                guard let self else { return }
                let records = (fields?["_embedded"] as? [String: Any])?["records"] as? [[String: Any]]
                let fee = records?.first?["base_fee_in_stroops"] as? NSNumber
                guard code == 200, let fee, (100...10000).contains(fee.intValue),
                      fee.doubleValue == Double(fee.intValue) else { self.cancel("WALLET_PAYMENT_NETWORK"); return }
                do {
                    let now = UInt64(Date().timeIntervalSince1970)
                    let expiry = min(now + 120, self.offerExpiry ?? (now + 120))
                    guard expiry > now else { self.cancel("WALLET_PAYMENT_STALE"); return }
                    let tx = try WalletTransaction(network: self.request.network, source: self.request.source,
                        destination: self.request.destination, asset: self.request.asset, amount: self.request.amount,
                        nextSequence: sequence + 1, fee: UInt32(fee.intValue), maxTime: expiry, now: now,
                        memo: self.request.memo, activate: self.request.activate, trustline: self.request.trustline)
                    self.transaction = tx
                    if self.autoApproved { self.confirm() } else { self.review(tx) }
                } catch { self.cancel("WALLET_REJECTED") }
            }
        }
    }
    private func label(_ value: String, _ role: WalletStyle.Role = .body) {
        stack.addArrangedSubview(WalletStyle.text(value, role))
    }
    // Critical approval identifiers: full value, character-wrapped, never abbreviated.
    private func identifier(_ caption: String, _ value: String) {
        stack.addArrangedSubview(WalletStyle.field(caption, value))
    }
    private func button(_ title: String, secondary: Bool = false, action: Selector) {
        let button = WalletStyle.makeButton(title, secondary: secondary)
        button.addTarget(self, action: action, for: .touchUpInside); stack.addArrangedSubview(button)
    }
    private func review(_ tx: WalletTransaction) {
        guard current else { cancel("WALLET_CANCELLED"); return }
        status.text = request.network == .mainnet ? "Stellar Mainnet" : "Stellar Testnet"
        label(request.trustline ? "Trustline · \(request.asset)" : "\(request.amount) \(request.asset)", .title)
        identifier(text("Von: ", "From: "), request.source)
        if !request.trustline { identifier(text("An: ", "To: "), request.destination) }
        if request.asset != "XLM", let issuer = try? request.network.issuer(request.asset) {
            identifier(text("Emittent: ", "Issuer: "), issuer)
        }
        if request.trustline { label(text("Zusätzliche Reserve: normalerweise 0,5 XLM", "Additional reserve: normally 0.5 XLM")) }
        if request.activate { label(text("Empfängerkonto aktivieren", "Activate recipient account")) }
        switch request.memo {
        case .none: break
        case .text(let value): identifier("Memo: ", value)
        case .id(let value): identifier("Memo ID: ", "\(value)")
        }
        label(text("Gebühr: ", "Fee: ") + "\(tx.fee) stroops", .small)
        pin.isSecureTextEntry = true; pin.keyboardType = .numberPad; pin.textContentType = .none
        pin.placeholder = text("App-PIN", "App PIN")
        WalletStyle.styleInput(pin)
        let reveal = WalletStyle.revealButton(text("PIN anzeigen", "Show PIN"))
        reveal.addTarget(self, action: #selector(togglePIN), for: .touchUpInside)
        pin.rightView = reveal; pin.rightViewMode = .always
        pin.accessibilityLabel = text("App-PIN", "App PIN"); stack.addArrangedSubview(pin)
        button(text("Bestätigen", "Confirm"), action: #selector(confirm))
        button(text("Abbrechen", "Cancel"), secondary: true, action: #selector(close))
    }
    @objc private func close() { cancel("WALLET_CANCELLED") }
    @objc private func togglePIN(_ sender: UIButton) {
        guard current, !busy else { return }
        pin.isSecureTextEntry.toggle()
        sender.setImage(UIImage(systemName: pin.isSecureTextEntry ? "eye" : "eye.slash"), for: .normal)
        sender.accessibilityLabel = pin.isSecureTextEntry ? text("PIN anzeigen", "Show PIN") : text("PIN verbergen", "Hide PIN")
    }
    @objc private func confirm() {
        guard !busy, current, let tx = transaction, let sign else { return }
        let value = pin.text ?? ""
        guard autoApproved || (value.utf8.count == 8 && value.utf8.allSatisfy({ (48...57).contains($0) })) else { return }
        pin.text = nil; pin.resignFirstResponder(); busy = true
        sign(tx, value) { [weak self] signed, code in
            guard let self, self.current else { return }
            guard let signed, code == nil else { self.cancel(code ?? "WALLET_REJECTED"); return }
            let binding: String?
            do { binding = self.chatID != nil ? try WalletChatResultStore.binding(self.request) : nil }
            catch { self.cancel("WALLET_REJECTED"); return }
            let journal = WalletPaymentJournal(hash: signed.hash, envelope: signed.envelope, maxTime: tx.maxTime,
                chatID: self.chatID, chatBinding: binding)
            do {
                try journal.save(self.request)
                try WalletChatResultStore.save(self.request, id: self.chatID, hash: signed.hash, status: "pending")
            }
            catch { self.cancel("WALLET_REJECTED"); return }
            let allowed = CharacterSet.alphanumerics
            guard let encoded = signed.envelope.addingPercentEncoding(withAllowedCharacters: allowed) else {
                self.cancel("WALLET_PAYMENT_PENDING"); return
            }
            self.status.text = self.text("Wird gesendet …", "Submitting …")
            self.fetch("/transactions", body: "tx=\(encoded)") { [weak self] _, _ in
                guard let self else { return }
                self.fetch("/transactions/\(signed.hash)") { [weak self] code, fields in
                    guard let self else { return }
                    var state = "pending"
                    if code == 200, fields?["hash"] as? String == signed.hash,
                       let success = fields?["successful"] as? Bool {
                        state = success ? "confirmed" : "failed"
                        do {
                            try WalletChatResultStore.save(self.request, id: self.chatID, hash: signed.hash, status: state)
                            try journal.remove(self.request)
                        }
                        catch { self.cancel("WALLET_PAYMENT_PENDING"); return }
                    }
                    let result: [String: String] = ["status": state, "hash": signed.hash,
                        "network": self.request.network.rawValue, "source": self.request.source]
                    guard let data = try? JSONSerialization.data(withJSONObject: result),
                          let raw = String(data: data, encoding: .utf8) else { self.cancel("WALLET_REJECTED"); return }
                    self.finish(raw, nil)
                }
            }
        }
    }
}
