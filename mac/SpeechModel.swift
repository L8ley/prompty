import CryptoKit
import Foundation

struct SpeechModel: Decodable, Sendable {
    enum Failure: LocalizedError {
        case invalidManifest, invalidDownload

        var errorDescription: String? {
            switch self {
            case .invalidManifest: "The speech model information is invalid. Reinstall Prompty."
            case .invalidDownload: "The speech model failed verification. Download it again."
            }
        }
    }

    let filename: String
    let bytes: Int
    let sha256: String
    let url: URL

    static let cache = URL.homeDirectory.appending(path: "Library/Caches/Prompty/speech")

    init(manifest: URL) throws {
        self = try JSONDecoder().decode(Self.self, from: Data(contentsOf: manifest))
        guard url.scheme == "https", url.host != nil, bytes > 0,
              filename.wholeMatch(of: #/[A-Za-z0-9][A-Za-z0-9._-]*\.bin/#) != nil,
              sha256.wholeMatch(of: #/[0-9a-f]{64}/#) != nil else { throw Failure.invalidManifest }
    }

    private func verified(_ file: URL) throws -> Data? {
        let values = try file.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
        guard values.isRegularFile == true, values.isSymbolicLink == false, values.fileSize == bytes else { return nil }
        let contents = try Data(contentsOf: file, options: .mappedIfSafe)
        let digest = SHA256.hash(data: contents).map { String(format: "%02x", $0) }.joined()
        return digest == sha256 ? contents : nil
    }

    func isInstalled(in directory: URL) throws -> Bool {
        let file = directory.appending(path: filename)
        guard FileManager.default.fileExists(atPath: file.path) else { return false }
        return try verified(file) != nil
    }

    func install(_ file: URL, in directory: URL) throws {
        guard let contents = try verified(file) else { throw Failure.invalidDownload }
        try Task.checkCancellation()
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        try contents.write(to: directory.appending(path: filename), options: .atomic)
    }

    func download() async throws {
        let (file, response) = try await URLSession.shared.download(from: url)
        defer { try? FileManager.default.removeItem(at: file) }
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              http.url?.scheme == "https" else { throw Failure.invalidDownload }
        try install(file, in: Self.cache)
    }
}
