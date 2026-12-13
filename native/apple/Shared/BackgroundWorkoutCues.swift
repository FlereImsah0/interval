struct BackgroundCue: Equatable {
    let elapsed: Int64
    let title: String
    let sound: String
}

struct BackgroundCuePlan {
    let cues: [BackgroundCue]
    let partial: Bool
}

extension WorkoutPlan {
    var totalMilliseconds: Int64? {
        guard rounds > 0 else { return nil }
        return (Int64(rounds) * Int64(activeSeconds + restSeconds) - Int64(restSeconds)) * 1000
    }

    // Reserve the final notification, even when the whole sequence does not fit.
    func backgroundCues(after elapsed: Int64, capacity: Int) -> BackgroundCuePlan {
        let finish = totalMilliseconds.flatMap { end in
            end > elapsed ? BackgroundCue(elapsed: end, title: "Workout complete",
                sound: voice ? language.clip("complete.wav") : "cue-complete.wav") : nil
        }
        guard capacity > 0 else { return BackgroundCuePlan(cues: [], partial: true) }
        let available = capacity - (finish == nil ? 0 : 1)
        var cues: [BackgroundCue] = []
        var partial = false
        var phase = phase(at: elapsed)

        queue: while phase.stage != .complete {
            let next = self.phase(at: phase.end)
            var candidates: [BackgroundCue] = []
            if voice {
                // One timed clip per countdown leaves space for every Go/Stop alert.
                // The transition owns the first second, even for one-second rounds.
                for seconds in (1...3).reversed() {
                    let deadline = phase.end - Int64(seconds) * 1000
                    guard deadline > phase.start, deadline > elapsed else { continue }
                    let unit = seconds == 1 ? "second" : "seconds"
                    let clip = ["one", "21", "321"][seconds - 1]
                    candidates.append(BackgroundCue(elapsed: deadline,
                        title: "\(next.stage.label) in \(seconds) \(unit)", sound: language.clip(clip) + ".wav"))
                    break
                }
            }
            if next.stage != .complete {
                let name = voice ? language.clip(next.stage.voiceCue) : "cue-" + next.stage.rawValue
                candidates.append(BackgroundCue(elapsed: phase.end, title: next.stage.label, sound: name + ".wav"))
            }
            for cue in candidates {
                if cues.count == available {
                    partial = true
                    break queue
                }
                cues.append(cue)
            }
            phase = next
        }
        if let finish { cues.append(finish) }
        return BackgroundCuePlan(cues: cues, partial: partial)
    }
}
