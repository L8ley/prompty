import Foundation

@main
@MainActor
struct ClientTests {
    static func waitFor(_ condition: () -> Bool) async throws {
        while !condition() { try await Task.sleep(for: .milliseconds(20)) }
    }

    static func verifySetupMotion() {
        let start = Date()
        let wave = SetupMotion.welcome(start)
        let success = SetupMotion.paired(start)
        precondition(wave.frame(at: start) == Int(IDLE.rawValue))
        let greeting = start.addingTimeInterval(0.45)
        precondition(wave.frame(at: greeting) == Int(sprite_index(WAITING, 200, 0, 0)))
        precondition(success.frame(at: greeting) == Int(sprite_index(COMPLETED, 450, 0, 0)))
        precondition(success.frame(at: start.addingTimeInterval(1)) == Int(COMPLETED.rawValue))
        for motion in [wave, success] {
            precondition(motion.frame(at: start.addingTimeInterval(-0.1)) == nil)
            precondition(motion.frame(at: start.addingTimeInterval(1.5)) == nil)
            var preview = PreviewMotion(IDLE, at: start.addingTimeInterval(-3.8))
            preview.greet(motion)
            precondition(preview.frame(at: greeting) == motion.frame(at: greeting))
            precondition(preview.frame(at: start.addingTimeInterval(1.5)) == Int(IDLE.rawValue))
            var typing = PreviewMotion(WORKING, at: greeting, from: preview)
            typing.greet(motion)
            precondition(typing.frame(at: greeting) == preview.frame(at: greeting))
            precondition(typing.frame(at: typing.transitionEnd) == Int(TYPING_START))
            precondition(typing.transitionEnd < start.addingTimeInterval(1))
            let idle = PreviewMotion(IDLE, at: typing.transitionEnd, from: typing.settled)
            precondition(idle.frame(at: idle.transitionEnd) == Int(IDLE.rawValue))
        }
        for elapsed in [0.15, 1.15] {
            let date = start.addingTimeInterval(elapsed)
            guard let frame = wave.frame(at: date) else { preconditionFailure() }
            precondition(frame >= Int(TRANSITION_START) && frame < Int(SPRITES))
        }
    }

    static func verifyPreviewMotion() {
        let start = Date(timeIntervalSinceReferenceDate: 0)
        let idle = PreviewMotion(IDLE, at: start)
        let typing = PreviewMotion(WORKING, at: start, from: idle)
        let interrupted = start.addingTimeInterval(0.1)
        let frame = typing.frame(at: interrupted)
        precondition(frame >= Int(TRANSITION_START) && frame < Int(SPRITES))
        precondition(typing.frame(at: start.addingTimeInterval(-1)) == typing.frame(at: start))
        precondition(typing.frame(at: typing.transitionEnd) == Int(TYPING_START))
        let later = typing.transitionEnd.addingTimeInterval(0.125)
        precondition(!typing.settled.hasTransition && typing.settled.needsTimeline)
        precondition(typing.settled.frame(at: later) == Int(sprite_index(WORKING, 125, 0, 0)))
        let offline = PreviewMotion(OFFLINE, at: interrupted, from: typing)
        precondition(offline.needsTimeline && offline.frame(at: interrupted) == frame)
        precondition(offline.frame(at: offline.transitionEnd) == Int(OFFLINE.rawValue))
        precondition(!offline.settled.needsTimeline)
    }

    static func main() async throws {
        verifySetupMotion()
        verifyPreviewMotion()
        let endpoint = URL(filePath: CommandLine.arguments[1])
        guard let port = Int(CommandLine.arguments[2]) else { preconditionFailure() }
        let valid = try HostEndpoint.read(from: endpoint, port: port)
        let device = try valid.request(device: true)
        precondition(device.url?.absoluteString == "ws://127.0.0.1:\(port)/device")
        precondition(device.value(forHTTPHeaderField: "Origin") == nil)
        for path in CommandLine.arguments.dropFirst(4) {
            precondition((try? HostEndpoint.read(from: URL(filePath: path), port: port)) == nil)
        }

        let session = URLSession(configuration: .ephemeral, delegate: LoopbackOnly(), delegateQueue: nil)
        let board = session.webSocketTask(with: device)
        board.resume()
        guard case .string(let first) = try await board.receive() else { preconditionFailure() }
        let snapshot = try JSONDecoder().decode(HostSnapshot.self, from: Data(first.utf8))
        precondition(snapshot.sessions.count == 2)
        board.cancel(with: .goingAway, reason: nil)
        session.invalidateAndCancel()

        let empty = ProjectHost(endpointFile: endpoint.appendingPathExtension("missing"), port: port)
        precondition(empty.managesHost && empty.roots.isEmpty)
        let managed = HostClient(projects: empty, endpoint: endpoint, port: port)
        try await Task.sleep(for: .milliseconds(400))
        if managed.snapshot != nil { throw URLError(.userAuthenticationRequired) }

        let temporary = [ProjectFolder(path: "/tmp")]
        precondition(temporary.matchesSharedPaths(["/private/tmp"]))
        precondition(!temporary.matchesSharedPaths(["/private/tmp/Other"]))
        precondition(!temporary.matchesSharedPaths(["/tmp", "/tmp/Other"]))
        var folders = [ProjectFolder]()
        let folder = endpoint.deletingLastPathComponent().appending(path: "Calendar")
        folders.share([folder, folder])
        precondition(folders.count == 1 && folders[0].isShared)
        folders[0].isShared = false
        let parent = ProjectFolder(path: folder.deletingLastPathComponent().path)
        let sibling = ProjectFolder(path: parent.path + "2")
        precondition([parent, folders[0]].coveringFolder(for: folders[0]) == parent)
        precondition([sibling, folders[0]].coveringFolder(for: folders[0]) == nil)
        precondition([parent].coveringFolder(for: parent) == nil)
        precondition([ProjectFolder(path: parent.path, isShared: false)].coveringFolder(for: folders[0]) == nil)
        empty.apply(folders)
        let restored = ProjectHost(endpointFile: endpoint.appendingPathExtension("missing"), port: port)
        precondition(restored.roots.isEmpty && restored.folders == folders)
        folders.share([folder])
        precondition(folders.count == 1 && folders[0].isShared)
        empty.apply([])
        precondition(empty.folders.isEmpty)
        let terminal = ProjectHost(endpointFile: endpoint, port: port)
        precondition(!terminal.managesHost && terminal.roots == valid.roots)
        terminal.apply(folders)
        precondition(terminal.roots == valid.roots)
        let stale = ProjectHost(endpointFile: endpoint, port: port)
        stale.useSavedProjects()
        precondition(stale.managesHost && stale.roots.isEmpty && !stale.accepts(valid))

        let client = HostClient(projects: terminal, endpoint: endpoint, port: port)
        try await waitFor { client.snapshot?.sessions.count == 2 }
        guard let sessions = client.snapshot?.sessions else { preconditionFailure() }
        precondition(client.selection == nil)
        precondition(client.matches(" calendar   EDIT ").map(\.id) == [sessions[1].id])
        precondition(client.matches("review needed").map(\.id) == [sessions[0].id])
        precondition(client.matches("claude").isEmpty)
        precondition(client.matches("CODEX").count == 2)
        precondition(client.matches("  ").count == 2)
        let tagged = Conversation(id: "other", agent: "Codex", project: "App",
                                  name: "Fix search · bd301a", detail: "", state: .idle, canTalk: true)
        precondition(tagged.label.title == "Fix search" && tagged.label.code == "bd301a")
        precondition(sessions[0].label.code == nil && sessions[0].label.title == "Review")
        let review = Conversation(id: "review", agent: "Codex", project: "App", name: "Edit",
                                  detail: "Review on your computer", state: .approval, canTalk: false)
        precondition(review.hint(selected: false, speech: true).isEmpty)
        precondition(review.hint(selected: true, speech: true) == review.detail)
        let unknown = Conversation(id: "other", agent: "Codex", project: "App", name: "Edit",
                                   detail: "", state: .idle, canTalk: false)
        precondition(unknown.hint(selected: false, speech: true).isEmpty)
        precondition(unknown.hint(selected: true, speech: true) == "View only")
        precondition(unknown.hint(selected: true, speech: false).isEmpty)
        precondition(tagged.hint(selected: true, speech: true).isEmpty)
        client.select(sessions[0].id)
        try await waitFor { client.selection?.name == "Review" }
        precondition(client.selection?.state == .approval)
        client.select(sessions[1].id)
        try await waitFor { client.selection?.name == "Edit" }
        precondition(client.selection?.state == .idle)

        let retired = endpoint.appendingPathExtension("retired")
        try FileManager.default.moveItem(at: endpoint, to: retired)
        client.reconnect()
        precondition(client.snapshot == nil && client.connectedHost == nil)
        try await Task.sleep(for: .milliseconds(50))
        let reopened = URL(filePath: CommandLine.arguments[3])
        try FileManager.default.moveItem(at: reopened, to: endpoint)
        try await waitFor { client.selection?.name == "Edit" }
        precondition(client.connectedRoots == [endpoint.deletingLastPathComponent().appending(path: "Calendar").path])
        client.choose(.tuck)
        try await waitFor { client.snapshot?.companion == .tuck }
        precondition(client.selection?.name == "Edit")
        client.select(sessions[0].id)
        try await waitFor { client.snapshot?.message == "Unlock your computer to continue." }
        precondition(client.selection == nil && client.snapshot?.sessions.isEmpty == true)
    }
}
