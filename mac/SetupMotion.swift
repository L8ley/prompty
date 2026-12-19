import Foundation

struct PreviewMotion {
    private let transition: PoseTransition
    fileprivate let started: Date
    private var greeting: SetupMotion?

    init(_ pose: Pose, at date: Date, from previous: PreviewMotion? = nil) {
        started = date
        let visible = previous?.greeting?.playback(at: date) ?? previous
        transition = visible.map { pose_change($0.transition, pose, $0.elapsedMs(at: date)) } ?? pose_still(pose)
    }

    var hasTransition: Bool { transition.duration_ms > 0 }
    var needsTimeline: Bool { transition.pose != OFFLINE || hasTransition }
    var transitionEnd: Date { started.addingTimeInterval(Double(transition.duration_ms) / 1000) }
    var settled: PreviewMotion { PreviewMotion(transition.pose, at: transitionEnd) }

    mutating func greet(_ motion: SetupMotion) {
        guard transition.pose == IDLE && (!hasTransition || greeting != nil) else { return }
        self = motion.phases.rest
        greeting = motion
    }

    func frame(at date: Date) -> Int {
        greeting?.frame(at: date) ?? Int(pose_frame(transition, elapsedMs(at: date), 0, 0))
    }

    private func elapsedMs(at date: Date) -> Int64 {
        Int64((max(0, date.timeIntervalSince(started)) * 1000).rounded())
    }
}

enum SetupMotion: Equatable {
    case welcome(Date)
    case paired(Date)

    func frame(at date: Date) -> Int? {
        playback(at: date)?.frame(at: date)
    }

    fileprivate func playback(at date: Date) -> PreviewMotion? {
        let (start, gesture, rest) = phases
        guard date >= start && date < rest.transitionEnd else { return nil }
        if date < gesture.started { return PreviewMotion(IDLE, at: start) }
        return date < rest.started ? gesture : rest
    }

    fileprivate var phases: (start: Date, gesture: PreviewMotion, rest: PreviewMotion) {
        let start: Date
        let gesture: PreviewMotion
        let release: Date
        switch self {
        case .welcome(let date):
            start = date
            let wave = start.addingTimeInterval(0.25)
            let liftMs = pose_change(pose_still(IDLE), WAITING, 0).duration_ms
            let lift = wave.addingTimeInterval(-Double(liftMs) / 1000)
            gesture = PreviewMotion(WAITING, at: lift, from: PreviewMotion(IDLE, at: start))
            release = wave.addingTimeInterval(Double(GESTURE_MS) / 1000)
        case .paired(let date):
            start = date
            gesture = PreviewMotion(COMPLETED, at: start)
            release = start.addingTimeInterval(1.05)
        }
        return (start, gesture, PreviewMotion(IDLE, at: release, from: gesture))
    }
}
