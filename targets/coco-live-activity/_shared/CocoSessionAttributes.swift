// Shared between the main app, the widget extension and the CocoLiveActivity
// Expo module (which links this same file through a symlink in
// modules/coco-live-activity/ios). ActivityKit matches the app's and the
// widget's activities by this type's name and Codable shape, so there must be
// exactly one definition of it — edit it here only.

import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

#if canImport(ActivityKit)
@available(iOS 16.2, *)
struct CocoSessionAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var climbCount: Int
    var sendCount: Int
    // Session's main climb type ("boulder", "sport", …) and its label
    var climbType: String
    var climbTypeLabel: String
    // Grade ladder for the stepper, in the climber's grade system for that type
    var gradeSystem: String
    var grades: [String]
    var gradeIndex: Int
    // Index into the attributes' hold colors; -1 = no color
    var colorIndex: Int
    // "V4 · Red · Send", shown after a lock-screen log
    var lastLogged: String?
  }

  var sessionId: String
  var startedAt: Date
  var indoor: Bool
  // Same order as HOLD_COLORS in utils/theme.ts (sent from JS)
  var colorIds: [String]
  var colorLabels: [String]
  var colorHexes: [String]
}
#endif

// Climbs logged from the lock screen wait here until the app imports them.
// App Group storage so the widget extension could read it too; the intents
// run in the app's process (LiveActivityIntent), which also has the group.
enum CocoLiveActivityStore {
  static let appGroup = "group.com.cococlimbing.app"
  static let pendingKey = "coco.liveActivity.pendingClimbs"
  // Posted in-process after a lock-screen log so JS can import it right away
  static let changedNotification = Notification.Name("CocoLiveActivityChanged")

  static var defaults: UserDefaults {
    UserDefaults(suiteName: appGroup) ?? .standard
  }

  static func pendingClimbs() -> [[String: Any]] {
    guard let data = defaults.data(forKey: pendingKey),
          let list = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]]
    else { return [] }
    return list
  }

  static func appendPending(_ climb: [String: Any]) {
    var list = pendingClimbs()
    list.append(climb)
    if let data = try? JSONSerialization.data(withJSONObject: list) {
      defaults.set(data, forKey: pendingKey)
    }
  }

  static func removePending(ids: Set<String>) {
    let list = pendingClimbs().filter { !ids.contains(($0["id"] as? String) ?? "") }
    if let data = try? JSONSerialization.data(withJSONObject: list) {
      defaults.set(data, forKey: pendingKey)
    }
  }
}
