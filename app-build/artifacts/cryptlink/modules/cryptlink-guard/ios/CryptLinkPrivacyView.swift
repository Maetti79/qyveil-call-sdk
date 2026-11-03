import ExpoModulesCore
import UIKit
import ImageIO
import AVFoundation
import MapKit

final class CryptLinkPrivacyView: ExpoView {
  let onVisibility = EventDispatcher()
  let onContentHeight = EventDispatcher()
  let onPayment = EventDispatcher()
  private let paymentButton = UIButton(type: .system)
  private var paymentActive = false
  private var reportedHeight: CGFloat = 0
  var privacyID = "" {
    didSet { if oldValue != privacyID { revoke() } }
  }
  private let content = UILabel()
  private let picture = UIImageView()
  private let attachmentIcon = UIImageView()
  var incoming = false { didSet { updateAttachmentTint() } }
  var english = true
  private let magnifyButton = UIButton(type: .system)
  var zoomLabel = "Enlarge image" { didSet { magnifyButton.accessibilityLabel = zoomLabel } }
  var zoomCloseLabel = "Close image"
  private var imageZoom: QyveilImageZoom?
  private var voicePlayback: QyveilVoicePlayback?
  private var mapPreview: MKMapView?
  private var filePreview: QyveilFilePreview?
  private var voiceDuration: TimeInterval?
  private var voiceOpened = false
  private var mediaBinding: (String, String)?
  private var restrictedMedia = false
  private var imageVisibleSince: TimeInterval?
  let onMediaConsumed = EventDispatcher()
  private var fileBytes: Data?
  private var fileName: String?
  private let copyButton = UIButton(type: .system)
  private var copyBody: String?
  private var timer: Timer?
  private var deadline: TimeInterval?
  private var parallel = false
  var headerCopy = false { didSet { copyButton.isHidden = headerCopy || copyBody == nil; setNeedsLayout() } }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    PrivacySession.install()
    PrivacySession.views.add(self)
    content.numberOfLines = 0
    content.font = .systemFont(ofSize: 16, weight: .regular)
    content.textColor = BubbleInk.text
    backgroundColor = .clear
    content.backgroundColor = .clear
    isOpaque = false
    clipsToBounds = true
    content.isOpaque = false
    addSubview(content); addSubview(copyButton); addSubview(picture); addSubview(attachmentIcon)
    attachmentIcon.contentMode = .center
    attachmentIcon.layer.cornerRadius = 14
    attachmentIcon.isAccessibilityElement = false
    updateAttachmentTint()
    addSubview(magnifyButton)
    addSubview(paymentButton)
    paymentButton.accessibilityIdentifier = "message-payment-summary"
    paymentButton.addTarget(self, action: #selector(openPayment), for: .touchUpInside)
    magnifyButton.setImage(UIImage(systemName: "plus.magnifyingglass"), for: .normal)
    magnifyButton.tintColor = .white
    magnifyButton.backgroundColor = UIColor.black.withAlphaComponent(0.8)
    magnifyButton.layer.cornerRadius = 22
    magnifyButton.accessibilityIdentifier = "message-image-magnify"
    magnifyButton.accessibilityLabel = zoomLabel
    magnifyButton.addTarget(self, action: #selector(magnifyImage), for: .touchUpInside)
    picture.contentMode = .scaleAspectFit
    picture.layer.cornerRadius = 14
    picture.clipsToBounds = true
    picture.isUserInteractionEnabled = true
    let imageTap = UITapGestureRecognizer(target: self, action: #selector(magnifyImage))
    imageTap.cancelsTouchesInView = true
    picture.addGestureRecognizer(imageTap)
    copyButton.contentHorizontalAlignment = .leading
    copyButton.contentVerticalAlignment = .top
    copyButton.tintColor = BubbleInk.text
    copyButton.setImage(UIImage(systemName: "doc.on.doc"), for: .normal)
    copyButton.setPreferredSymbolConfiguration(UIImage.SymbolConfiguration(pointSize: 15), forImageIn: .normal)
    copyButton.addTarget(self, action: #selector(copyMessage), for: .touchUpInside)
    conceal()
  }
  override func layoutSubviews() {
    super.layoutSubviews()
    checkDeadline()
    if paymentActive {
      content.frame = CGRect(x: 0, y: 0, width: bounds.width, height: 56)
      paymentButton.frame = content.frame
      if reportedHeight != 56 { reportedHeight = 56; onContentHeight(["height": 56.0]) }
      return
    }
    let copyWidth: CGFloat = headerCopy || copyBody == nil ? 0 : 44
    let textWidth = max(0, bounds.width - copyWidth)
    if let image = picture.image, deadline != nil, textWidth > 0 {
      let height = min(420, ceil(textWidth * image.size.height / image.size.width))
      picture.frame = CGRect(x: 0, y: 0, width: textWidth, height: height)
      magnifyButton.frame = CGRect(x: max(0, textWidth - 52), y: max(0, height - 52), width: 44, height: 44)
      bringSubviewToFront(magnifyButton)
      if height != reportedHeight { reportedHeight = height; onContentHeight(["height": Double(height)]) }
      return
    }
    magnifyButton.isHidden = true
    if let playback = voicePlayback, voiceDuration != nil, deadline != nil, textWidth > 0 {
      content.isHidden = true; attachmentIcon.isHidden = true
      bringSubviewToFront(playback.view)
      playback.view.frame = CGRect(x: 0, y: 0, width: textWidth, height: 144)
      if reportedHeight != 144 { reportedHeight = 144; onContentHeight(["height": 144.0]) }
      return
    }
    let iconWidth: CGFloat = attachmentIcon.isHidden ? 0 : 60
    let size = content.sizeThatFits(CGSize(width: max(0, textWidth - iconWidth), height: .greatestFiniteMagnitude))
    copyButton.frame = CGRect(x: 0, y: 0, width: copyWidth, height: 44)
    attachmentIcon.frame = CGRect(x: copyWidth, y: 0, width: 48, height: 56)
    content.frame = CGRect(x: copyWidth + iconWidth, y: 0, width: max(0, textWidth - iconWidth), height: size.height)
    var contentHeight = max(iconWidth > 0 ? 56 : (copyWidth > 0 ? 44 : 0), ceil(size.height))
    if let map = mapPreview {
      map.frame = CGRect(x: 0, y: contentHeight + 8, width: textWidth, height: 160)
      contentHeight += 168
    }
    // Send dimensions only: plaintext remains in this guarded native view.
    if deadline != nil && textWidth > 0 {
      let height = max(24, contentHeight)
      if height != reportedHeight {
        reportedHeight = height
        onContentHeight(["height": Double(height)])
      }
    }
  }
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { revoke() }
    checkDeadline()
  }
  func measureContentHeight() -> Double {
    checkDeadline()
    guard deadline != nil else { return 0 }
    setNeedsLayout()
    layoutIfNeeded()
    return Double(reportedHeight)
  }
  private func revoke() {
    if !parallel && PrivacySession.owner === self { PrivacySession.cancel() } else { conceal() }
  }
  private func updateAttachmentTint() {
    let accent = incoming ? BubbleInk.receive : BubbleInk.send
    attachmentIcon.tintColor = accent
    attachmentIcon.backgroundColor = accent.withAlphaComponent(0.10)
  }
  private func attachmentSymbol(_ suffix: String) -> String {
    switch suffix.lowercased() {
    case "zip", "rar", "7z", "tar", "gz": return "archivebox"
    case "pdf", "doc", "docx", "txt", "rtf", "md", "pages", "odt": return "doc.text"
    case "xls", "xlsx", "csv", "numbers": return "tablecells"
    case "mp3", "m4a", "wav", "aac": return "music.note"
    case "mp4", "mov": return "film"
    case "jpg", "jpeg", "png", "heic", "gif", "webp": return "photo"
    default: return "doc"
    }
  }
  func reveal(_ text: String, seconds: Int, copyBody: String? = nil, copyLabel: String = "", parallel: Bool = false) {
    clearMapPreview()
    voicePlayback?.revoke(); voicePlayback = nil; voiceDuration = nil; voiceOpened = false
    filePreview?.revoke(); filePreview = nil
    mediaBinding = nil; imageVisibleSince = nil; restrictedMedia = false
    imageZoom?.revoke(); imageZoom = nil
    magnifyButton.isHidden = true
    attachmentIcon.image = nil; attachmentIcon.isHidden = true
    self.parallel = parallel
    deadline = parallel && seconds == 0 ? .infinity : GuardClock.now + Double(seconds)
    content.text = text
    content.textColor = BubbleInk.text
    copyButton.tintColor = BubbleInk.text
    paymentActive = false; paymentButton.isHidden = true
    if text.hasPrefix("QVPAY:") {
      guard text.utf8.count <= 720,
            let data = String(text.dropFirst(6)).data(using: .utf8),
            let p = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
            p["domain"] as? String == "qyveil-stellar-payment-v1",
            let kind = p["kind"] as? String, ["request", "offer", "accept", "receipt"].contains(kind),
            let asset = p["asset"] as? String, ["XLM", "USDC", "EURC"].contains(asset),
            let amount = p["amount"] as? String, amount.utf8.count <= 20,
            amount.range(of: #"^(0|[1-9][0-9]*)(\.[0-9]{1,7})?$"#, options: .regularExpression) != nil
      else { conceal(); return }
      let outgoing = ["request", "accept"].contains(kind) ? incoming : !incoming
      content.text = "\(outgoing ? "↗" : "↙")  \(asset) \(amount)"
      content.textColor = outgoing ? BubbleInk.send : BubbleInk.receive
      paymentActive = true; paymentButton.isHidden = false
      paymentButton.accessibilityLabel = content.text
    }
    let fileByteCount = fileBytes?.count ?? 0
    fileBytes?.resetBytes(in: 0..<fileByteCount); fileBytes = nil; fileName = nil
    var imageBody = ""
    var imageName = ""
    if text.hasPrefix("QVIMAGE:") {
      imageBody = String(text.dropFirst(8))
      let formatter = DateFormatter()
      formatter.locale = Locale(identifier: "en_US_POSIX")
      formatter.calendar = Calendar(identifier: .gregorian)
      formatter.timeZone = .current
      formatter.dateFormat = "yyyy-MM-dd_HHmmss"
      imageName = formatter.string(from: Date()) + ".jpg"
      if imageBody.hasPrefix("{") {
        guard let encoded = imageBody.data(using: .utf8),
              let value = (try? JSONSerialization.jsonObject(with: encoded)) as? [String: Any],
              Set(value.keys) == Set(["base64", "name"]),
              let body = value["base64"] as? String, let name = value["name"] as? String,
              name.utf8.count == 21,
              name.range(of: #"^\d{4}-\d{2}-\d{2}_\d{6}\.jpg$"#, options: .regularExpression) != nil
        else { conceal(); return }
        imageBody = body; imageName = name
      }
    }
    if text.hasPrefix("QVIMAGE:"),
       let data = Data(base64Encoded: imageBody), data.count <= 1048576,
       let source = CGImageSourceCreateWithData(data as CFData, nil),
       let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
       let width = props[kCGImagePropertyPixelWidth] as? Int,
       let height = props[kCGImagePropertyPixelHeight] as? Int,
       width > 0, height > 0, width <= 1600, height <= 1600,
       let image = UIImage(data: data) {
      picture.image = image; picture.isHidden = false; content.text = nil
      magnifyButton.isHidden = false
      fileBytes = data; fileName = imageName
    } else {
      picture.image = nil; picture.isHidden = true
      if text.hasPrefix("QVIMAGE:") { conceal(); return }
    }
    if text.hasPrefix("QVFILE:") || text.hasPrefix("QVVOICE:") {
      let voice = text.hasPrefix("QVVOICE:")
      guard let raw = String(text.dropFirst(voice ? 8 : 7)).data(using: .utf8),
            let value = try? JSONSerialization.jsonObject(with: raw) as? [String: Any],
            let name = value["name"] as? String, QyveilFileActions.validName(name),
            let encoded = value["base64"] as? String, encoded.count <= 1398104,
            let bytes = Data(base64Encoded: encoded), bytes.count <= 1048576
      else { conceal(); return }
      fileBytes = bytes; fileName = name
      if voice {
        guard let audio = try? AVAudioPlayer(data: bytes), audio.duration.isFinite,
              audio.duration > 0, audio.duration <= 300.5 else { conceal(); return }
        voiceDuration = audio.duration
      }
      let suffix = (name as NSString).pathExtension
      let type = suffix.range(of: "^[A-Za-z0-9]{1,10}$", options: .regularExpression) != nil ? suffix.uppercased() : ""
      let size = bytes.count < 1024 ? "\(bytes.count) B" : String(format: "%.1f KiB", Double(bytes.count) / 1024)
      if voice, let duration = voiceDuration {
        guard let playback = try? QyveilVoicePlayback(bytes: bytes, closeLabel: english ? "Close" : "Schließen",
          incoming: incoming, inline: true), playback.attachInline(to: self) else { conceal(); return }
        playback.onStart = { [weak self] in
          guard let self else { return false }
          self.checkDeadline()
          guard self.deadline != nil, PrivacySession.safe,
                self.parallel || PrivacySession.owner === self else { return false }
          // One bounded lease starts on the first explicit Play, never on pause,
          // seek, resume or replay. Keep the normal message deadline until then.
          if !self.voiceOpened {
            self.voiceOpened = true
            self.deadline = GuardClock.now + min(305, duration + 5)
          }
          return true
        }
        playback.onClose = { [weak self] in self?.conceal() }
        playback.onQualified = { [weak self] in self?.qualifyMedia() ?? false }
        voicePlayback = playback
        content.text = ""
      } else {
        content.text = "\(name)\n" + [type, size].filter { !$0.isEmpty }.joined(separator: " · ")
      }
      attachmentIcon.image = UIImage(systemName: voice ? "waveform" : attachmentSymbol(suffix))
      attachmentIcon.preferredSymbolConfiguration = UIImage.SymbolConfiguration(pointSize: 25, weight: .regular)
      attachmentIcon.isHidden = false
    }
    self.copyBody = paymentActive ? nil : copyBody.flatMap { !$0.isEmpty && $0.count <= 4096 ? $0 : nil }
    copyButton.setTitle(nil, for: .normal)
    copyButton.accessibilityLabel = copyLabel
    copyButton.isHidden = headerCopy || self.copyBody == nil
    content.isHidden = false
    content.accessibilityElementsHidden = false
    timer?.invalidate()
    let ticker = Timer(timeInterval: 0.025, repeats: true) { [weak self] _ in self?.checkDeadline() }
    timer = ticker
    RunLoop.main.add(ticker, forMode: .common)
    onVisibility(["visible": true])
    checkDeadline()
    refreshMapPreview()
    setNeedsLayout()
  }
  func conceal() {
    paymentActive = false; paymentButton.isHidden = true; paymentButton.accessibilityLabel = nil
    clearMapPreview()
    filePreview?.revoke(); filePreview = nil
    mediaBinding = nil; imageVisibleSince = nil; restrictedMedia = false
    imageZoom?.revoke(); imageZoom = nil
    voicePlayback?.revoke(); voicePlayback = nil; voiceDuration = nil; voiceOpened = false
    magnifyButton.isHidden = true
    attachmentIcon.image = nil; attachmentIcon.isHidden = true
    let wasVisible = deadline != nil
    content.isHidden = true
    content.text = nil
    picture.image = nil; picture.isHidden = true
    let fileByteCount = fileBytes?.count ?? 0
    fileBytes?.resetBytes(in: 0..<fileByteCount); fileBytes = nil; fileName = nil
    reportedHeight = 0
    copyBody = nil
    copyButton.isHidden = true
    copyButton.setTitle(nil, for: .normal)
    copyButton.accessibilityLabel = nil
    content.accessibilityLabel = nil
    content.accessibilityElementsHidden = true
    timer?.invalidate(); timer = nil; deadline = nil; parallel = false
    if wasVisible { onVisibility(["visible": false]) }
  }
  @objc private func openPayment() {
    checkDeadline()
    guard paymentActive, deadline != nil else { return }
    onPayment([:])
  }
  private func checkDeadline() {
    guard let until = deadline else { return }
    checkImageExposure()
    if !PrivacySession.safe || window == nil ||
        window?.windowScene?.activationState != .foregroundActive || GuardClock.now >= until { revoke() }
  }
  func armMedia(connection: String, receipt: String) -> Bool {
    guard connection.count == 32, receipt.count == 32 || receipt.count == 96,
          deadline != nil, PrivacySession.safe, window != nil,
          picture.image != nil || voiceDuration != nil || fileBytes != nil else { return false }
    mediaBinding = (connection, receipt); imageVisibleSince = nil; restrictedMedia = true
    // Allow the image to finish layout plus one full second of actual display.
    if picture.image != nil { deadline = max(deadline ?? 0, GuardClock.now + 2) }
    return true
  }
  private func qualifyMedia() -> Bool {
    guard let (connection, receipt) = mediaBinding else { return true }
    guard PrivacySession.safe, window != nil,
          window?.windowScene?.activationState == .foregroundActive,
          let until = deadline, GuardClock.now < until,
          parallel || PrivacySession.owner === self else { revoke(); return false }
    let result = NSMutableDictionary()
    // The native vault commits synchronously before acknowledging consumption.
    // No JS callback is required to make the deletion survive a crash.
    NotificationCenter.default.post(name: Notification.Name("QyveilCompleteMedia"), object: nil,
      userInfo: ["connection": connection, "receipt": receipt, "result": result])
    guard result["consumed"] as? Bool == true else { revoke(); return false }
    mediaBinding = nil; imageVisibleSince = nil
    onMediaConsumed(["connection": connection, "receipt": receipt])
    return true
  }
  private func checkImageExposure() {
    guard mediaBinding != nil, picture.image != nil, !picture.isHidden,
          PrivacySession.safe, let window, window.isKeyWindow,
          imageZoom == nil, window.rootViewController?.presentedViewController == nil else {
      imageVisibleSince = nil; return
    }
    let rect = picture.convert(picture.bounds, to: window)
    var visible = rect.intersection(window.bounds)
    var ancestor: UIView? = picture
    while let view = ancestor {
      if view.isHidden || view.alpha < 0.99 { imageVisibleSince = nil; return }
      if view.clipsToBounds { visible = visible.intersection(view.convert(view.bounds, to: window)) }
      ancestor = view.superview
    }
    guard rect.width > 0, rect.height > 0,
          visible.width * visible.height >= rect.width * rect.height * 0.95 else {
      imageVisibleSince = nil; return
    }
    if let since = imageVisibleSince {
      if GuardClock.now - since >= 1 { _ = qualifyMedia() }
    } else { imageVisibleSince = GuardClock.now }
  }
  @objc func copyMessage() {
    checkDeadline()
    guard deadline != nil, (parallel || PrivacySession.owner === self), PrivacySession.safe,
          let body = copyBody else { return }
    // Explicit plaintext export, never the decorated label or its metadata.
    // Avoid Universal Clipboard; expire this local clipboard item after 2 minutes.
    UIPasteboard.general.setItems([["public.utf8-plain-text": body]],
      options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(120)])
  }
  func exportFile() throws -> Bool {
    checkDeadline()
    guard !restrictedMedia, deadline != nil, (parallel || PrivacySession.owner === self), PrivacySession.safe,
          let bytes = fileBytes, let name = fileName else { return false }
    return try QyveilFileActions.share(name: name, data: bytes)
  }
  func openFile(closeLabel: String) -> Bool {
    checkDeadline()
    guard deadline != nil, PrivacySession.safe,
          (parallel || PrivacySession.owner === self),
          picture.image == nil, voiceDuration == nil, filePreview == nil,
          let bytes = fileBytes, let name = fileName,
          let presenter = QyveilFileActions.presenter(),
          !presenter.isBeingPresented, !presenter.isBeingDismissed else { return false }
    let preview = QyveilFilePreview(bytes: bytes, name: name, closeLabel: closeLabel)
    preview.onQualified = { [weak self] in self?.qualifyMedia() ?? false }
    preview.onClose = { [weak self] in self?.conceal() }
    filePreview = preview
    presenter.present(preview, animated: false)
    return true
  }
  @objc private func magnifyImage() {
    _ = zoomImage(closeLabel: zoomCloseLabel)
  }
  func playVoice(closeLabel: String, incoming: Bool = false) -> Bool {
    checkDeadline()
    guard deadline != nil, PrivacySession.safe,
          parallel || PrivacySession.owner === self else { return false }
    return voicePlayback?.toggleInline() ?? false
  }
  func zoomImage(closeLabel: String) -> Bool {
    checkDeadline()
    guard deadline != nil, (parallel || PrivacySession.owner === self), PrivacySession.safe,
          let image = picture.image, let presenter = QyveilFileActions.presenter(),
          !presenter.isBeingDismissed, !presenter.isBeingPresented,
          imageZoom?.presentingViewController == nil else { return false }
    let zoom = QyveilImageZoom(image: image, closeLabel: closeLabel)
    zoom.onQualified = { [weak self] in self?.qualifyMedia() ?? false }
    imageZoom = zoom
    presenter.present(zoom, animated: false)
    return true
  }
  func openMap(completion: @escaping (Bool) -> Void) {
    // Check native deadline/visibility at the instant of export, not stale JS state.
    checkDeadline()
    guard deadline != nil, (parallel || PrivacySession.owner === self), PrivacySession.safe,
          let text = content.text,
          let regex = try? NSRegularExpression(pattern: #"(?:^|\n)(?:Standort|Location): (-?\d{1,3}(?:\.\d{1,8})?),(-?\d{1,3}(?:\.\d{1,8})?)(?:\r?\n|$)"#),
          let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
          let latitudeRange = Range(match.range(at: 1), in: text),
          let longitudeRange = Range(match.range(at: 2), in: text),
          let latitude = Double(text[latitudeRange]), let longitude = Double(text[longitudeRange]),
          latitude.isFinite, longitude.isFinite, abs(latitude) <= 90, abs(longitude) <= 180
    else { completion(false); return }
    var url = URLComponents()
    url.scheme = "https"; url.host = "maps.apple.com"; url.path = "/"
    let coordinates = "\(latitude),\(longitude)"
    // ll alone only centers Maps; q selects the location and displays its pin.
    url.queryItems = [URLQueryItem(name: "ll", value: coordinates),
                      URLQueryItem(name: "q", value: coordinates)]
    guard let target = url.url else { completion(false); return }
    UIApplication.shared.open(target, options: [:], completionHandler: completion)
  }
  private func clearMapPreview() {
    mapPreview?.removeAnnotations(mapPreview?.annotations ?? [])
    mapPreview?.removeFromSuperview()
    mapPreview = nil
  }
  func refreshMapPreview() {
    checkDeadline()
    // No MapKit object, tile request or coordinate lookup before explicit opt-in
    // AND native plaintext visibility. Never use the device's current location.
    guard UserDefaults.standard.bool(forKey: "Qyveil.mapPreviewEnabled.v1"),
          deadline != nil, PrivacySession.safe, window != nil,
          parallel || PrivacySession.owner === self,
          picture.image == nil, fileBytes == nil, let text = content.text,
          let regex = try? NSRegularExpression(pattern: #"(?:^|\n)(?:Standort|Location): (-?\d{1,3}(?:\.\d{1,8})?),(-?\d{1,3}(?:\.\d{1,8})?)(?:\r?\n|$)"#),
          let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
          let latRange = Range(match.range(at: 1), in: text),
          let lonRange = Range(match.range(at: 2), in: text),
          let latitude = Double(text[latRange]), let longitude = Double(text[lonRange]),
          latitude.isFinite, longitude.isFinite, abs(latitude) <= 90, abs(longitude) <= 180
    else { clearMapPreview(); setNeedsLayout(); return }
    guard mapPreview == nil else { return }
    let coordinate = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    let map = MKMapView(frame: .zero)
    map.showsUserLocation = false
    map.pointOfInterestFilter = .excludingAll
    map.showsTraffic = false
    map.isScrollEnabled = false; map.isZoomEnabled = false
    map.isRotateEnabled = false; map.isPitchEnabled = false
    map.layer.cornerRadius = 12; map.clipsToBounds = true
    map.accessibilityLabel = english ? "Shared location map preview" : "Kartenvorschau des geteilten Standorts"
    let pin = MKPointAnnotation()
    pin.coordinate = coordinate
    map.addAnnotation(pin)
    map.setRegion(MKCoordinateRegion(center: coordinate, latitudinalMeters: 1000, longitudinalMeters: 1000), animated: false)
    mapPreview = map
    addSubview(map)
    setNeedsLayout()
  }
  deinit { timer?.invalidate() }
}
/// Theme-aware bubble ink. Mirrors constants/colors.ts via the shared visual-only
/// UserDefaults key written by WalletStyle.setTheme. Navy values are unchanged.
enum BubbleInk {
  private static var isSand: Bool { UserDefaults.standard.string(forKey: "qyveil.style.theme") == "sand" }
  private static func hex(_ v: UInt32) -> UIColor {
    UIColor(red: CGFloat((v >> 16) & 0xFF) / 255, green: CGFloat((v >> 8) & 0xFF) / 255, blue: CGFloat(v & 0xFF) / 255, alpha: 1)
  }
  static var text: UIColor { isSand ? hex(0x2E2416) : .white }
  static var send: UIColor { isSand ? hex(0x4D5E4C) : UIColor(red: 0.357, green: 1, blue: 0.271, alpha: 1) }
  static var receive: UIColor { isSand ? hex(0x3F5A7A) : UIColor(red: 0.424, green: 0.714, blue: 1, alpha: 1) }
}
