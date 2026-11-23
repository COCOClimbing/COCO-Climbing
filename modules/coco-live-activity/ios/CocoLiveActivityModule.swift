import ExpoModulesCore
import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

struct StartParams: Record {
  @Field var sessionId: String = ""
  @Field var startedAtMs: Double = 0
  @Field var indoor: Bool = true
  @Field var colorIds: [String] = []
  @Field var colorLabels: [String] = []
  @Field var colorHexes: [String] = []
}

// Everything JS knows about the session. The grade/color the climber picked on
// the lock screen are kept unless the grade ladder itself changes.
struct StateParams: Record {
  @Field var sessionId: String = ""
  @Field var climbCount: Int = 0
  @Field var sendCount: Int = 0
  @Field var climbType: String = "boulder"
  @Field var climbTypeLabel: String = "Boulder"
  @Field var gradeSystem: String = "v-scale"
  @Field var grades: [String] = []
  @Field var gradeIndex: Int = 0
}

public class CocoLiveActivityModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("CocoLiveActivity")

    Events("onChange")

    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(
        forName: CocoLiveActivityStore.changedNotification, object: nil, queue: .main
      ) { [weak self] _ in
        self?.sendEvent("onChange", [:])
      }
    }

    OnStopObserving {
      if let o = self.observer { NotificationCenter.default.removeObserver(o) }
      self.observer = nil
    }

    // Lock-screen buttons need iOS 17; the climber can also turn Live Activities off in Settings
    Function("isSupported") { () -> Bool in
      if #available(iOS 17.0, *) {
        return ActivityAuthorizationInfo().areActivitiesEnabled
      }
      return false
    }

    // Starts the activity for a session, or updates it if it's already showing.
    // Activities for any other session are ended.
    AsyncFunction("start") { (start: StartParams, state: StateParams) -> Bool in
      guard #available(iOS 17.0, *) else { return false }
      var existing: Activity<CocoSessionAttributes>?
      for a in Activity<CocoSessionAttributes>.activities {
        if a.attributes.sessionId == start.sessionId && existing == nil { existing = a }
        else { await a.end(nil, dismissalPolicy: .immediate) }
      }
      if let a = existing {
        await a.update(ActivityContent(state: Self.merge(state, into: a.content.state), staleDate: nil))
        return true
      }
      let attrs = CocoSessionAttributes(
        sessionId: start.sessionId,
        startedAt: Date(timeIntervalSince1970: start.startedAtMs / 1000),
        indoor: start.indoor,
        colorIds: start.colorIds,
        colorLabels: start.colorLabels,
        colorHexes: start.colorHexes
      )
      do {
        _ = try Activity.request(
          attributes: attrs,
          content: ActivityContent(state: Self.merge(state, into: nil), staleDate: nil),
          pushType: nil
        )
        return true
      } catch {
        return false
      }
    }

    AsyncFunction("update") { (state: StateParams) in
      guard #available(iOS 17.0, *) else { return }
      for a in Activity<CocoSessionAttributes>.activities where a.attributes.sessionId == state.sessionId {
        await a.update(ActivityContent(state: Self.merge(state, into: a.content.state), staleDate: nil))
      }
    }

    // Ends every COCO session activity (there's only ever one)
    AsyncFunction("end") { () in
      guard #available(iOS 17.0, *) else { return }
      for a in Activity<CocoSessionAttributes>.activities {
        await a.end(nil, dismissalPolicy: .immediate)
      }
    }

    // Session id of the activity on screen, if any
    Function("currentSessionId") { () -> String? in
      guard #available(iOS 17.0, *) else { return nil }
      return Activity<CocoSessionAttributes>.activities.first?.attributes.sessionId
    }

    // Lock-screen climbs not yet imported, as a JSON array string
    Function("getPendingClimbs") { () -> String in
      let list = CocoLiveActivityStore.pendingClimbs()
      guard let data = try? JSONSerialization.data(withJSONObject: list) else { return "[]" }
      return String(data: data, encoding: .utf8) ?? "[]"
    }

    Function("removePendingClimbs") { (ids: [String]) in
      CocoLiveActivityStore.removePending(ids: Set(ids))
    }
  }

  @available(iOS 17.0, *)
  private static func merge(_ p: StateParams, into current: CocoSessionAttributes.ContentState?) -> CocoSessionAttributes.ContentState {
    let sameLadder = current.map { $0.grades == p.grades && $0.gradeSystem == p.gradeSystem } ?? false
    let gradeIndex = sameLadder ? current!.gradeIndex : p.gradeIndex
    return CocoSessionAttributes.ContentState(
      climbCount: p.climbCount,
      sendCount: p.sendCount,
      climbType: p.climbType,
      climbTypeLabel: p.climbTypeLabel,
      gradeSystem: p.gradeSystem,
      grades: p.grades,
      gradeIndex: min(max(gradeIndex, 0), max(p.grades.count - 1, 0)),
      colorIndex: current?.colorIndex ?? -1,
      lastLogged: current?.lastLogged
    )
  }
}
