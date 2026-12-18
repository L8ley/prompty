import Foundation

struct HostEndpoint: Decodable {
    static let file = URL.homeDirectory.appending(path: ".prompty/desktop.json")
    static let port = 7331

    private let url, token, bridgeToken: String
    let roots: [String]
    let pid: Int32

    static func read(from file: URL = Self.file, port: Int = Self.port) throws -> HostEndpoint {
        for (path, type) in [(file.deletingLastPathComponent(), FileAttributeType.typeDirectory), (file, .typeRegular)] {
            let attributes = try FileManager.default.attributesOfItem(atPath: path.path)
            guard attributes[.type] as? FileAttributeType == type,
                  attributes[.ownerAccountID] as? UInt32 == getuid(),
                  let permissions = attributes[.posixPermissions] as? Int, permissions & 0o077 == 0
            else { throw CocoaError(.fileReadNoPermission) }
        }
        let value = try JSONDecoder().decode(Self.self, from: Data(contentsOf: file))
        let credential = #/[a-f0-9]{64}/#
        guard value.url == "ws://127.0.0.1:\(port)/control", value.pid > 1,
              value.token.wholeMatch(of: credential) != nil, value.bridgeToken.wholeMatch(of: credential) != nil,
              !value.roots.isEmpty, value.roots.allSatisfy({ $0.hasPrefix("/") && !$0.utf8.contains(0) })
        else { throw URLError(.badURL) }
        return value
    }

    func request(device: Bool = false) throws -> URLRequest {
        guard let controls = URL(string: url) else { throw URLError(.badURL) }
        var request = URLRequest(url: device ? controls.deletingLastPathComponent().appending(path: "device") : controls)
        request.setValue(device ? bridgeToken : token, forHTTPHeaderField: "Sec-WebSocket-Protocol")
        return request
    }
}

final class LoopbackOnly: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? {
        nil
    }
}
