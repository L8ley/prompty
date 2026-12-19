import Foundation

@MainActor
final class DeviceRelay {
    static let maximumPendingMessages = 150

    private let socket: URLSessionWebSocketTask
    private let outbox: AsyncStream<URLSessionWebSocketTask.Message>.Continuation
    private var reader: Task<Void, Never>?
    private var writer: Task<Void, Never>?

    init(session: URLSession, request: URLRequest,
         snapshot: @escaping (Data) -> Void, failed: @escaping () -> Void) {
        let socket = session.webSocketTask(with: request)
        self.socket = socket
        // One ordered writer keeps release behind all preceding 20 ms frames.
        let (stream, continuation) = AsyncStream<URLSessionWebSocketTask.Message>
            .makeStream(bufferingPolicy: .bufferingOldest(Self.maximumPendingMessages))
        outbox = continuation
        socket.resume()
        writer = Task {
            do {
                for await message in stream {
                    try Task.checkCancellation()
                    try await socket.send(message)
                }
            } catch {
                if !Task.isCancelled { failed() }
            }
        }
        reader = Task {
            do {
                while !Task.isCancelled {
                    let reply = try await socket.receive()
                    try Task.checkCancellation()
                    guard case .string(let text) = reply else { throw BoardWire.Failure.invalidFrame }
                    snapshot(try BoardWire.message(text))
                }
            } catch {
                if !Task.isCancelled { failed() }
            }
        }
    }

    func send(_ message: URLSessionWebSocketTask.Message) throws {
        guard case .enqueued = outbox.yield(message) else { throw URLError(.networkConnectionLost) }
    }

    func close() {
        reader?.cancel()
        writer?.cancel()
        outbox.finish()
        socket.cancel(with: .goingAway, reason: nil)
    }
}
