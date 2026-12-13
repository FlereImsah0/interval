import SwiftUI

extension Color {
    static let timerLime = Color(red: 0.80, green: 0.99, blue: 0.28)
    static let timerSky = Color(red: 0.45, green: 0.80, blue: 1)
    static let timerInk = Color(red: 0.03, green: 0.04, blue: 0.09)
}

private enum TimerPage: Hashable {
    case settings, welcome, terms, privacy
}

@MainActor
struct AppleRootView: View {
    @ObservedObject var model: WorkoutModel
    let notice: String?
    let startWorkout: (WorkoutPlan) async -> Void

    @AppStorage("welcomeSeen") private var welcomeSeen = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage("voiceLanguage") private var language = VoiceLanguage.preferred
    @AppStorage("voice") private var voice = false
    @AppStorage("vibration") private var vibration = true
    @State private var path: [TimerPage] = []
    private var isWelcome: Bool { path.last == .welcome }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                Image("icon-192.png", bundle: .main)
                    .resizable()
                    .scaledToFit()
                    .frame(width: 34, height: 34)
                    .accessibilityHidden(true)
                Text("INTERVAL TIMER")
                    .font(.custom("BarlowCondensed-Bold", size: 22, relativeTo: .title3))
                    .tracking(0.7)
                    .lineLimit(1)
                    .minimumScaleFactor(0.65)
                    .accessibilityAddTraits(.isHeader)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 10)
            .padding(.vertical, 4)

            page
                .id(path.last)
                .transition(reduceMotion ? .identity : .opacity.combined(with: .offset(y: 8)))

            if !isWelcome || path.count > 1 {
                HStack {
                    if path.isEmpty {
                        Button { path.append(.settings) } label: { navigationLabel("Settings", icon: "slider.horizontal.3") }
                    } else {
                        Button { goBack() } label: { navigationLabel("Back", icon: "chevron.left") }
                        Button { goHome() } label: { navigationLabel("Home", icon: "house") }
                    }
                }
                .buttonStyle(.borderless)
                .padding(6)
                .background(.ultraThinMaterial, in: Capsule())
                .padding(.horizontal, 8)
                .padding(.bottom, 4)
            }
        }
        .tint(Color.timerLime)
        .environment(\.colorScheme, .dark)
        .background {
            LinearGradient(colors: [Color.timerInk,
                                    Color(red: 0.09, green: 0.11, blue: 0.22)],
                           startPoint: .bottomLeading, endPoint: .topTrailing)
                .ignoresSafeArea()
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.22), value: path)
        .onAppear {
            if !welcomeSeen && path.isEmpty { path = [.welcome] }
        }
    }

    @ViewBuilder
    private var page: some View {
        switch path.last {
        case .settings:
            Form {
                Section("Workout cues") {
                    Picker("Audio", selection: $voice) {
                        Text("Sound").tag(false)
                        Text("Voice").tag(true)
                    }
                    if voice {
                        Picker("Voice language", selection: $language) {
                            Text("Hrvatski").tag(VoiceLanguage.hr)
                            Text("English").tag(VoiceLanguage.en)
                        }
                    }
                    Toggle("Vibration", isOn: $vibration)
                }
                Section("About") {
                    Button("Welcome") { path.append(.welcome) }
                    Button("Terms") { path.append(.terms) }
                    Button("Privacy") { path.append(.privacy) }
                }
            }
            #if os(iOS)
            .scrollContentBackground(.hidden)
            #endif
        case .welcome:
            ScrollView {
                VStack(spacing: 18) {
                    Image("welcome-sports.jpg", bundle: .main)
                        .resizable()
                        .aspectRatio(contentMode: .fit)
                        .mask(LinearGradient(stops: [
                            .init(color: .clear, location: 0), .init(color: .black, location: 0.1),
                            .init(color: .black, location: 0.72), .init(color: .clear, location: 1)
                        ], startPoint: .top, endPoint: .bottom))
                        .accessibilityLabel("Four athletes run, swim, stretch and lift a kettlebell")
                    VStack(spacing: -5) {
                        Text("FIND YOUR")
                        Text("RHYTHM.").foregroundStyle(Color.timerLime)
                    }
                    .font(.custom("BarlowCondensed-Bold", size: 58, relativeTo: .largeTitle))
                    .italic()
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isHeader)
                    .padding(.top, -28)
                    Text("Set your work, rest and rounds. Follow the tones or a spoken countdown through every interval.")
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                    Button { goHome() } label: {
                        HStack {
                            Text("Set up a workout")
                            Spacer()
                            Image(systemName: "arrow.right")
                        }
                        .font(.headline)
                        .foregroundStyle(Color.timerInk)
                        .frame(minHeight: 40)
                    }
                    .buttonStyle(.borderedProminent)
                }
                .padding(10)
                .frame(maxWidth: 560)
                .frame(maxWidth: .infinity)
            }
        case .terms:
            legal("Terms", copy: [
                "Interval Timer helps you time exercise and rest. Use it at your own pace and in a safe place.",
                "The timer is a workout tool. For anything that needs an exact alert, use an appropriate alarm or timer.",
                "Some features depend on your device and settings. You can stop using Interval Timer whenever you like."
            ])
        case .privacy:
            legal("Privacy", copy: [
                "You can use the timer without an account. The app has no ads or analytics trackers.",
                "Settings stay on your device. On iPhone, notification permission lets the timer deliver alerts.",
                "On Apple Watch, Health permission lets the timer run during a workout. The timer discards the workout and does not send health data to us.",
                "You can change permissions in your device settings. If you email us, we use your address and message to answer."
            ])
        case nil:
            TimerScreen(model: model, notice: notice, startWorkout: startWorkout)
        }
    }

    private func goBack() {
        if path.last == .welcome { welcomeSeen = true }
        if !path.isEmpty { path.removeLast() }
    }

    private func goHome() {
        if path.contains(.welcome) { welcomeSeen = true }
        path.removeAll()
    }

    private func navigationLabel(_ title: String, icon: String) -> some View {
        Label(title, systemImage: icon)
            #if os(watchOS)
            .labelStyle(.iconOnly)
            #endif
            .accessibilityLabel(title)
            .frame(maxWidth: .infinity, minHeight: 44)
    }

    private func legal(_ title: String, copy: [String]) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text(title.uppercased()).font(.custom("BarlowCondensed-Bold", size: 32, relativeTo: .title))
                ForEach(copy, id: \.self) { Text($0) }
                Text("Flere's Journey (Adriana Zubović)").font(.footnote.bold())
                if let email = URL(string: "mailto:flere4apps@gmail.com") {
                    Link("flere4apps@gmail.com", destination: email).font(.footnote)
                }
            }
            .padding(10)
        }
    }
}
