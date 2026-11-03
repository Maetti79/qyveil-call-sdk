import UIKit

/// Presentation only. Never reads keys, PINs, messages or wallet data.
/// UIKit work is main-thread-only; overlapping requests converge on the last theme.
final class QyveilAppIcon {
    static let shared = QyveilAppIcon()
    private var observer: NSObjectProtocol?
    private var desiredIcon: String?
    private var changing = false
    private var needsSync = false
    private var completions: [(Error?) -> Void] = []

    func start() {
        DispatchQueue.main.async {
            guard self.observer == nil else { return }
            self.desiredIcon = WalletStyle.isSand ? "QyveilSand" : nil
            self.needsSync = true
            self.observer = NotificationCenter.default.addObserver(
                forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
            ) { [weak self] _ in self?.drain() }
            self.drain()
        }
    }

    func sync(_ theme: String, completion: @escaping (Error?) -> Void) {
        DispatchQueue.main.async {
            self.desiredIcon = theme == "sand" ? "QyveilSand" : nil
            self.completions.append(completion)
            self.needsSync = true
            self.drain()
        }
    }

    private func finish(_ error: Error?) {
        needsSync = false
        let callbacks = completions
        completions.removeAll()
        if let error { NSLog("Qyveil app icon switch failed (%ld)", (error as NSError).code) }
        callbacks.forEach { $0(error) }
    }

    private func drain() {
        let app = UIApplication.shared
        guard needsSync, !changing, app.applicationState == .active else { return }
        if app.alternateIconName == desiredIcon { finish(nil); return }
        guard app.supportsAlternateIcons else {
            finish(NSError(domain: "QyveilAppIcon", code: 1,
                           userInfo: [NSLocalizedDescriptionKey: "Alternate app icons are unavailable."]))
            return
        }
        changing = true
        let target = desiredIcon
        app.setAlternateIconName(target) { error in
            DispatchQueue.main.async {
                self.changing = false
                // Never report an old attempt as the result of a newer selection.
                if target != self.desiredIcon { self.drain(); return }
                self.finish(error)
            }
        }
    }
}
