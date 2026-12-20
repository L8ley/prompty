import Combine
import Foundation

enum Companion: String, Decodable, CaseIterable {
    case pip = "Pip"
    case tuck = "Tuck"
}

struct Conversation: Decodable, Identifiable {
    enum Activity: String, Decodable {
        case idle, thinking, working, waiting, approval, completed, error, disconnected
    }

    let id, agent, project, name, detail: String
    let state: Activity
    let canTalk: Bool

    var label: (title: String, code: String?) {
        guard let match = name.firstMatch(of: #/ · ([0-9a-f]{6})$/#) else { return (name, nil) }
        return (String(name[..<match.range.lowerBound]), String(match.1))
    }

    func hint(selected: Bool, speech: Bool) -> String {
        guard selected else { return "" }
        if !detail.isEmpty { return detail }
        return speech && !canTalk ? "View only" : ""
    }

    var status: String {
        switch state {
        case .idle: "Ready"
        case .thinking: "Thinking"
        case .working: "Working"
        case .waiting: "Needs input"
        case .approval: "Review needed"
        case .completed: "Finished"
        case .error: "Turn failed"
        case .disconnected: "Offline"
        }
    }
}

struct HostSnapshot: Decodable {
    let companion: Companion
    let selected: String?
    let message: String
    let speech: Bool
    let sessions: [Conversation]
    let providers: [String: String]?

    var selection: Conversation? { sessions.first { $0.id == selected } }
}

@MainActor
final class HostClient: ObservableObject {
    @Published private(set) var snapshot: HostSnapshot?
    @Published private(set) var connectedHost: HostEndpoint?
    var connectedRoots: [String]? { connectedHost?.roots }
    @Published private(set) var notice = ""

    private let projects: ProjectHost
    private let endpoint: URL
    private let port: Int
    private let session = URLSession(configuration: .ephemeral, delegate: LoopbackOnly(), delegateQueue: nil)
    private var socket: URLSessionWebSocketTask?
    private var connection: Task<Void, Never>?
    private var rootChanges: AnyCancellable?
    private static let firstRetryMs = 500
    private static let maximumRetryMs = 10_000

    init(projects: ProjectHost, endpoint: URL = HostEndpoint.file, port: Int = HostEndpoint.port) {
        self.projects = projects
        self.port = port
        self.endpoint = endpoint
        rootChanges = projects.$folders.map(\.availablePaths).removeDuplicates().sink { [weak self] _ in
            self?.reconnect()
        }
    }

    var selection: Conversation? { snapshot?.selection }

    func matches(_ query: String) -> [Conversation] {
        let terms = query.split(whereSeparator: \.isWhitespace)
        return (snapshot?.sessions ?? []).filter { item in
            let fields = [item.project, item.name, item.agent, item.status]
            return terms.allSatisfy { term in fields.contains { $0.localizedCaseInsensitiveContains(String(term)) } }
        }
    }

    func select(_ id: String?) {
        guard let id, id != snapshot?.selected,
              snapshot?.sessions.contains(where: { $0.id == id }) == true else { return }
        send(["type": "select", "id": id])
    }

    func choose(_ companion: Companion) {
        guard let snapshot, companion != snapshot.companion else { return }
        send(["type": "companion", "name": companion.rawValue])
    }

    private func send(_ fields: [String: String]) {
        guard let socket else { return }
        Task {
            do {
                let json = try JSONEncoder().encode(fields)
                try await socket.send(.string(String(decoding: json, as: UTF8.self)))
            } catch {
                socket.cancel()
            }
        }
    }

    func reconnect() {
        connection?.cancel()
        disconnect()
        connection = Task {
            guard !projects.roots.isEmpty else { return }
            var delayMs = Self.firstRetryMs
            while !Task.isCancelled {
                do {
                    let credentials = try HostEndpoint.read(from: endpoint, port: port)
                    guard projects.accepts(credentials) else { throw URLError(.userAuthenticationRequired) }
                    let task = session.webSocketTask(with: try credentials.request())
                    socket = task
                    task.resume()
                    while !Task.isCancelled {
                        let message = try await task.receive()
                        guard task === socket else { return }
                        guard case .string(let json) = message else { throw URLError(.cannotParseResponse) }
                        try receive(Data(json.utf8))
                        if snapshot != nil && connectedHost == nil { connectedHost = credentials }
                        delayMs = Self.firstRetryMs
                    }
                } catch {
                    guard !Task.isCancelled else { return }
                    disconnect()
                    do { try await Task.sleep(for: .milliseconds(delayMs)) } catch { return }
                    delayMs = min(delayMs * 2, Self.maximumRetryMs)
                }
            }
        }
    }

    private func disconnect() {
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        snapshot = nil
        connectedHost = nil
        notice = ""
    }

    private func receive(_ bytes: Data) throws {
        struct Event: Decodable {
            enum Kind: String, Decodable { case snapshot, error }
            let type: Kind
            let message: String?
        }
        let decoder = JSONDecoder()
        let event = try decoder.decode(Event.self, from: bytes)
        switch event.type {
        case .snapshot:
            let next = try decoder.decode(HostSnapshot.self, from: bytes)
            guard Set(next.sessions.map(\.id)).count == next.sessions.count,
                  next.selected == next.selection?.id
            else { throw URLError(.cannotParseResponse) }
            notice = ""
            snapshot = next
        case .error:
            guard let message = event.message else { throw URLError(.cannotParseResponse) }
            notice = message
        }
    }
}
