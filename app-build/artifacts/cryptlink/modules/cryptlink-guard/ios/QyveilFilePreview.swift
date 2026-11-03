import UIKit

// Generic formats are deliberately not handed to Quick Look or other apps:
// this bounded text/hex preview never writes plaintext to a temporary file.
// A filename card, preparation, presentation failure or an early close is NOT
// exposure. One second of foreground content display is the completion event.
final class QyveilFilePreview: UIViewController {
    private let body = UITextView()
    private let closeButton = UIButton(type: .system)
    private var exposureTimer: Timer?
    private var exposure = QyveilFileExposure()
    var onQualified: (() -> Bool)?
    var onClose: (() -> Void)?

    init(bytes: Data, name: String, closeLabel: String) {
        super.init(nibName: nil, bundle: nil)
        body.text = String(data: bytes, encoding: .utf8) ?? bytes.map {
            String(format: "%02x", $0)
        }.joined(separator: " ")
        // Empty files still have an explicit, content-level preview.
        if bytes.isEmpty { body.text = "0 bytes" }
        body.accessibilityLabel = name
        closeButton.setTitle(closeLabel, for: .normal)
        modalPresentationStyle = .overFullScreen
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) unavailable") }
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        view.accessibilityViewIsModal = true
        body.isEditable = false; body.isSelectable = false
        body.backgroundColor = .black; body.textColor = .white
        body.font = .monospacedSystemFont(ofSize: 14, weight: .regular)
        view.addSubview(body); view.addSubview(closeButton)
        closeButton.addTarget(self, action: #selector(close), for: .touchUpInside)
    }
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let safe = view.safeAreaInsets
        closeButton.frame = CGRect(x: 16, y: safe.top + 8, width: max(0, view.bounds.width - 32), height: 44)
        body.frame = CGRect(x: 16, y: safe.top + 60, width: max(0, view.bounds.width - 32),
            height: max(0, view.bounds.height - safe.top - safe.bottom - 76))
    }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        let timer = Timer(timeInterval: 0.025, repeats: true) { [weak self] timer in
            guard let self else { timer.invalidate(); return }
            let visible = PrivacySession.safe && self.view.window?.isKeyWindow == true &&
                self.view.window?.windowScene?.activationState == .foregroundActive &&
                self.presentedViewController == nil && !self.isBeingDismissed &&
                !self.body.isHidden && self.body.alpha >= 0.99 &&
                self.body.bounds.width > 0 && self.body.bounds.height > 0
            if self.exposure.sample(visible: visible, now: GuardClock.now) {
                timer.invalidate()
                let callback = self.onQualified; self.onQualified = nil
                if callback?() != true { self.onClose?(); self.revoke() }
            }
        }
        exposureTimer = timer
        RunLoop.main.add(timer, forMode: .common)
    }
    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        exposureTimer?.invalidate(); exposureTimer = nil
        exposure = QyveilFileExposure()
    }
    @objc private func close() {
        let callback = onClose; onClose = nil
        revoke(); callback?()
    }
    func revoke() {
        exposureTimer?.invalidate(); exposureTimer = nil
        onQualified = nil; onClose = nil
        body.text = nil; body.accessibilityLabel = nil
        dismiss(animated: false)
    }
    deinit { exposureTimer?.invalidate() }
}
