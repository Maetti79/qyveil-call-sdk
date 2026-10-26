import UIKit

/** Non-sensitive cover for capture/lifecycle transitions; never restores plaintext. */
final class PrivacyBrandCover: UIView {
  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .black
    isAccessibilityElement = true
    accessibilityLabel = "Qyveil"
    accessibilityViewIsModal = true
    let icons = Bundle.main.infoDictionary?["CFBundleIcons"] as? [String: Any]
    let primary = icons?["CFBundlePrimaryIcon"] as? [String: Any]
    let names = primary?["CFBundleIconFiles"] as? [String] ?? []
    let image = names.reversed().compactMap { UIImage(named: $0) }.first
      ?? UIImage(named: "AppIcon60x60") ?? UIImage(named: "AppIcon")
      ?? UIImage(systemName: "lock.shield")
    let icon = UIImageView(image: image)
    icon.contentMode = .scaleAspectFit
    icon.tintColor = .white
    icon.layer.cornerRadius = 20
    icon.clipsToBounds = true
    icon.widthAnchor.constraint(equalToConstant: 96).isActive = true
    icon.heightAnchor.constraint(equalToConstant: 96).isActive = true
    let title = UILabel()
    title.text = "Qyveil"
    title.textColor = .white
    title.font = .systemFont(ofSize: 30, weight: .semibold)
    title.adjustsFontForContentSizeCategory = true
    let stack = UIStackView(arrangedSubviews: [icon, title])
    stack.axis = .vertical
    stack.alignment = .center
    stack.spacing = 20
    stack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(stack)
    NSLayoutConstraint.activate([
      stack.centerXAnchor.constraint(equalTo: centerXAnchor),
      stack.centerYAnchor.constraint(equalTo: centerYAnchor),
      stack.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 24),
      stack.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -24)
    ])
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
}
