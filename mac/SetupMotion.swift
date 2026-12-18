import Foundation

enum SetupMotion {
    case welcome(Date)
    case paired(Date)

    func frame(at date: Date) -> Int? {
        switch self {
        case .welcome(let start):
            let elapsed = date.timeIntervalSince(start)
            let settle = 0.25
            let waveDuration = 0.8
            guard elapsed >= 0, elapsed < settle + waveDuration else { return nil }
            guard elapsed >= settle else { return Int(IDLE.rawValue) }
            return Int(sprite_index(WAITING, Int64((elapsed - settle) * 1000), 0, 0))
        case .paired(let start):
            let elapsed = date.timeIntervalSince(start)
            let celebrationDuration = 1.25
            guard elapsed >= 0, elapsed < celebrationDuration else { return nil }
            return Int(sprite_index(COMPLETED, Int64(elapsed * 1000), 0, 0))
        }
    }
}
