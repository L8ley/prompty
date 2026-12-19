import CryptoKit
import Foundation

@main
@MainActor
struct BluetoothTests {
    static func main() async throws {
        try verifyIdentity()
        try verifyWire()
        try await verifyRelay()
    }

    static func verifyIdentity() throws {
        let challenge = BoardChallenge()
        var wire = BoardWire()
        let packet = try wire.receive(challenge.probe())
        guard case .string(let text) = packet.first else { fatalError("Missing probe") }
        let fields = try JSONDecoder().decode([String: String].self, from: Data(text.utf8))
        guard fields["type"] == "probe", let encoded = fields["nonce"], let nonce = Data(base64Encoded: encoded)
        else { fatalError("No challenge") }
        precondition(nonce.count == 32)
        let board = P256.Signing.PrivateKey()
        let key = board.publicKey.x963Representation
        let signature = try board.signature(for: nonce + key)
        let ready = try JSONEncoder().encode(["type": "ready",
                                              "key": key.base64EncodedString(),
                                              "signature": signature.derRepresentation.base64EncodedString()])
        let confirmed = try challenge.verify(ready, pinnedKey: nil)
        let digest = Array(SHA256.hash(data: nonce + key))
        let checksum = UInt32(bigEndian: digest.withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) })
        precondition(confirmed.key == key && confirmed.code == String(format: "%06u", checksum % 1_000_000))
        _ = try challenge.verify(ready, pinnedKey: key)
        do {
            _ = try BoardChallenge().verify(ready, pinnedKey: key)
            fatalError("Replayed challenge accepted")
        } catch BoardChallenge.Failure.invalidProof {}
        do {
            _ = try challenge.verify(ready, pinnedKey: P256.Signing.PrivateKey().publicKey.x963Representation)
            fatalError("Replaced device accepted")
        } catch BoardChallenge.Failure.wrongDevice {}
    }

    static func queueUntilRelease(_ relay: DeviceRelay, frames: Int) throws -> URLSessionWebSocketTask.Message {
        try relay.send(.string(#"{"type":"begin"}"#))
        var wire = BoardWire()
        for i in 0..<frames {
            let audio = Data([2,248,0,UInt8(i)]) + Data(repeating: 0, count: 247)
            for frame in try wire.receive(audio) { try relay.send(frame) }
        }
        return .string(#"{"type":"end","frames":\#(frames)}"#)
    }

    static func verifyRecovery(session: URLSession, request: URLRequest, host: HostClient) async throws {
        let unpaired = BluetoothBridge(host: host)
        UserDefaults.standard.register(defaults: ["pairedPeripheral": ["id": UUID().uuidString]])
        defer { UserDefaults.standard.removeObject(forKey: "devicePaused") }
        let paired = BluetoothBridge(host: host)
        let invalid = BluetoothBridge(host: host)
        invalid.stop(after: BoardWire.Failure.invalidFrame)

        let relay = DeviceRelay(session: session, request: request, snapshot: { _ in }, failed: { fatalError() })
        // Hold the main actor so the writer cannot drain the outbox before release.
        let release = try queueUntilRelease(relay, frames: DeviceRelay.maximumPendingMessages - 1)
        do {
            try relay.send(release)
            fatalError("Release queued on a saturated relay")
        } catch {
            relay.close()
            unpaired.stop(after: error)
            paired.stop(after: error)
        }
        precondition(!paired.isConnecting && paired.status == "Host unavailable", paired.status)
        while !paired.isConnecting { try await Task.sleep(for: .milliseconds(20)) }
        precondition(!unpaired.isConnecting && !invalid.isConnecting)
    }

    static func verifyRelay() async throws {
        let file = URL(fileURLWithPath: CommandLine.arguments[1])
        guard let port = Int(CommandLine.arguments[2]) else { fatalError("Missing port") }
        let request = try HostEndpoint.read(from: file, port: port).request(device: true)
        let session = URLSession(configuration: .ephemeral, delegate: LoopbackOnly(), delegateQueue: nil)
        // An absent endpoint leaves reconnect waiting for the host without starting a Bluetooth scan.
        let host = HostClient(projects: ProjectHost(endpointFile: file, port: port), endpoint: file.appendingPathExtension("missing"))
        try await verifyRecovery(session: session, request: request, host: host)

        let (stream, responses) = AsyncStream<Data>.makeStream()
        let relay = DeviceRelay(session: session, request: request,
                                snapshot: { responses.yield($0) }, failed: { responses.finish() })
        defer { relay.close(); session.invalidateAndCancel() }
        var replies = stream.makeAsyncIterator()
        let initial = await replies.next()
        let snapshot = try BoardWire.message(#"{"type":"snapshot"}"#)
        precondition(initial == snapshot)
        let release = try queueUntilRelease(relay, frames: 50)
        try relay.send(release)
        let reply = await replies.next()
        let receipt = try BoardWire.message(#"{"type":"receipt"}"#)
        precondition(reply == receipt)
    }

    static func verifyWire() throws {
        let text = "{\"type\":\"select\",\"id\":\"é\"}"
        let packet = try BoardWire.message(text)
        precondition(packet[0] == 1 && packet[1] == text.utf8.count && packet[2] == 0)
        for split in 1..<packet.count {
            var wire = BoardWire()
            let start = try wire.receive(packet.prefix(split))
            let end = try wire.receive(packet.suffix(from: split))
            guard start.isEmpty, end.count == 1, case .string(text) = end[0] else { fatalError() }
        }

        var wire = BoardWire()
        var audio = Data([2, 248, 0, 0x78, 0x56, 0x34, 0x12, 254, 255, 0, 0, 0xa1, 0xf7])
        audio += Data(repeating: 0, count: 251 - audio.count)
        let frames = try wire.receive(audio + packet)
        guard frames.count == 2, case .data(let pcm) = frames[0], case .string(text) = frames[1] else { fatalError() }
        precondition(pcm.count == 964 && pcm.prefix(4) == audio[3..<7])
        precondition(pcm[4..<14] == Data([254,255,255,255,252,255,7,0,233,255]))
        for malformed in [Data([0,1,0]), Data([1,1,64]), Data([2,1,0]), Data([1,1,0,255]),
                          Data([1,0,0]), Data([2,248,0])+Data(repeating: 255, count: 248)] {
            var parser = BoardWire()
            do {
                _ = try parser.receive(malformed)
                fatalError("Bad packet accepted")
            } catch BoardWire.Failure.invalidFrame {}
        }
        do {
            _ = try BoardWire.message(String(repeating: "a", count: 16385))
            fatalError("Oversized message accepted")
        } catch BoardWire.Failure.invalidFrame {}
    }
}
