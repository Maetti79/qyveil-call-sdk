import ExpoModulesCore
import UIKit
@_implementationOnly import QyveilCallCandidateNative

public final class QyveilCallCandidateModule: Module {
  public func definition() -> ModuleDefinition {
    Name("QyveilCallCandidate")
    Events("callEvent")
    OnCreate {
      QyveilLiveCallSetHandler { [weak self] event in
        self?.sendEvent("callEvent", event as? [String: Any] ?? [:])
      }
      DispatchQueue.main.async {
        QyveilSystemCalls.shared.handler = { [weak self] event in self?.sendEvent("callEvent", event) }
      }
    }
    OnDestroy {
      DispatchQueue.main.async { QyveilSystemCalls.shared.teardown() }
      QyveilLiveCallSetHandler(nil)
      QyveilLiveCallCommand(["action": "stop"]) { _, _ in }
    }
    Function("liveCallVersion") {
      (QyveilCallCandidateStatus()["experimentalCallsIncluded"] as? Bool) == true ? 1 : 0
    }
    Function("systemCallVersion") {
      (QyveilCallCandidateStatus()["experimentalCallsIncluded"] as? Bool) == true ? 1 : 0
    }
    Function("systemCallStatus") {
      ["version": 1, "backgroundIncoming": true, "pinFreeEstablishment": false] as [String: Any]
    }
    AsyncFunction("systemCallPending") { (promise: Promise) in
      DispatchQueue.main.async { promise.resolve(QyveilSystemCalls.shared.snapshot()) }
    }
    AsyncFunction("systemCallPreferences") { (audio: Bool, video: Bool, promise: Promise) in
      DispatchQueue.main.async {
        QyveilVoIP.shared.start()
        QyveilVoIP.shared.configure(audio: audio, video: video)
        promise.resolve(["configured": true])
      }
    }
    AsyncFunction("systemCallCommand") { (command: [String: Any], promise: Promise) in
      DispatchQueue.main.async {
        guard (QyveilCallCandidateStatus()["experimentalCallsIncluded"] as? Bool) == true else {
          promise.reject("ERR_QYVEIL_SYSTEM_CALL", "Live call SDK required"); return
        }
        QyveilSystemCalls.shared.command(command) { result, error in
          if let error = error { promise.reject("ERR_QYVEIL_SYSTEM_CALL", error) }
          else { promise.resolve(result) }
        }
      }
    }
    AsyncFunction("callCommand") { (command: [String: Any], promise: Promise) in
      DispatchQueue.main.async {
        var media = command
        // Do not allow JS to choose audio ownership independently of CallKit.
        media.removeValue(forKey: "systemManaged")
        media.removeValue(forKey: "systemAudioActive")
        if command["action"] as? String == "prepare", let id = command["callId"] as? String {
          let configuration = QyveilSystemCalls.shared.mediaConfiguration(for: id)
          guard configuration["systemManaged"] as? Bool == true else {
            promise.reject("ERR_QYVEIL_SYSTEM_CALL", "An active CallKit call is required"); return
          }
          for (key, value) in configuration { media[key] = value }
        }
        QyveilLiveCallCommand(media) { result, error in
          if let error = error {
            promise.reject("ERR_QYVEIL_CALL", error)
          } else {
            promise.resolve(result as? [String: Any] ?? [:])
          }
        }
      }
    }
    View(QyveilLiveVideoExpoView.self) {
      Prop("remote") { (view: QyveilLiveVideoExpoView, remote: Bool) in
        view.setRemote(remote)
      }
    }
    Function("status") { QyveilCallCandidateStatus() }
    AsyncFunction("runQualification") { QyveilRunCallCandidateQualification() }
  }
}

final class QyveilLiveVideoExpoView: ExpoView {
  private var video: UIView?
  func setRemote(_ remote: Bool) {
    video?.removeFromSuperview()
    let next = QyveilLiveCallVideoView(remote)
    next.frame = bounds
    next.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(next)
    video = next
  }
  override func layoutSubviews() {
    super.layoutSubviews()
    video?.frame = bounds
  }
}
