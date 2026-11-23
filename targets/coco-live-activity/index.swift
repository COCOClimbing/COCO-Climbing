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

private func color(hex: String) -> Color {
  var s = hex
  if s.hasPrefix("#") { s.removeFirst() }
  let v = UInt64(s, radix: 16) ?? 0x888888
  return Color(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
}

struct CocoSessionLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: CocoSessionAttributes.self) { context in
      LockScreenView(context: context)
        .activityBackgroundTint(Color.black.opacity(0.85))
        .activitySystemActionForegroundColor(.white)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          SessionSummary(state: context.state).padding(.leading, 4)
        }
        DynamicIslandExpandedRegion(.trailing) {
          SessionTimer(startedAt: context.attributes.startedAt).padding(.trailing, 4)
        }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(spacing: 8) {
            GradeAndColorRow(context: context)
            OutcomeRow()
          }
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
    Text(startedAt, style: .timer)
      .monospacedDigit()
      .multilineTextAlignment(.trailing)
      .frame(maxWidth: 70, alignment: .trailing)
  }
}

struct SessionSummary: View {
  let state: CocoSessionAttributes.ContentState
  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(state.climbTypeLabel.uppercased())
        .font(.caption2.weight(.heavy))
        .foregroundStyle(accent)
      if let last = state.lastLogged {
        Text("Logged \(last)").font(.caption.weight(.semibold)).foregroundStyle(sendGreen).lineLimit(1)
      } else {
        Text("\(state.climbCount) \(state.climbCount == 1 ? "climb" : "climbs") · \(state.sendCount) \(state.sendCount == 1 ? "send" : "sends")")
          .font(.caption.weight(.semibold))
          .lineLimit(1)
      }
    }
  }
}

struct LockScreenView: View {
  let context: ActivityViewContext<CocoSessionAttributes>
  var body: some View {
    VStack(spacing: 8) {
      HStack(alignment: .firstTextBaseline) {
        SessionSummary(state: context.state)
        Spacer()
        SessionTimer(startedAt: context.attributes.startedAt)
          .font(.title3.weight(.bold))
      }
      GradeAndColorRow(context: context)
      OutcomeRow()
    }
    .foregroundStyle(.white)
    .padding(14)
  }
}

struct GradeAndColorRow: View {
  let context: ActivityViewContext<CocoSessionAttributes>
  var body: some View {
    let state = context.state
    let attrs = context.attributes
    let grade = state.grades.indices.contains(state.gradeIndex) ? state.grades[state.gradeIndex] : "–"
    HStack(spacing: 8) {
      HStack(spacing: 0) {
        Button(intent: CocoStepGradeIntent(step: -1)) {
          Image(systemName: "minus").font(.body.bold()).frame(width: 40, height: 34)
        }
        .buttonStyle(.plain)
        .disabled(state.gradeIndex <= 0)
        Text(grade)
          .font(.title3.weight(.heavy))
          .monospacedDigit()
          .frame(minWidth: 54)
          .contentTransition(.numericText())
        Button(intent: CocoStepGradeIntent(step: 1)) {
          Image(systemName: "plus").font(.body.bold()).frame(width: 40, height: 34)
        }
        .buttonStyle(.plain)
        .disabled(state.gradeIndex >= state.grades.count - 1)
      }
      .background(Color.white.opacity(0.12), in: Capsule())

      if attrs.indoor {
        let has = attrs.colorIds.indices.contains(state.colorIndex)
        Button(intent: CocoCycleHoldColorIntent()) {
          HStack(spacing: 6) {
            Circle()
              .fill(has ? color(hex: attrs.colorHexes[state.colorIndex]) : Color.clear)
              .overlay(Circle().strokeBorder(Color.white.opacity(has ? 0.35 : 0.6), style: StrokeStyle(lineWidth: 1.5, dash: has ? [] : [3, 2])))
              .frame(width: 18, height: 18)
            Text(has ? attrs.colorLabels[state.colorIndex] : "Color")
              .font(.subheadline.weight(.semibold))
              .lineLimit(1)
          }
          .padding(.horizontal, 12)
          .frame(maxWidth: .infinity, minHeight: 34)
          .background(Color.white.opacity(0.12), in: Capsule())
        }
        .buttonStyle(.plain)
      } else {
        Spacer(minLength: 0)
      }
    }
  }
}

struct OutcomeRow: View {
  var body: some View {
    HStack(spacing: 8) {
      OutcomeButton(outcome: "flash", label: "Flash", tint: flashYellow)
      OutcomeButton(outcome: "send", label: "Send", tint: sendGreen)
      OutcomeButton(outcome: "attempt", label: "Attempt", tint: attemptBlue)
    }
  }
}

struct OutcomeButton: View {
  let outcome: String
  let label: String
  let tint: Color
  var body: some View {
    Button(intent: CocoLogClimbIntent(outcome: outcome)) {
      Text(label)
        .font(.subheadline.weight(.bold))
        .foregroundStyle(.black)
        .frame(maxWidth: .infinity, minHeight: 34)
        .background(tint, in: Capsule())
    }
    .buttonStyle(.plain)
  }
}
