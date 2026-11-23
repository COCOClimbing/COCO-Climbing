// Lock-screen / Dynamic Island buttons. Compiled into both the app and the
// widget extension (the widget needs the types for Button(intent:)); as
// LiveActivityIntents they run in the app's process, launched in the
// background if needed, so the phone never has to be unlocked.

import Foundation
import AppIntents
#if canImport(ActivityKit)
import ActivityKit
#endif

@available(iOS 17.0, *)
private func updateActivities(_ change: (inout CocoSessionAttributes.ContentState, CocoSessionAttributes) -> Void) async {
  for activity in Activity<CocoSessionAttributes>.activities {
    var state = activity.content.state
    change(&state, activity.attributes)
    await activity.update(ActivityContent(state: state, staleDate: nil))
  }
}

@available(iOS 17.0, *)
struct CocoStepGradeIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Change grade"
  static var isDiscoverable: Bool = false

  @Parameter(title: "Step")
  var step: Int

  init() { step = 1 }
  init(step: Int) { self.step = step }

  func perform() async throws -> some IntentResult {
    await updateActivities { state, _ in
      guard !state.grades.isEmpty else { return }
      state.gradeIndex = min(max(state.gradeIndex + step, 0), state.grades.count - 1)
      state.lastLogged = nil
    }
    return .result()
  }
}

@available(iOS 17.0, *)
struct CocoCycleHoldColorIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Change hold color"
  static var isDiscoverable: Bool = false

  init() {}

  func perform() async throws -> some IntentResult {
    await updateActivities { state, attrs in
      // -1 (no color) → 0 → … → last → -1
      let next = state.colorIndex + 1
      state.colorIndex = next >= attrs.colorIds.count ? -1 : next
      state.lastLogged = nil
    }
    return .result()
  }
}

@available(iOS 17.0, *)
struct CocoLogClimbIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Log climb"
  static var isDiscoverable: Bool = false

  // "send" | "flash" | "attempt"
  @Parameter(title: "Outcome")
  var outcome: String

  init() { outcome = "send" }
  init(outcome: String) { self.outcome = outcome }

  func perform() async throws -> some IntentResult {
    let iso = ISO8601DateFormatter()
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]

    for activity in Activity<CocoSessionAttributes>.activities {
      var state = activity.content.state
      let attrs = activity.attributes
      guard state.grades.indices.contains(state.gradeIndex) else { continue }
      let grade = state.grades[state.gradeIndex]
      let colorOK = attrs.indoor && attrs.colorIds.indices.contains(state.colorIndex)

      var climb: [String: Any] = [
        "id": UUID().uuidString.lowercased(),
        "sessionId": attrs.sessionId,
        "loggedAt": iso.string(from: Date()),
        "type": state.climbType,
        "grade": grade,
        "gradeSystem": state.gradeSystem,
        "outcome": outcome,
      ]
      if colorOK { climb["holdColor"] = attrs.colorIds[state.colorIndex] }
      CocoLiveActivityStore.appendPending(climb)

      state.climbCount += 1
      if outcome == "send" || outcome == "flash" { state.sendCount += 1 }
      let label = outcome == "flash" ? "Flash" : outcome == "send" ? "Send" : "Attempt"
      state.lastLogged = ([grade] + (colorOK ? [attrs.colorLabels[state.colorIndex]] : []) + [label]).joined(separator: " · ")
      await activity.update(ActivityContent(state: state, staleDate: nil))
    }

    // If JS is running it imports the climb straight away
    await MainActor.run {
      NotificationCenter.default.post(name: CocoLiveActivityStore.changedNotification, object: nil)
    }
    return .result()
  }
}
