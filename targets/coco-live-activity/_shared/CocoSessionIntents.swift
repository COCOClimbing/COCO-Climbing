// Lock-screen / Dynamic Island buttons. Compiled into both the app and the
// widget extension (the widget needs the types for Button(intent:)); as
// LiveActivityIntents they run in the app's process, launched in the
// background if needed, so the phone never has to be unlocked.

import Foundation
import AppIntents
#if canImport(ActivityKit)
import ActivityKit
#endif

@available(iOS 16.2, *)
extension CocoSessionAttributes.ContentState {
  var cfg: CocoWidgetConfig { config ?? CocoWidgetConfig() }
}

// Drops an Undo whose time is up (the card already hides it once stale)
@available(iOS 16.2, *)
func expireUndo(_ state: inout CocoSessionAttributes.ContentState) {
  if state.undoAvailable == true, (state.undoUntil ?? .distantPast) <= Date() {
    state.undoAvailable = false
    state.undoPrevious = nil
    state.undoToken = nil
    state.undoUntil = nil
  }
}

@available(iOS 17.0, *)
private func updateActivities(_ change: (inout CocoSessionAttributes.ContentState, CocoSessionAttributes) -> Void) async {
  for activity in Activity<CocoSessionAttributes>.activities {
    var state = activity.content.state
    expireUndo(&state)
    change(&state, activity.attributes)
    // Keep the Undo deadline as the stale date so iOS still hides it on time
    let stale = state.undoAvailable == true ? state.undoUntil : nil
    await activity.update(ActivityContent(state: state, staleDate: stale))
  }
}

// Hides Undo when its time is up. iOS doesn't reliably redraw the card at the
// stale date, so send one more update then. The intent itself has already
// returned (taps run one at a time, so waiting in perform() froze the card);
// an expiring activity asks iOS to keep the app awake that long.
@available(iOS 17.0, *)
private func hideUndoLater(after seconds: TimeInterval) {
  ProcessInfo.processInfo.performExpiringActivity(withReason: "Hide lock-screen Undo") { expired in
    guard !expired else { return }
    let done = DispatchSemaphore(value: 0)
    Task.detached {
      try? await Task.sleep(nanoseconds: UInt64((seconds + 0.2) * 1_000_000_000))
      // expireUndo() inside clears it, unless a newer log has its own Undo up
      await updateActivities { _, _ in }
      done.signal()
    }
    done.wait()
  }
}

private func notifyApp() async {
  await MainActor.run {
    NotificationCenter.default.post(name: CocoLiveActivityStore.changedNotification, object: nil)
  }
}

private func isSend(_ outcome: String) -> Bool { outcome == "send" || outcome == "flash" }

private func summary(_ c: CocoLockScreenClimb, _ cfg: CocoWidgetConfig) -> String {
  let label = c.outcome == "flash" ? cfg.label("flash", "Flash")
    : c.outcome == "send" ? cfg.label("send", "Send") : cfg.label("attempt", "Attempt")
  var parts = [c.grade]
  if let color = c.holdColorLabel { parts.append(color) }
  parts.append(c.attempts > 1 ? "\(label) ×\(c.attempts)" : label)
  return parts.joined(separator: " · ")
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
      // Changing the grade usually means a different climb
      if state.cfg.changeResetsToNew { state.sameClimb = false }
    }
    return .result()
  }
}

@available(iOS 17.0, *)
struct CocoSetHoldColorIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Pick hold color"
  static var isDiscoverable: Bool = false

  @Parameter(title: "Color")
  var index: Int

  // The pick shown when the dot was drawn. Unused here; it gives the dot a
  // new identity after each change so iOS drops stale toggle states.
  @Parameter(title: "Shown pick")
  var shownPick: String

  init() { index = -1; shownPick = "" }
  init(index: Int, shownPick: String) { self.index = index; self.shownPick = shownPick }

  func perform() async throws -> some IntentResult {
    await updateActivities { state, attrs in
      // Tapping the selected color clears it
      state.colorIndex = (state.colorIndex == index || !attrs.colorIds.indices.contains(index)) ? -1 : index
      if state.cfg.changeResetsToNew { state.sameClimb = false }
    }
    return .result()
  }
}

@available(iOS 17.0, *)
struct CocoSetSameClimbIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Same or new climb"
  static var isDiscoverable: Bool = false

  @Parameter(title: "Same climb")
  var same: Bool

  init() { same = false }
  init(same: Bool) { self.same = same }

  func perform() async throws -> some IntentResult {
    await updateActivities { state, _ in
      state.sameClimb = same && state.current != nil && state.cfg.showSameClimb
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
    let now = iso.string(from: Date())
    let token = UUID().uuidString
    var undoSeconds = 0

    for activity in Activity<CocoSessionAttributes>.activities {
      var state = activity.content.state
      expireUndo(&state)
      let attrs = activity.attributes
      let previous: CocoLockScreenClimb?
      var climb: CocoLockScreenClimb

      let cfg = state.cfg
      if cfg.showSameClimb, state.sameClimb == true, var cur = state.current, outcome != "flash" {
        // Another go on the same climb
        previous = cur
        let wasSend = isSend(cur.outcome)
        cur.attempts += 1
        if outcome == "send" { cur.outcome = "send" }
        cur.updatedAt = now
        climb = cur
        if !wasSend && isSend(climb.outcome) { state.sendCount += 1 }
      } else {
        guard state.grades.indices.contains(state.gradeIndex) else { continue }
        let colorOK = attrs.indoor && attrs.colorIds.indices.contains(state.colorIndex)
        previous = nil
        climb = CocoLockScreenClimb(
          id: UUID().uuidString.lowercased(),
          sessionId: attrs.sessionId,
          loggedAt: now, updatedAt: now, rev: 0,
          type: state.climbType,
          grade: state.grades[state.gradeIndex],
          gradeSystem: state.gradeSystem,
          holdColor: colorOK ? attrs.colorIds[state.colorIndex] : nil,
          holdColorLabel: colorOK ? attrs.colorLabels[state.colorIndex] : nil,
          outcome: outcome,
          attempts: 1
        )
        state.climbCount += 1
        if isSend(outcome) { state.sendCount += 1 }
      }

      climb = CocoLiveActivityStore.upsert(climb)
      state.current = climb
      // After an attempt you're most likely going again; after a send, onto the next one
      if !cfg.showSameClimb {
        state.sameClimb = false
      } else if isSend(climb.outcome) {
        if cfg.newAfterSend { state.sameClimb = false }
      } else if cfg.sameAfterAttempt {
        state.sameClimb = true
      }
      state.lastLogged = summary(climb, cfg)
      // Undo shows for a few seconds. No waiting here: iOS runs these taps one
      // at a time, and an 8s sleep froze the card (and was often cut short,
      // leaving Undo up). The stale date makes iOS redraw without it instead.
      undoSeconds = max(undoSeconds, min(cfg.undoSeconds, 25))
      let undoUntil = cfg.undoSeconds > 0 ? Date().addingTimeInterval(TimeInterval(min(cfg.undoSeconds, 25))) : nil
      state.undoAvailable = undoUntil != nil
      state.undoPrevious = previous
      state.undoToken = token
      state.undoUntil = undoUntil
      await activity.update(ActivityContent(state: state, staleDate: undoUntil))
    }

    await notifyApp()
    if undoSeconds > 0 { hideUndoLater(after: TimeInterval(undoSeconds)) }
    return .result()
  }
}

@available(iOS 17.0, *)
struct CocoUndoLogIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Undo last log"
  static var isDiscoverable: Bool = false

  init() {}

  func perform() async throws -> some IntentResult {
    let iso = ISO8601DateFormatter()
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let now = iso.string(from: Date())

    await updateActivities { state, _ in
      guard state.undoAvailable == true, var cur = state.current else { return }
      if var prev = state.undoPrevious {
        // Undo an extra attempt: put the climb back as it was
        if isSend(cur.outcome) && !isSend(prev.outcome) { state.sendCount = max(0, state.sendCount - 1) }
        prev.updatedAt = now
        state.current = CocoLiveActivityStore.upsert(prev)
        state.sameClimb = true
      } else {
        // Undo a new climb: delete it
        cur.deleted = true
        cur.updatedAt = now
        CocoLiveActivityStore.upsert(cur)
        state.climbCount = max(0, state.climbCount - 1)
        if isSend(cur.outcome) { state.sendCount = max(0, state.sendCount - 1) }
        state.current = nil
        state.sameClimb = false
      }
      state.lastLogged = "Undone"
      state.undoAvailable = false
      state.undoPrevious = nil
      state.undoToken = nil
      state.undoUntil = nil
    }
    await notifyApp()
    return .result()
  }
}

// Sits behind the whole lock-screen card. iOS opens the app (unlocking) when
// a tap misses every button, so this catches those taps and does nothing.
@available(iOS 17.0, *)
struct CocoIgnoreTapIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Ignore tap"
  static var isDiscoverable: Bool = false

  init() {}

  func perform() async throws -> some IntentResult {
    .result()
  }
}
