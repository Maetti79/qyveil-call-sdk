import UIKit
import Security

// Native-only surface. No selectable/copy/share/clipboard or React text fields.
// A secure-entry canvas must exist before secret rendering. This relies on
// UIKit implementation details (as Expo's capture prevention does) and needs
// signed-iPhone screenshot/recording qualification, not just source checks.
private final class WalletSecureField: UITextField {
    override var canBecomeFirstResponder: Bool { false }
    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool { false }
}
private final class WalletPrivateInput: UITextField {
    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool { false }
}
// Standard secure single-line entry; UIKit does not guarantee secure multiline text views.
private final class WalletPhraseInput: UITextField {
    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool { false }
    override func buildMenu(with builder: UIMenuBuilder) { builder.remove(menu: .standardEdit); super.buildMenu(with: builder) }
    override func paste(_ sender: Any?) {}
    override func copy(_ sender: Any?) {}
    override func cut(_ sender: Any?) {}
}
final class WalletSecureSurface: UIView {
    let body = UIView()
    private let field = WalletSecureField()
    private weak var canvas: UIView?
    func install() -> Bool {
        if canvas != nil { return protected }
        guard window != nil else { return false }
        field.frame = bounds
        field.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        field.isSecureTextEntry = true
        field.text = " "
        field.backgroundColor = .clear
        addSubview(field)
        field.layoutIfNeeded()
        guard let target = field.subviews.first(where: {
            String(describing: type(of: $0)).hasSuffix("CanvasView")
        }) else { field.removeFromSuperview(); return false }
        canvas = target
        target.isUserInteractionEnabled = true
        body.translatesAutoresizingMaskIntoConstraints = false
        target.addSubview(body)
        NSLayoutConstraint.activate([
            body.leadingAnchor.constraint(equalTo: target.leadingAnchor),
            body.trailingAnchor.constraint(equalTo: target.trailingAnchor),
            body.topAnchor.constraint(equalTo: target.topAnchor),
            body.bottomAnchor.constraint(equalTo: target.bottomAnchor)
        ])
        return protected
    }
    var protected: Bool {
        window != nil && field.isSecureTextEntry && canvas?.superview === field &&
            body.superview === canvas && !UIScreen.screens.contains(where: { $0.isCaptured })
    }
}

protocol WalletNativeFlow: AnyObject {
    var protected: Bool { get }
    func cancel(_ code: String)
}

final class WalletOnboardingController: UIViewController, WalletNativeFlow {
    enum Mode: String { case create, address, backup, restore, delete }
    static let wordCounts: Set<Int> = [12, 15, 18, 21, 24]
    var generate: ((String, @escaping (WalletRecovery.Material?, String?) -> Void) -> Void)?
    var save: ((WalletRecovery.Material, String, @escaping (String?, String?) -> Void) -> Void)?
    var open: ((String, @escaping (String?, [String]?, String?) -> Void) -> Void)?
    // (phrase, normal app PIN, completion(address, error)). Both stay native.
    var restore: ((String, String, @escaping (String?, String?) -> Void) -> Void)?
    var finished: ((String?, String?) -> Void)?
    var admitted: (() -> Bool)?
    private let mode: Mode
    private let network: WalletStorageNetwork
    private let english: Bool
    private let surface = WalletSecureSurface()
    private let stack = UIStackView()
    private let warning = UILabel()
    private var fields: [UITextField] = []
    private var phraseInput: UITextField?
    private var material: WalletRecovery.Material?
    private var address: String?
    private var policy = WalletOnboardingPolicy()
    private var observers: [NSObjectProtocol] = []
    private var timer: Timer?
    private var closed = false
    private var busy = false
    private var deletionAcknowledged = false
    var mayCommitDeletion: Bool {
        mode == .delete && deletionAcknowledged && busy && protected &&
            clock >= started && clock - started < 600
    }
    private var built = false
    private let started = ProcessInfo.processInfo.systemUptime
    var protected: Bool { !closed && surface.protected }
    var mayCommitCreation: Bool {
        mode == .create && protected && policy.stage == .saving && policy.current(now: clock)
    }
    // Ownership is proven cryptographically in the main store; here only gate the live, protected session.
    var mayCommitRestore: Bool {
        mode == .restore && protected && busy && clock >= started && clock - started < 600
    }
    private func text(_ de: String, _ en: String) -> String { english ? en : de }
    private var clock: Double { ProcessInfo.processInfo.systemUptime }

    init(mode: Mode, network: WalletStorageNetwork, english: Bool) {
        self.mode = mode; self.network = network; self.english = english
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
        isModalInPresentation = true
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) unavailable") }
    override func loadView() { view = surface; surface.backgroundColor = WalletStyle.canvas; overrideUserInterfaceStyle = WalletStyle.interfaceStyle }
    override var preferredStatusBarStyle: UIStatusBarStyle { WalletStyle.statusBar }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !closed else { dismiss(animated: false); return }
        guard !built else { return }
        guard surface.install(), admitted?() == true else { cancel("WALLET_CAPTURE_REQUIRED"); return }
        built = true
        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.keyboardDismissMode = .interactive
        surface.body.addSubview(scroll)
        stack.axis = .vertical; stack.spacing = 18
        stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)
        NSLayoutConstraint.activate([
            scroll.leadingAnchor.constraint(equalTo: surface.body.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: surface.body.trailingAnchor),
            scroll.topAnchor.constraint(equalTo: surface.body.safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -24),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 20),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -24),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -48)
        ])
        for event in [UIApplication.willResignActiveNotification, UIApplication.didEnterBackgroundNotification,
                      UIApplication.userDidTakeScreenshotNotification, UIScreen.capturedDidChangeNotification] {
            observers.append(NotificationCenter.default.addObserver(forName: event, object: nil, queue: .main) { [weak self] _ in
                self?.cancel("WALLET_CANCELLED")
            })
        }
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            guard let self else { return }
            if !self.protected || self.admitted?() != true || self.clock < self.started || self.clock - self.started >= 600 {
                self.cancel("WALLET_CANCELLED")
            }
        }
        showPIN()
    }
    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if !closed { cancel("WALLET_CANCELLED") }
    }
    deinit {
        timer?.invalidate()
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        material?.clear()
    }
    private func reset(_ title: String) {
        for field in fields { field.text = nil; field.resignFirstResponder() }
        fields = []
        clearPhrase()
        for item in stack.arrangedSubviews { scrub(item); stack.removeArrangedSubview(item); item.removeFromSuperview() }
        stack.addArrangedSubview(WalletStyle.header("Qyveil · Wallet"))
        stack.addArrangedSubview(WalletStyle.text(network == .mainnet ? "Stellar Mainnet" : "Stellar Testnet", .small))
        stack.addArrangedSubview(WalletStyle.text(title, .title))
        warning.text = nil; warning.numberOfLines = 0; warning.textColor = WalletStyle.destructive
        warning.font = WalletStyle.font(.body); warning.adjustsFontForContentSizeCategory = true
        stack.addArrangedSubview(warning)
    }
    private func label(_ value: String, role: WalletStyle.Role = .body, color: UIColor? = nil) {
        stack.addArrangedSubview(WalletStyle.text(value, role, color: color))
    }
    private func input(_ placeholder: String, pin: Bool = false) -> UITextField {
        let input = WalletPrivateInput()
        input.placeholder = placeholder
        input.accessibilityLabel = placeholder
        input.isSecureTextEntry = true
        input.autocorrectionType = .no; input.spellCheckingType = .no
        input.autocapitalizationType = .none
        input.textContentType = .oneTimeCode
        input.textDragInteraction?.isEnabled = false
        input.keyboardType = pin ? .numberPad : .asciiCapable
        WalletStyle.styleInput(input)
        stack.addArrangedSubview(input); fields.append(input)
        return input
    }
    private func clearPhrase() {
        phraseInput?.text = nil; phraseInput?.resignFirstResponder(); phraseInput = nil
    }
    private func phraseField() -> UITextField {
        let input = WalletPhraseInput()
        input.isSecureTextEntry = true
        input.autocorrectionType = .no; input.spellCheckingType = .no
        input.autocapitalizationType = .none; input.smartQuotesType = .no
        input.smartDashesType = .no; input.smartInsertDeleteType = .no
        input.textContentType = .oneTimeCode; input.keyboardType = .asciiCapable
        input.textDragInteraction?.isEnabled = false
        input.clearsOnBeginEditing = false
        input.placeholder = text("Wörter mit Leerzeichen trennen", "Words separated by spaces")
        input.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 1))
        input.leftViewMode = .always
        input.rightView = UIView(frame: CGRect(x: 0, y: 0, width: 12, height: 1))
        input.rightViewMode = .always
        input.accessibilityLabel = text("Wiederherstellungswörter", "Recovery words")
        WalletStyle.styleInput(input, monospaced: true)
        stack.addArrangedSubview(input); phraseInput = input
        return input
    }
    private func showRestore() {
        reset(text("Wallet wiederherstellen", "Restore wallet"))
        label(text("Englische BIP39-Wörter (12, 15, 18, 21 oder 24). Zusätzliche BIP39-Passphrasen werden nicht unterstützt. Deine App-PIN ist kein Phrasen-Passwort.",
                   "English BIP39 words (12, 15, 18, 21 or 24). Extra BIP39 passphrases are not supported. Your app PIN is not a phrase password."))
        label(text("Die Wiederherstellung beweist nur den Besitz. Eine andere, bereits gespeicherte Wallet wird niemals ersetzt.",
                   "Restoring only proves ownership. An existing, unrelated wallet is never replaced."), role: .small, color: WalletStyle.primary)
        let phrase = phraseField()
        let pin = input(text("App-PIN", "App PIN"), pin: true)
        button(text("Wiederherstellen", "Restore")) { [weak self, weak pin, weak phrase] in
            guard let self, let pin, let phrase, self.check() else { return }
            let words = (phrase.text ?? "").lowercased().split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
            phrase.text = nil
            guard let value = self.readPIN(pin) else { return }
            guard Self.wordCounts.contains(words.split(separator: " ").count) else {
                self.warning.text = self.text("12, 15, 18, 21 oder 24 englische Wörter eingeben.", "Enter 12, 15, 18, 21 or 24 English words.")
                return
            }
            self.busy = true; self.view.endEditing(true)
            self.restore?(words, value) { [weak self] address, error in
                guard let self, !self.closed else { return }
                self.busy = false
                guard let address else { self.error(error); return }
                self.finish(address)
            }
        }
        closeButton()
    }
    private func button(_ title: String, secondary: Bool = false, action: @escaping () -> Void) {
        let button = WalletStyle.makeButton(title, secondary: secondary)
        button.addAction(UIAction { _ in action() }, for: .touchUpInside)
        stack.addArrangedSubview(button)
    }
    private func closeButton() {
        button(text("Abbrechen", "Cancel"), secondary: true) { [weak self] in self?.cancel("WALLET_CANCELLED") }
    }
    private func check() -> Bool { protected && admitted?() == true && !busy }
    private func readPIN(_ field: UITextField) -> String? {
        let pin = field.text ?? ""
        field.text = nil
        guard pin.utf8.count == 8, pin.utf8.allSatisfy({ (48...57).contains($0) }) else {
            warning.text = text("Normale achtstellige App-PIN eingeben.", "Enter your normal eight-digit app PIN.")
            return nil
        }
        return pin
    }
    private func showPIN() {
        guard mode != .address else { cancel("WALLET_REJECTED"); return }
        if mode == .restore { showRestore(); return }
        reset(mode == .create ? text("Wallet anlegen", "Create wallet") :
            mode == .delete ? text("Wallet vom iPhone löschen", "Delete wallet from iPhone") :
            text("Sicherung anzeigen", "Show recovery phrase"))
        label(text("Bestätige diese Aktion erneut mit deiner normalen App-PIN. Keine zusätzliche Wallet-PIN.",
                   "Confirm this action again with your normal app PIN. No separate wallet PIN."))
        if mode == .delete {
            label(text("Die lokale Wallet wird unwiderruflich entfernt. Ohne deine Wiederherstellungswörter verlierst du den Zugriff. Das Stellar-Konto und seine Guthaben werden nicht gelöscht.",
                       "The local wallet will be permanently removed. Without your recovery words you lose access. The Stellar account and its funds are not deleted."))
            button(deletionAcknowledged ? text("✓ Sicherung vorhanden", "✓ Backup available") :
                text("Ich habe meine Wiederherstellungswörter gesichert", "I have backed up my recovery words")) { [weak self] in
                self?.deletionAcknowledged.toggle()
                self?.showPIN()
            }
        }
        let pin = input(text("App-PIN", "App PIN"), pin: true)
        button(text("Weiter", "Continue")) { [weak self, weak pin] in
            guard let self, let pin, self.check(), let value = self.readPIN(pin) else { return }
            guard self.mode != .delete || self.deletionAcknowledged else { self.error("WALLET_REJECTED"); return }
            self.busy = true; self.view.endEditing(true)
            if self.mode == .create {
                self.generate?(value) { [weak self] result, error in
                    guard let self, !self.closed else { return }
                    self.busy = false
                    guard let result else { self.error(error); return }
                    self.material = result
                    guard self.policy.showWords(now: self.clock) else { self.cancel("WALLET_CANCELLED"); return }
                    self.showWords(result.words)
                }
            } else {
                self.open?(value) { [weak self] address, words, error in
                    guard let self, !self.closed else { return }
                    self.busy = false
                    guard let address else { self.error(error); return }
                    if self.mode == .delete { self.finish(address); return }
                    guard let words, Self.wordCounts.contains(words.count) else { self.cancel("WALLET_REJECTED"); return }
                    self.address = address; self.showWords(words)
                }
            }
        }
        closeButton()
    }
    private func showWords(_ words: [String]) {
        guard check(), Self.wordCounts.contains(words.count), mode != .create || words.count == 24 else { cancel("WALLET_CANCELLED"); return }
        reset(text("Deine \(words.count) Wiederherstellungswörter", "Your \(words.count) recovery words"))
        label(text("Auf Papier sichern. Wer diese Wörter kennt, kann die Wallet übernehmen. Nicht fotografieren oder weitergeben.",
                   "Write these on paper. Anyone with these words can take control of the wallet. Do not photograph or share them."))
        for offset in stride(from: 0, to: words.count, by: 2) {
            let row = UIStackView(); row.axis = .horizontal; row.distribution = .fillEqually; row.spacing = 12
            for index in offset..<min(offset + 2, words.count) {
                // Seed words are shown complete; wrap rather than truncate at large text sizes.
                let word = WalletStyle.text("\(index + 1). \(words[index])", .identifier)
                row.addArrangedSubview(word)
            }
            if offset + 1 >= words.count { row.addArrangedSubview(UIView()) }
            stack.addArrangedSubview(row)
        }
        if mode == .create {
            button(text("Aufgeschrieben – Sicherung prüfen", "Written down – verify backup")) { [weak self] in self?.showChallenge() }
            closeButton()
        } else {
            button(text("Schließen", "Close")) { [weak self] in
                guard let self, let address = self.address, self.check() else { return }
                self.finish(address)
            }
        }
    }
    private func showChallenge() {
        guard check(), material != nil else { cancel("WALLET_CANCELLED"); return }
        var indices = Set<Int>()
        while indices.count < 3 {
            var byte: UInt8 = 0
            guard SecRandomCopyBytes(kSecRandomDefault, 1, &byte) == errSecSuccess else { cancel("WALLET_REJECTED"); return }
            // Rejection sampling avoids modulo bias.
            if byte < 240 { indices.insert(Int(byte) % 24) }
        }
        guard policy.ask(indices.sorted(), now: clock) else { cancel("WALLET_CANCELLED"); return }
        reset(text("Sicherung bestätigen", "Confirm backup"))
        label(text("Trage die angefragten Wörter von deiner Sicherung ein. Bestätige danach erneut mit deiner App-PIN.",
                   "Enter the requested words from your backup. Then confirm again with your app PIN."))
        let answers = policy.challenge.map { input(text("Wort \($0 + 1)", "Word \($0 + 1)")) }
        let pin = input(text("App-PIN", "App PIN"), pin: true)
        button(text("Wallet sicher speichern", "Save wallet securely")) { [weak self, weak pin] in
            guard let self, let pin, self.check(), let material = self.material else { return }
            let values = answers.map { $0.text ?? "" }
            for answer in answers { answer.text = nil }
            guard let value = self.readPIN(pin) else { return }
            guard self.policy.verify(values, words: material.words, now: self.clock) else {
                if self.policy.stage == .cancelled { self.cancel("WALLET_REJECTED") }
                else { self.warning.text = self.text("Wörter stimmen nicht. Bitte Sicherung prüfen.", "Words do not match. Check your backup.") }
                return
            }
            self.busy = true; self.view.endEditing(true)
            self.save?(material, value) { [weak self] address, error in
                guard let self, !self.closed else { return }
                self.busy = false
                guard let address, self.policy.complete(now: self.clock) else { self.cancel(error ?? "WALLET_REJECTED"); return }
                self.finish(address)
            }
        }
        closeButton()
    }
    private func error(_ code: String?) {
        if code == "WALLET_EXISTS" { cancel("WALLET_EXISTS"); return }
        if code == "WALLET_NOT_FOUND" { cancel("WALLET_NOT_FOUND"); return }
        if code == "WALLET_RECOVERY_UNAVAILABLE" || code == "WALLET_RECOVERY_MISMATCH" { cancel(code!); return }
        warning.text = text("Aktion abgelehnt. PIN und Geräteschutz prüfen. Keine Wallet zurückgesetzt.",
                            "Action rejected. Check PIN and device protection. No wallet was reset.")
    }
    private func scrub(_ view: UIView) {
        (view as? UILabel)?.text = nil
        (view as? UITextField)?.text = nil
        (view as? UITextView)?.text = nil
        for child in view.subviews { scrub(child) }
    }
    func cancel(_ code: String) { finish(nil, error: code) }
    private func finish(_ address: String?, error: String? = nil) {
        guard !closed else { return }
        closed = true; policy.cancel()
        timer?.invalidate(); timer = nil
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers = []
        view.endEditing(true)
        for field in fields { field.text = nil }
        fields = []
        clearPhrase()
        for item in stack.arrangedSubviews { scrub(item); item.removeFromSuperview() }
        material?.clear(); material = nil; self.address = nil
        let callback = finished
        finished = nil; generate = nil; open = nil; save = nil; restore = nil; admitted = nil
        // Settle even if UIKit defers an interrupted presentation/dismissal.
        // Views are scrubbed first; the only successful result is public.
        callback?(address, error)
        dismiss(animated: false)
    }
}
