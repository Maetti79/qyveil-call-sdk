import UIKit

// Preapprove the exact public offer, never a caller-supplied digest. PIN input
// and custody opening remain native, as with ordinary wallet transfers.
final class WalletChatOfferController: UIViewController {
    var admitted: (() -> Bool)?
    var approve: ((String, @escaping (String?) -> Void) -> Void)?
    var finished: ((String?) -> Void)?
    private let offer: WalletChatOffer
    private let english: Bool
    private let surface = WalletSecureSurface()
    private let pin = UITextField()
    private var observers: [NSObjectProtocol] = []
    private var closed = false
    private var prepared = false
    private var busy = false
    var protected: Bool { !closed && surface.protected && admitted?() == true }
    init(offer: WalletChatOffer, english: Bool) {
        self.offer = offer; self.english = english
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen; isModalInPresentation = true
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) unavailable") }
    private func text(_ de: String, _ en: String) -> String { english ? en : de }
    override func loadView() { view = surface; surface.backgroundColor = WalletStyle.canvas; overrideUserInterfaceStyle = WalletStyle.interfaceStyle }
    override var preferredStatusBarStyle: UIStatusBarStyle { WalletStyle.statusBar }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !prepared else { return }; prepared = true
        guard surface.install(), protected else { cancel("WALLET_CAPTURE_REQUIRED"); return }
        let scroll = UIScrollView(); scroll.translatesAutoresizingMaskIntoConstraints = false
        surface.body.addSubview(scroll)
        NSLayoutConstraint.activate([
            scroll.leadingAnchor.constraint(equalTo: surface.body.safeAreaLayoutGuide.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: surface.body.safeAreaLayoutGuide.trailingAnchor),
            scroll.topAnchor.constraint(equalTo: surface.body.safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: surface.body.safeAreaLayoutGuide.bottomAnchor)
        ])
        let stack = UIStackView(); stack.axis = .vertical; stack.spacing = 16; stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -24),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 24),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -24),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -48)
        ])
        stack.addArrangedSubview(WalletStyle.header("Qyveil · Wallet"))
        stack.addArrangedSubview(WalletStyle.text(offer.network == .mainnet ? "Stellar Mainnet" : "Stellar Testnet", .small))
        stack.addArrangedSubview(WalletStyle.text(text("Zahlung anbieten", "Offer payment"), .title))
        stack.addArrangedSubview(WalletStyle.text("\(offer.amount) \(offer.asset)", .label))
        // Full source address, character-wrapped; never abbreviated on approval.
        stack.addArrangedSubview(WalletStyle.field(text("Von: ", "From: "), offer.source))
        for value in [text("Einmalig · 5 Minuten · max. Gebühr 0,001 XLM", "Single use · 5 minutes · max fee 0.001 XLM"),
                      text("Die Empfangsadresse wird von deinem Kontakt beim Annehmen festgelegt. Danach wird automatisch bezahlt.",
                           "Your contact sets the receiving address on acceptance. Payment then proceeds automatically.")] {
            stack.addArrangedSubview(WalletStyle.text(value, .body))
        }
        pin.isSecureTextEntry = true; pin.keyboardType = .numberPad; pin.textContentType = .none
        pin.placeholder = text("App-PIN", "App PIN"); pin.accessibilityLabel = pin.placeholder
        WalletStyle.styleInput(pin)
        let eye = WalletStyle.revealButton(text("PIN anzeigen", "Show PIN"))
        eye.addTarget(self, action: #selector(reveal), for: .touchUpInside)
        pin.rightView = eye; pin.rightViewMode = .always; stack.addArrangedSubview(pin)
        for (title, action, secondary) in [(text("Freigeben & senden", "Approve & send"), #selector(confirm), false),
                                           (text("Abbrechen", "Cancel"), #selector(close), true)] {
            let button = WalletStyle.makeButton(title, secondary: secondary)
            button.addTarget(self, action: action, for: .touchUpInside); stack.addArrangedSubview(button)
        }
        for name in [UIApplication.willResignActiveNotification, UIApplication.protectedDataWillBecomeUnavailableNotification,
                     UIScreen.capturedDidChangeNotification] {
            observers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                self?.cancel("WALLET_CANCELLED")
            })
        }
    }
    deinit { for observer in observers { NotificationCenter.default.removeObserver(observer) } }
    @objc private func reveal(_ sender: UIButton) {
        guard protected, !busy else { return }; pin.isSecureTextEntry.toggle()
        sender.setImage(UIImage(systemName: pin.isSecureTextEntry ? "eye" : "eye.slash"), for: .normal)
        sender.accessibilityLabel = pin.isSecureTextEntry ? text("PIN anzeigen", "Show PIN") : text("PIN verbergen", "Hide PIN")
    }
    @objc private func confirm() {
        guard protected, !busy, let approve, let value = pin.text, value.utf8.count == 8,
              value.utf8.allSatisfy({ (48...57).contains($0) }) else { return }
        pin.text = nil; pin.resignFirstResponder(); busy = true
        approve(value) { [weak self] code in self?.cancel(code) }
    }
    @objc private func close() { cancel("WALLET_CANCELLED") }
    func cancel(_ code: String?) {
        guard !closed else { return }; closed = true
        pin.text = nil; pin.resignFirstResponder()
        let callback = finished; finished = nil; approve = nil; admitted = nil
        dismiss(animated: false) { callback?(code) }
    }
}
