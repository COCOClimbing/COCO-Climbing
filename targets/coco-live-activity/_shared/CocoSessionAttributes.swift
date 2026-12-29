// Shared between the main app, the widget extension and the CocoLiveActivity
// Expo module (which links this same file through a symlink in
// modules/coco-live-activity/ios). ActivityKit matches the app's and the
// widget's activities by this type's name and Codable shape, so there must be
// exactly one definition of it — edit it here only.

import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

// A climb logged from the lock screen, as queued for the app. The same record
// is rewritten as attempts are added ("Same climb"), and `deleted` marks an undo.
struct CocoLockScreenClimb: Codable, Hashable {
  var id: String
  var sessionId: String
  var loggedAt: String
  var updatedAt: String
  var rev: Int
  var type: String
  var grade: String
  var gradeSystem: String
  var holdColor: String?
  var holdColorLabel: String?
  var outcome: String   // "send" | "flash" | "attempt"
  var attempts: Int
  var deleted: Bool?
}

// Behavior and wording the app sends with every update, so they can be changed
// by an OTA (JS) update without a new App Store build. Layout and the set of
// buttons are still native. Missing values fall back to these defaults.
struct CocoWidgetConfig: Codable, Hashable {
  var undoSeconds: Int = 8            // 0 hides Undo
  var showFlash: Bool = true
  var showSameClimb: Bool = true      // the New / Same climb toggle
  var sameAfterAttempt: Bool = true   // switch to Same climb after an Attempt
  var newAfterSend: Bool = true       // switch back to New climb after a Send/Flash
  var changeResetsToNew: Bool = true  // changing grade/color switches to New climb
  var showColors: Bool = true         // hold-color dots (indoor sessions only either way)
  var showTimer: Bool? = nil          // session clock on the lock-screen card; nil = hidden
  var labels: [String: String] = [:]  // see CocoWidgetConfig.label keys

  func label(_ key: String, _ fallback: String) -> String {
    if let v = labels[key], !v.isEmpty { return v }
    return fallback
  }
}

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
    // The climb the next log adds to when sameClimb is on
    var current: CocoLockScreenClimb?
    var sameClimb: Bool?
    // Undo for the last lock-screen log: the record before it (nil = the log
    // created the climb, so undo deletes it). Cleared after a few seconds.
    var undoAvailable: Bool?
    var undoPrevious: CocoLockScreenClimb?
    var undoToken: String?
    // When Undo stops being offered. Sent as the update's staleDate, so iOS
    // redraws the card then (isStale) and hides Undo with no app work.
    var undoUntil: Date?
    // From the app (OTA-tunable); nil = defaults
    var config: CocoWidgetConfig?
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
  private static let lock = NSLock()

  static var defaults: UserDefaults {
    UserDefaults(suiteName: appGroup) ?? .standard
  }

  static func pendingClimbs() -> [CocoLockScreenClimb] {
    guard let data = defaults.data(forKey: pendingKey),
          let list = try? JSONDecoder().decode([CocoLockScreenClimb].self, from: data)
    else { return [] }
    return list
  }

  private static func save(_ list: [CocoLockScreenClimb]) {
    if let data = try? JSONEncoder().encode(list) { defaults.set(data, forKey: pendingKey) }
  }

  // Adds the record, or replaces the queued one with the same id. Bumps rev so
  // the app never drops a newer version it hasn't read.
  @discardableResult
  static func upsert(_ climb: CocoLockScreenClimb) -> CocoLockScreenClimb {
    lock.lock(); defer { lock.unlock() }
    var list = pendingClimbs()
    var c = climb
    c.rev = (list.first { $0.id == c.id }?.rev ?? c.rev) + 1
    if let i = list.firstIndex(where: { $0.id == c.id }) { list[i] = c } else { list.append(c) }
    save(list)
    return c
  }

  // keys are "id:rev" — only the exact versions the app imported are removed
  static func remove(keys: Set<String>) {
    lock.lock(); defer { lock.unlock() }
    save(pendingClimbs().filter { !keys.contains("\($0.id):\($0.rev)") })
  }
}
