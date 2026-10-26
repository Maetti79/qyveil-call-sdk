import UIKit
import UniformTypeIdentifiers

// Picker reads the user-selected URL in place with scoped access. No plaintext
// import copy is written to the app cache.
final class QyveilFileActions: NSObject, UIDocumentPickerDelegate {
    static var current: QyveilFileActions?
    private let finish: ([String: Any]?, String?) -> Void
    init(finish: @escaping ([String: Any]?, String?) -> Void) { self.finish = finish }
    static func presenter() -> UIViewController? {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
        var view = scene?.windows.first { $0.isKeyWindow }?.rootViewController
        while let presented = view?.presentedViewController { view = presented }
        return view
    }
    static func pick(finish: @escaping ([String: Any]?, String?) -> Void) {
        guard current == nil, PrivacySession.safe, let presenter = presenter(), !presenter.isBeingDismissed else {
            finish(nil, "FILE_PICKER_UNAVAILABLE"); return
        }
        let handler = QyveilFileActions(finish: finish); current = handler
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.data], asCopy: false)
        picker.allowsMultipleSelection = false; picker.delegate = handler
        presenter.present(picker, animated: true)
    }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        Self.current = nil; finish(nil, nil)
    }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let url = urls.first else { Self.current = nil; finish(nil, nil); return }
        DispatchQueue.global(qos: .userInitiated).async {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            var data: Data?, failure: String?
            var coordinationError: NSError?
            NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordinationError) { readable in
                do { data = try Self.boundedRead(readable) }
                catch { failure = "FILE_TOO_LARGE_OR_UNREADABLE" }
            }
            if coordinationError != nil { failure = "FILE_UNREADABLE" }
            let result = data.map { ["name": url.lastPathComponent, "size": $0.count, "base64": $0.base64EncodedString()] as [String: Any] }
            let dataCount = data?.count ?? 0
            data?.resetBytes(in: 0..<dataCount)
            DispatchQueue.main.async {
                Self.current = nil
                if !PrivacySession.safe { self.finish(nil, "FILE_PICKER_INTERRUPTED"); return }
                self.finish(result, failure ?? (result == nil ? "FILE_UNREADABLE" : nil))
            }
        }
    }
    static func boundedRead(_ url: URL) throws -> Data {
        let values = try url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard values.isRegularFile == true, let size = values.fileSize, size <= 1048576,
              let stream = InputStream(url: url) else { throw NSError(domain: "QyveilFile", code: 1) }
        stream.open(); defer { stream.close() }
        var data = Data(), buffer = [UInt8](repeating: 0, count: 16384)
        defer { _ = buffer.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) } }
        while true {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count == 0 { return data }
            guard count > 0, data.count + count <= 1048576 else { throw NSError(domain: "QyveilFile", code: 2) }
            data.append(contentsOf: buffer.prefix(count))
        }
    }
    static func validName(_ name: String) -> Bool {
        !name.isEmpty && name.count <= 64 && !name.hasPrefix(".") &&
        name.rangeOfCharacter(from: CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "/\\:"))) == nil
    }
    static func share(name: String, data: Data) throws -> Bool {
        guard PrivacySession.safe, validName(name), data.count <= 1048576, let presenter = presenter(),
              !presenter.isBeingDismissed else { return false }
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("QyveilExports", isDirectory: true)
        let directory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.complete])
        var excluded = directory; var values = URLResourceValues(); values.isExcludedFromBackup = true
        try excluded.setResourceValues(values)
        let url = directory.appendingPathComponent(name)
        guard FileManager.default.createFile(atPath: url.path, contents: data,
            attributes: [.protectionKey: FileProtectionType.complete]) else {
            try? FileManager.default.removeItem(at: directory); return false
        }
        let activity = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        activity.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: directory) }
        activity.popoverPresentationController?.sourceView = presenter.view
        presenter.present(activity, animated: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 300) { try? FileManager.default.removeItem(at: directory) }
        return true
    }
    static func clearOldExports() {
        try? FileManager.default.removeItem(at: FileManager.default.temporaryDirectory.appendingPathComponent("QyveilExports"))
    }
}
