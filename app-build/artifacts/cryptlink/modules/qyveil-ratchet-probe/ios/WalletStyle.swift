import UIKit

// Presentational helpers for protected native wallet dialogs only.
// Values mirror constants/colors.ts, constants/typography.ts and the
// supplied Navy/Sand logo assets (docs/QYVEIL-STYLE-GUIDE.md).
// No state, no secrets, no behaviour: callers keep every security decision.
enum WalletStyle {
    private static func hex(_ value: UInt32) -> UIColor {
        UIColor(red: CGFloat((value >> 16) & 0xFF) / 255, green: CGFloat((value >> 8) & 0xFF) / 255,
                blue: CGFloat(value & 0xFF) / 255, alpha: 1)
    }
    /// Visual-only preference mirrored from JS (lib/theme-store.ts). Not a secret,
    /// unrelated to PIN, keys or ratchet state. Navy is the default.
    static let themeKey = "qyveil.style.theme"
    static var isSand: Bool { UserDefaults.standard.string(forKey: themeKey) == "sand" }
    static func setTheme(_ name: String) {
        UserDefaults.standard.set(name == "sand" ? "sand" : "navy", forKey: themeKey)
    }
    private static func pick(_ navy: UInt32, _ sand: UInt32) -> UIColor { hex(isSand ? sand : navy) }
    static var canvas: UIColor { pick(0x0B1F3B, 0xF9F5EA) }
    static var card: UIColor { pick(0x112846, 0xF2EBD9) }
    static var secondary: UIColor { pick(0x15304F, 0xE8DFC9) }
    static var border: UIColor { pick(0x2A4B70, 0xD4C6A8) }
    static var input: UIColor { pick(0x2A4B70, 0xC2B28F) }
    static var foreground: UIColor { pick(0xEEF2F7, 0x2E2416) }
    static var muted: UIColor { pick(0xA9B8CC, 0x5E5240) }
    static var primary: UIColor { pick(0x7FD3C9, 0x4D5E4C) }
    static var primaryForeground: UIColor { pick(0x06231F, 0xF9F5EA) }
    static var destructive: UIColor { pick(0xFFB3A9, 0xA3291F) }
    static var icon: UIColor { pick(0xD8E3ED, 0x72532F) }
    static var logoEdge: UIColor { pick(0xA9B8CC, 0xA88A5E) }
    static var logoSurface: UIColor { pick(0x15304F, 0xF2EBD9) }
    static var statusBar: UIStatusBarStyle { isSand ? .darkContent : .lightContent }
    static var interfaceStyle: UIUserInterfaceStyle { isSand ? .light : .dark }
    static let button: CGFloat = 56
    static let radius: CGFloat = 16

    /// Named text roles. Display roles are monospace; body/small use the system font.
    enum Role { case title, label, body, small, identifier }

    static func font(_ role: Role) -> UIFont {
        switch role {
        case .title:
            return UIFontMetrics(forTextStyle: .title1).scaledFont(for: .monospacedSystemFont(ofSize: 28, weight: .bold))
        case .label:
            return UIFontMetrics(forTextStyle: .headline).scaledFont(for: .monospacedSystemFont(ofSize: 16, weight: .semibold))
        case .body:
            return .preferredFont(forTextStyle: .body)
        case .small:
            return .preferredFont(forTextStyle: .footnote)
        case .identifier:
            return UIFontMetrics(forTextStyle: .body).scaledFont(for: .monospacedSystemFont(ofSize: 16, weight: .regular))
        }
    }

    static func text(_ value: String, _ role: Role = .body, color: UIColor? = nil) -> UILabel {
        let label = UILabel()
        label.text = value
        label.numberOfLines = 0
        label.font = font(role)
        label.adjustsFontForContentSizeCategory = true
        label.textColor = color ?? (role == .small ? muted : foreground)
        // Identifiers wrap at any character; never truncated.
        label.lineBreakMode = role == .identifier ? .byCharWrapping : .byWordWrapping
        if role == .title || role == .label { label.accessibilityTraits.insert(.header) }
        return label
    }

    /// Caption plus the complete value (address, issuer, hash) wrapped by character.
    static func field(_ caption: String, _ value: String) -> UIView {
        let stack = UIStackView(arrangedSubviews: [text(caption, .small), text(value, .identifier)])
        stack.axis = .vertical; stack.spacing = 4
        stack.isAccessibilityElement = true
        stack.accessibilityLabel = caption.trimmingCharacters(in: CharacterSet(charactersIn: ": ")) + ", " + value
        return stack
    }

    /// Logo + green title, 56pt row, as in the React Native header.
    static func header(_ title: String) -> UIView {
        let logo = WalletShieldLogo()
        logo.translatesAutoresizingMaskIntoConstraints = false
        logo.isAccessibilityElement = true
        logo.accessibilityLabel = "Qyveil"
        NSLayoutConstraint.activate([logo.widthAnchor.constraint(equalToConstant: 32),
                                     logo.heightAnchor.constraint(equalToConstant: 32)])
        let name = text(title, .label, color: primary)
        let row = UIStackView(arrangedSubviews: [logo, name])
        row.axis = .horizontal; row.alignment = .center; row.spacing = 12
        row.heightAnchor.constraint(greaterThanOrEqualToConstant: button).isActive = true
        return row
    }

    static func buttonConfig(_ title: String, secondary: Bool = false) -> UIButton.Configuration {
        var config = UIButton.Configuration.filled()
        config.title = title
        config.baseBackgroundColor = secondary ? WalletStyle.secondary : primary
        config.baseForegroundColor = secondary ? foreground : primaryForeground
        config.background.cornerRadius = radius
        config.background.strokeColor = secondary ? border : nil
        config.background.strokeWidth = secondary ? 1 : 0
        config.cornerStyle = .fixed
        config.titleLineBreakMode = .byWordWrapping
        config.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { incoming in
            var out = incoming; out.font = font(.label); return out
        }
        config.contentInsets = NSDirectionalEdgeInsets(top: 14, leading: 16, bottom: 14, trailing: 16)
        return config
    }

    static func makeButton(_ title: String, secondary: Bool = false) -> UIButton {
        let button = UIButton(type: .system)
        button.configuration = buttonConfig(title, secondary: secondary)
        button.titleLabel?.numberOfLines = 0
        button.titleLabel?.adjustsFontForContentSizeCategory = true
        button.heightAnchor.constraint(greaterThanOrEqualToConstant: WalletStyle.button).isActive = true
        return button
    }

    /// Visual style for an existing secure input. Does not touch entry policy.
    static func styleInput(_ input: UITextField, monospaced: Bool = false) {
        input.borderStyle = .none
        input.font = monospaced ? font(.identifier) : font(.body)
        input.adjustsFontForContentSizeCategory = true
        input.textColor = foreground; input.tintColor = primary
        input.backgroundColor = secondary
        input.layer.cornerRadius = radius
        input.layer.borderWidth = 1; input.layer.borderColor = WalletStyle.input.cgColor
        if let placeholder = input.placeholder {
            input.attributedPlaceholder = NSAttributedString(string: placeholder, attributes: [.foregroundColor: muted])
        }
        if input.leftView == nil {
            input.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 16, height: 1)); input.leftViewMode = .always
        }
        input.heightAnchor.constraint(greaterThanOrEqualToConstant: button).isActive = true
    }

    /// 48pt reveal control (>= 44pt target) used as an input rightView.
    static func revealButton(_ label: String) -> UIButton {
        let reveal = UIButton(type: .system)
        reveal.setImage(UIImage(systemName: "eye"), for: .normal)
        reveal.tintColor = muted
        reveal.accessibilityLabel = label
        reveal.frame = CGRect(x: 0, y: 0, width: 48, height: 48)
        return reveal
    }
}

/// Supplied Navy/Sand Q-shield raster logo (assets/images/logo-*.png),
/// bundled by the config plugin as image sets QyveilLogoNavy / QyveilLogoSand.
final class WalletShieldLogo: UIImageView {
    init() {
        super.init(image: UIImage(named: WalletStyle.isSand ? "QyveilLogoSand" : "QyveilLogoNavy", in: .main, compatibleWith: nil))
        contentMode = .scaleAspectFit
        isOpaque = false
        clipsToBounds = true
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) unavailable") }
}
