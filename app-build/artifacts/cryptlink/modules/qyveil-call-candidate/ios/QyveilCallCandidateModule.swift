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
    }
    OnDestroy {
      QyveilLiveCallSetHandler(nil)
      QyveilLiveCallCommand(["action": "stop"]) { _, _ in }
    }
    Function("liveCallVersion") {
      (QyveilCallCandidateStatus()["experimentalCallsIncluded"] as? Bool) == true ? 1 : 0
    }
    AsyncFunction("callCommand") { (command: [String: Any], promise: Promise) in
      QyveilLiveCallCommand(command) { result, error in
        if let error = error {
          promise.reject("ERR_QYVEIL_CALL", error)
        } else {
          promise.resolve(result as? [String: Any] ?? [:])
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
