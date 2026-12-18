import Foundation

struct BoardWire {
    enum Failure: Error { case invalidFrame }

    static let payloadLimit = 16 * 1024
    private static let samplesPerFrame = 480
    private static let audioBytes = 8 + samplesPerFrame / 2
    private var bytes = Data()

    static func message(_ text: String) throws -> Data {
        let payload = Data(text.utf8)
        guard (1...payloadLimit).contains(payload.count) else { throw Failure.invalidFrame }
        return Data([1, UInt8(payload.count & 255), UInt8(payload.count >> 8)]) + payload
    }

    mutating func receive(_ fragment: Data) throws -> [URLSessionWebSocketTask.Message] {
        bytes.append(fragment)
        var messages: [URLSessionWebSocketTask.Message] = []
        while bytes.count >= 3 {
            let start = bytes.startIndex
            let type = bytes[start]
            let length = Int(bytes[start+1]) | Int(bytes[start+2]) << 8
            guard (type == 1 && (1...Self.payloadLimit).contains(length)) ||
                  (type == 2 && length == Self.audioBytes) else { throw Failure.invalidFrame }
            guard bytes.count >= length + 3 else { break }
            let body = bytes[(start+3)..<(start+3+length)]
            if type == 1 {
                guard let string = String(data: body, encoding: .utf8) else { throw Failure.invalidFrame }
                messages.append(.string(string))
            } else {
                messages.append(.data(try Self.decodeAudio(Array(body))))
            }
            bytes.removeFirst(length + 3)
        }
        return messages
    }

    private static let steps = [
        7,8,9,10,11,12,13,14,16,17,19,21,23,25,28,31,
        34,37,41,45,50,55,60,66,73,80,88,97,107,118,130,143,
        157,173,190,209,230,253,279,307,337,371,408,449,494,544,
        598,658,724,796,876,963,1060,1166,1282,1411,1552,1707,1878,
        2066,2272,2499,2749,3024,3327,3660,4026,4428,4871,5358,5894,
        6484,7132,7845,8630,9493,10442,11487,12635,13899,15289,16818,
        18500,20350,22385,24623,27086,29794,32767
    ]
    private static let adjustments = [-1, -1, -1, -1, 2, 4, 6, 8]

    // Each IMA block starts with an independent predictor. The host checks the frame number.
    private static func decodeAudio(_ frame: [UInt8]) throws -> Data {
        var index = Int(frame[6])
        guard steps.indices.contains(index), frame[7] == 0, frame[audioBytes-1] < 16 else {
            throw Failure.invalidFrame
        }
        var sample = Int(Int16(bitPattern: UInt16(frame[4]) | UInt16(frame[5]) << 8))
        var pcm = Data(capacity: 4 + 2 * samplesPerFrame)
        pcm.append(contentsOf: frame.prefix(6))
        for i in 0..<(samplesPerFrame - 1) {
            let packed = Int(frame[8 + i / 2])
            let code = i.isMultiple(of: 2) ? packed & 15 : packed >> 4
            let step = steps[index]
            var change = step >> 3
            if code & 4 != 0 { change += step }
            if code & 2 != 0 { change += step >> 1 }
            if code & 1 != 0 { change += step >> 2 }
            sample = Int(Int16(clamping: sample + (code & 8 == 0 ? change : -change)))
            index = max(0, min(steps.count - 1, index + adjustments[code & 7]))
            pcm.append(UInt8(truncatingIfNeeded: sample))
            pcm.append(UInt8(truncatingIfNeeded: sample >> 8))
        }
        return pcm
    }
}
