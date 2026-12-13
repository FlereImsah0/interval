import SwiftUI

@MainActor
struct TimerScreen: View {
    @ObservedObject var model: WorkoutModel
    let notice: String?
    let startWorkout: (WorkoutPlan) async -> Void
    @State private var starting = false
    @AppStorage("activeSeconds") private var active = 30
    @AppStorage("restSeconds") private var rest = 10
    @AppStorage("rounds") private var rounds = 10
    @AppStorage("voiceLanguage") private var language = VoiceLanguage.preferred
    @AppStorage("voice") private var voice = false
    @AppStorage("vibration") private var vibration = true
    @State private var invalid = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var plan: WorkoutPlan? {
        WorkoutPlan(activeSeconds: active, restSeconds: rest, rounds: rounds,
                    voice: voice, vibration: vibration, language: language)
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                if let state = model.snapshot {
                    liveClock(state)
                } else {
                    if let plan {
                        let time = plan.totalMilliseconds.map { formatRemaining($0) } ?? "∞"
                        let work = Double(plan.activeSeconds * max(1, rounds))
                        let recovery = Double(plan.restSeconds * (rounds == 0 ? 1 : rounds - 1))
                        clock(title: "Total time", time: time, caption: rounds == 0 ? "Unlimited" :
                              "\(rounds) \(rounds == 1 ? "round" : "rounds")",
                              progress: work / (work + recovery), accent: .timerLime, track: .timerSky)
                    }
                    Text("WORKOUT SETUP")
                        .font(.custom("BarlowCondensed-Bold", size: 24, relativeTo: .title2))
                        .frame(maxWidth: .infinity, alignment: .leading)
                    duration("Active (seconds)", value: $active, range: 1...86_400, color: .timerLime)
                    duration("Rest (seconds)", value: $rest, range: 0...86_400, color: .timerSky)
                    duration("Rounds (0 for unlimited)", value: $rounds, range: 0...9999, color: .white)
                    if invalid && plan == nil {
                        Text("Set at least one active second, up to 24 hours per round and 0–9999 rounds.")
                            .font(.footnote)
                    }
                    action("Start workout", icon: "play.fill") {
                        invalid = plan == nil
                        if let plan {
                            starting = true
                            Task {
                                await startWorkout(plan)
                                starting = false
                            }
                        }
                    }
                    .disabled(starting)
                }
                if let notice { Text(notice).font(.footnote).foregroundStyle(.secondary) }
            }
            .padding(12)
            .frame(maxWidth: 480)
            .frame(maxWidth: .infinity)
            .animation(reduceMotion ? nil : .easeInOut(duration: 0.24), value: model.snapshot?.phase.stage)
        }
        .id(model.snapshot != nil)
        #if os(iOS)
        .scrollDismissesKeyboard(.immediately)
        #endif
    }

    @ViewBuilder
    private func liveClock(_ state: WorkoutSnapshot) -> some View {
        let phase = state.phase
        let finished = phase.stage == .complete
        let amount = Double(state.remaining) / Double(max(1, phase.end - phase.start))
        let color: Color = state.paused ? .white : phase.stage == .rest ? .timerSky : .timerLime
        clock(title: state.paused ? "Paused" : phase.stage.label,
              time: formatRemaining(finished ? phase.end : state.remaining),
              caption: "Round \(phase.round)", progress: finished ? 1 : amount,
              accent: color, track: .white.opacity(0.12))
        if !finished {
            action(state.paused ? "Resume" : "Pause", icon: state.paused ? "play.fill" : "pause.fill") {
                model.togglePause()
            }
        }
        Button(finished ? "Done" : "End workout") { model.stop() }
            .buttonStyle(.bordered)
    }

    private func clock(title: String, time: String, caption: String, progress: Double,
                       accent: Color, track: Color) -> some View {
        ZStack {
            Circle().strokeBorder(track, lineWidth: 8)
            Circle().inset(by: 4).trim(from: 0, to: CGFloat(progress))
                .stroke(accent, lineWidth: 8)
                .rotationEffect(.degrees(-90))
                .animation(reduceMotion ? nil : .linear(duration: 0.1), value: progress)
            VStack(spacing: 0) {
                Text(title.uppercased()).foregroundStyle(accent).font(.caption.bold())
                Text(time)
                    .font(.custom("BarlowCondensed-Bold", size: 72, relativeTo: .largeTitle))
                    .monospacedDigit()
                Text(caption).font(.caption).foregroundStyle(.secondary)
            }
            .lineLimit(1)
            .minimumScaleFactor(0.28)
            .padding(20)
        }
        .aspectRatio(1, contentMode: .fit)
        .frame(maxWidth: 272)
    }

    private func action(_ title: String, icon: String, perform: @escaping () -> Void) -> some View {
        Button(action: perform) {
            Label(title, systemImage: icon)
                .foregroundStyle(Color.timerInk)
                .font(.headline)
                .frame(maxWidth: .infinity, minHeight: 38)
        }
        .buttonStyle(.borderedProminent)
    }

    private func duration(_ label: String, value: Binding<Int>, range: ClosedRange<Int>, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.caption.bold()).foregroundStyle(color)
            #if os(watchOS)
            Stepper(value: value, in: range) { Text("\(value.wrappedValue)") }
                .accessibilityLabel(label)
            #else
            HStack {
                TextField(label, value: value, format: .number.grouping(.never))
                    .keyboardType(.numberPad)
                    .font(.title2.bold())
                    .accessibilityLabel(label)
                Stepper(label, value: value, in: range).labelsHidden()
            }
            #endif
        }
        .padding(12)
        .background(color.opacity(0.08), in: RoundedRectangle(cornerRadius: 18))
    }
}
