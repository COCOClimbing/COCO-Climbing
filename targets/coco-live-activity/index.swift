import WidgetKit
import SwiftUI
import ActivityKit
import AppIntents

@main
struct CocoWidgetBundle: WidgetBundle {
  var body: some Widget {
    CocoSessionLiveActivity()
  }
}

private let accent = Color(red: 0xBF / 255, green: 0x5F / 255, blue: 0x29 / 255)
private let sendGreen = Color(red: 0x4C / 255, green: 0xAF / 255, blue: 0x72 / 255)
private let flashYellow = Color(red: 0xF5 / 255, green: 0xC8 / 255, blue: 0x42 / 255)
private let attemptBlue = Color(red: 0x4A / 255, green: 0x90 / 255, blue: 0xD9 / 255)
private let chip = Color.white.opacity(0.12)

private func color(hex: String) -> Color {
  var s = hex
  if s.hasPrefix("#") { s.removeFirst() }
  let v = UInt64(s, radix: 16) ?? 0x888888
  return Color(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
}

typealias CocoContext = ActivityViewContext<CocoSessionAttributes>

struct CocoSessionLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: CocoSessionAttributes.self) { context in
      LockScreenView(context: context)
        // Snap to each update instead of iOS's default crossfade
        .contentTransition(.identity)
        .transaction { $0.animation = nil }
        .activityBackgroundTint(Color.black.opacity(0.85))
        .activitySystemActionForegroundColor(.white)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          SessionSummary(state: context.state).padding(.leading, 4)
        }
        DynamicIslandExpandedRegion(.trailing) {
          HStack(spacing: 6) {
            UndoButton(state: context.state)
            SessionTimer(startedAt: context.attributes.startedAt)
          }
          .padding(.trailing, 4)
        }
        DynamicIslandExpandedRegion(.bottom) {
          Controls(context: context, large: false)
        }
      } compactLeading: {
        HStack(spacing: 3) {
          Image(systemName: "figure.climbing").foregroundStyle(accent)
          Text("\(context.state.climbCount)").font(.caption.bold()).monospacedDigit()
        }
      } compactTrailing: {
        SessionTimer(startedAt: context.attributes.startedAt).font(.caption.bold())
      } minimal: {
        Text("\(context.state.climbCount)").font(.caption.bold()).foregroundStyle(accent)
      }
      .keylineTint(accent)
    }
  }
}

struct SessionTimer: View {
  let startedAt: Date
  var body: some View {
    // A counting-up h:mm:ss clock. Never truncated: siblings give way instead.
    Text(timerInterval: startedAt...Date.distantFuture, countsDown: false)
      .monospacedDigit()
      .lineLimit(1)
      .multilineTextAlignment(.trailing)
      .frame(width: 64, alignment: .trailing)
      .layoutPriority(2)
  }
}

struct SessionSummary: View {
  let state: CocoSessionAttributes.ContentState
  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      Text("\(state.climbTypeLabel.uppercased()) · \(state.climbCount) \(state.climbCount == 1 ? "CLIMB" : "CLIMBS") · \(state.sendCount) \(state.sendCount == 1 ? "SEND" : "SENDS")")
        .font(.caption2.weight(.heavy))
        .foregroundStyle(accent)
        .lineLimit(1)
      Text(state.lastLogged.map { $0 == "Undone" ? state.cfg.label("undone", "Undone") : "\(state.cfg.label("logged", "Logged")) \($0)" }
           ?? state.cfg.label("hint", "Tap an outcome to log"))
        .font(.caption.weight(.semibold))
        .foregroundStyle(state.lastLogged == nil ? Color.white.opacity(0.6) : sendGreen)
        .lineLimit(1)
    }
  }
}

// Lock-screen header: one line, so the buttons get the height
struct SlimHeader: View {
  let context: CocoContext
  var body: some View {
    let state = context.state
    HStack(alignment: .center, spacing: 6) {
      Text("\(state.climbCount) \(state.climbCount == 1 ? "CLIMB" : "CLIMBS") · \(state.sendCount) \(state.sendCount == 1 ? "SEND" : "SENDS")")
        .font(.caption2.weight(.heavy))
        .foregroundStyle(accent)
        .lineLimit(1)
        .fixedSize()
      Text(state.lastLogged.map { $0 == "Undone" ? state.cfg.label("undone", "Undone") : "\(state.cfg.label("logged", "Logged")) \($0)" }
           ?? state.cfg.label("hint", "Tap an outcome to log"))
        .font(.caption2.weight(.semibold))
        .foregroundStyle(state.lastLogged == nil ? Color.white.opacity(0.6) : sendGreen)
        .lineLimit(1)
        .truncationMode(.tail)
      Spacer(minLength: 0)
      UndoButton(state: state, height: 20)
      SessionTimer(startedAt: context.attributes.startedAt)
        .font(.footnote.weight(.bold))
    }
    .frame(height: 20)
  }
}

struct UndoButton: View {
  let state: CocoSessionAttributes.ContentState
  var height: CGFloat = 26
  var body: some View {
    if state.undoAvailable == true {
      Button(intent: CocoUndoLogIntent()) {
        Label(state.cfg.label("undo", "Undo"), systemImage: "arrow.uturn.backward")
          .font(.caption.weight(.bold))
          .padding(.horizontal, 10)
          .frame(height: height)
          .background(Color.white.opacity(0.2), in: Capsule())
      }
      .buttonStyle(.plain)
    }
  }
}

struct LockScreenView: View {
  let context: CocoContext
  var body: some View {
    ZStack {
      TapCatcher()
      // iOS caps the lock-screen card at 160 pt and clips anything taller:
      // 6 + 20 header + 3 + 44 grade + 3 + 30 colors + 3 + 44 outcomes + 6 = 159
      VStack(spacing: 3) {
        SlimHeader(context: context)
        Controls(context: context, large: true)
      }
      .foregroundStyle(.white)
      .padding(.horizontal, 14)
      .padding(.vertical, 6)
    }
  }
}

// A do-nothing button filling the card behind the controls, so a tap that
// misses them doesn't open (and unlock into) the app.
struct TapCatcher: View {
  var body: some View {
    Button(intent: CocoIgnoreTapIntent()) {
      Rectangle()
        .fill(Color.white.opacity(0.001))
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
}

// large: the lock screen (44 pt touch targets). The Dynamic Island's expanded
// view has the same 160 pt cap but also a header row, so it stays compact.
struct Controls: View {
  let context: CocoContext
  var large: Bool
  var body: some View {
    VStack(spacing: large ? 3 : 6) {
      HStack(spacing: 8) {
        GradeStepper(context: context, large: large)
        if context.state.cfg.showSameClimb {
          SameOrNewToggle(state: context.state, large: large)
        } else {
          Spacer(minLength: 0)
        }
      }
      if context.attributes.indoor && context.state.cfg.showColors {
        ColorStrip(context: context, large: large)
      }
      OutcomeRow(state: context.state, large: large)
    }
  }
}

struct GradeStepper: View {
  let context: CocoContext
  var large: Bool
  var body: some View {
    let side: CGFloat = large ? 44 : 36
    let tall: CGFloat = large ? 44 : 28
    let state = context.state
    let same = state.cfg.showSameClimb && state.sameClimb == true && state.current != nil
    // On "Same climb" the stepper shows that climb's grade
    let grade = same ? state.current!.grade
      : (state.grades.indices.contains(state.gradeIndex) ? state.grades[state.gradeIndex] : "–")
    HStack(spacing: 0) {
      Button(intent: CocoStepGradeIntent(step: -1)) {
        Image(systemName: "minus").font(large ? .title3.bold() : .callout.bold()).frame(width: side, height: tall).contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .disabled(state.gradeIndex <= 0)
      // Fixed width so "V10" / "5.13d" don't push the toggle around
      Text(grade)
        .font(large ? .title.weight(.heavy) : .title3.weight(.heavy))
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        .frame(width: large ? 72 : 50)
      Button(intent: CocoStepGradeIntent(step: 1)) {
        Image(systemName: "plus").font(large ? .title3.bold() : .callout.bold()).frame(width: side, height: tall).contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .disabled(state.gradeIndex >= state.grades.count - 1)
    }
    .background(chip, in: Capsule())
  }
}

// "New climb" logs a fresh entry; "Same climb" adds a go to the last one
struct SameOrNewToggle: View {
  let state: CocoSessionAttributes.ContentState
  var large: Bool
  var body: some View {
    let hasCurrent = state.current != nil
    let same = state.sameClimb == true && hasCurrent
    HStack(spacing: 2) {
      Button(intent: CocoSetSameClimbIntent(same: false)) {
        segment(state.cfg.label("newClimb", "New climb"), selected: !same)
      }
      .buttonStyle(.plain)
      Button(intent: CocoSetSameClimbIntent(same: true)) {
        segment(state.cfg.label("sameClimb", "Same climb"), selected: same)
      }
      .buttonStyle(.plain)
      .disabled(!hasCurrent)
      .opacity(hasCurrent ? 1 : 0.4)
    }
    .padding(2)
    .background(chip, in: Capsule())
  }

  private func segment(_ text: String, selected: Bool) -> some View {
    Text(text)
      .font(large ? .subheadline.weight(.bold) : .caption.weight(.bold))
      .lineLimit(1)
      .minimumScaleFactor(0.8)
      .foregroundStyle(selected ? Color.black : Color.white)
      .frame(maxWidth: .infinity, minHeight: large ? 40 : 24)
      .background(selected ? Color.white : Color.clear, in: Capsule())
  }
}

// Every hold color as a dot: one tap picks it, tapping it again clears it
struct ColorStrip: View {
  let context: CocoContext
  var large: Bool
  var body: some View {
    let dot: CGFloat = large ? 26 : 16
    let picked: CGFloat = large ? 24 : 20
    let row: CGFloat = large ? 30 : 24
    let attrs = context.attributes
    let state = context.state
    let same = state.cfg.showSameClimb && state.sameClimb == true && state.current != nil
    let selectedId = same ? state.current!.holdColor
      : (attrs.colorIds.indices.contains(state.colorIndex) ? attrs.colorIds[state.colorIndex] : nil)
    HStack(spacing: 0) {
      ForEach(attrs.colorIds.indices, id: \.self) { i in
        let selected = attrs.colorIds[i] == selectedId
        Button(intent: CocoSetHoldColorIntent(index: i)) {
          Circle()
            .fill(color(hex: attrs.colorHexes[i]))
            .overlay(Circle().strokeBorder(Color.white.opacity(0.35), lineWidth: 1))
            .frame(width: selected ? picked : dot, height: selected ? picked : dot)
            .padding(selected ? 3 : 2)
            .overlay(Circle().strokeBorder(selected ? Color.white : Color.clear, lineWidth: 2))
            .frame(maxWidth: .infinity, minHeight: row, maxHeight: row)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
      }
    }
  }
}

struct OutcomeRow: View {
  let state: CocoSessionAttributes.ContentState
  var large: Bool
  var body: some View {
    let cfg = state.cfg
    let same = cfg.showSameClimb && state.sameClimb == true && state.current != nil
    HStack(spacing: 8) {
      if cfg.showFlash {
        // You can't flash a climb you've already tried
        OutcomeButton(outcome: "flash", label: cfg.label("flash", "Flash"), tint: flashYellow, large: large)
          .disabled(same)
          .opacity(same ? 0.35 : 1)
      }
      OutcomeButton(outcome: "send", label: cfg.label("send", "Send"), tint: sendGreen, large: large)
      OutcomeButton(outcome: "attempt", label: same ? cfg.label("attemptSame", "+1 Attempt") : cfg.label("attempt", "Attempt"), tint: attemptBlue, large: large)
    }
  }
}

struct OutcomeButton: View {
  let outcome: String
  let label: String
  let tint: Color
  var large: Bool
  var body: some View {
    Button(intent: CocoLogClimbIntent(outcome: outcome)) {
      Text(label)
        .font(large ? .headline.weight(.bold) : .subheadline.weight(.bold))
        .lineLimit(1)
        .minimumScaleFactor(0.8)
        .foregroundStyle(.black)
        .frame(maxWidth: .infinity, minHeight: large ? 44 : 30, maxHeight: large ? 44 : 30)
        .background(tint, in: Capsule())
    }
    .buttonStyle(.plain)
  }
}
