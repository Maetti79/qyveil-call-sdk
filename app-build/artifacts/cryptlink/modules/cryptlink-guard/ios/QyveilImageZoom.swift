import UIKit

// Owned by the existing reader: its deadline and conceal path revoke this view.
final class QyveilImageZoom: UIViewController, UIScrollViewDelegate {
    private let scroll = UIScrollView()
    private let picture = UIImageView()
    private let closeButton = UIButton(type: .system)
    private var lastSize = CGSize.zero
    private var exposureTimer: Timer?
    var onQualified: (() -> Bool)?
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        exposureTimer?.invalidate()
        var since: TimeInterval?
        let timer = Timer(timeInterval: 0.025, repeats: true) { [weak self] timer in
            guard let self, PrivacySession.safe, self.view.window != nil,
                  self.presentedViewController == nil else { timer.invalidate(); return }
            let visible = self.picture.convert(self.picture.bounds, to: self.view).intersection(self.scroll.frame)
            guard !visible.isNull, visible.width > 0, visible.height > 0 else { since = nil; return }
            if since == nil { since = GuardClock.now }
            if GuardClock.now - (since ?? GuardClock.now) >= 1 {
                timer.invalidate()
                let callback = self.onQualified; self.onQualified = nil
                _ = callback?()
            }
        }
        exposureTimer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    init(image: UIImage, closeLabel: String) {
        super.init(nibName: nil, bundle: nil)
        picture.image = image
        closeButton.accessibilityLabel = closeLabel
        closeButton.setTitle(closeLabel, for: .normal)
        modalPresentationStyle = .overFullScreen
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) unavailable") }
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        view.accessibilityViewIsModal = true
        scroll.delegate = self
        scroll.minimumZoomScale = 1; scroll.maximumZoomScale = 6
        picture.contentMode = .scaleAspectFit
        scroll.addSubview(picture); view.addSubview(scroll)
        closeButton.setImage(UIImage(systemName: "xmark"), for: .normal)
        closeButton.tintColor = .white
        closeButton.backgroundColor = UIColor(white: 0.15, alpha: 1)
        closeButton.layer.cornerRadius = 12
        closeButton.titleLabel?.font = .systemFont(ofSize: 16, weight: .semibold)
        closeButton.titleLabel?.adjustsFontSizeToFitWidth = true
        closeButton.addTarget(self, action: #selector(close), for: .touchUpInside)
        view.addSubview(closeButton)
        let doubleTap = UITapGestureRecognizer(target: self, action: #selector(resetZoom))
        doubleTap.numberOfTapsRequired = 2; scroll.addGestureRecognizer(doubleTap)
    }
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let safe = view.safeAreaInsets
        closeButton.frame = CGRect(x: view.bounds.width - safe.right - 172, y: safe.top, width: 160, height: 44)
        scroll.frame = CGRect(x: safe.left, y: safe.top + 48,
            width: max(0, view.bounds.width - safe.left - safe.right),
            height: max(0, view.bounds.height - safe.top - safe.bottom - 48))
        if lastSize != scroll.bounds.size {
            lastSize = scroll.bounds.size
            scroll.setZoomScale(1, animated: false)
            picture.frame = CGRect(origin: .zero, size: lastSize)
            scroll.contentSize = lastSize
        }
    }
    func viewForZooming(in scrollView: UIScrollView) -> UIView? { picture }
    @objc private func resetZoom() { scroll.setZoomScale(scroll.zoomScale > 1 ? 1 : 2, animated: true) }
    @objc private func close() { revoke() }
    func revoke() {
        exposureTimer?.invalidate(); exposureTimer = nil; onQualified = nil
        picture.image = nil
        viewIfLoaded?.isHidden = true
        if presentingViewController != nil { dismiss(animated: false) }
    }
}
