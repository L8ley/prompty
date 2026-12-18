import CryptoKit
import Foundation

struct ESPTool: Sendable {
    static let version = "5.7.0"
    #if arch(arm64)
    private static let platform = "arm64"
    private static let archiveSHA256 = "91ed98320f1f591ba9c2895bf3b85bdda1a64542447fc314547dbd67cd43623c"
    private static let binarySHA256 = "4b6080bb10c37cfd1af0c5554e5ced4cb145a0fde0f5b47115fcd10a5aff60c3"
    #elseif arch(x86_64)
    private static let platform = "amd64"
    private static let archiveSHA256 = "a4774eb68d458e8159e3035fd0c4a18542b7fca5bd06482cf258b33f587a77a9"
    private static let binarySHA256 = "7f4cab5a475aef916d8a2086e16ec448e33c32c4f46ab7b739c18a5e6e545585"
    #endif
    private static let cache = URL.cachesDirectory.appending(path: "Prompty/usb/\(version)-\(platform)")
    private static let invalid = FirmwareError("Espressif's USB tool failed verification. Start over to try again.")
    let executable: URL
    let sha256: String

    private static func digest(_ file: URL) throws -> String {
        let contents = try Data(contentsOf: file, options: .mappedIfSafe)
        return SHA256.hash(data: contents).map { String(format: "%02x", $0) }.joined()
    }

    private func isValid() throws -> Bool {
        let files = FileManager.default
        guard files.isExecutableFile(atPath: executable.path),
              try files.attributesOfItem(atPath: executable.path)[.type] as? FileAttributeType == .typeRegular
        else { return false }
        return try Self.digest(executable) == sha256
    }

    func withVerifiedExecutable<Result>(_ run: (URL) throws -> Result) throws -> Result {
        // A cache replacement between verification and launch must not change the command.
        let files = FileManager.default
        let directory = files.temporaryDirectory.appending(path: UUID().uuidString)
        try files.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        defer { try? files.removeItem(at: directory) }
        let command = Self(executable: directory.appending(path: "esptool"), sha256: sha256)
        try files.copyItem(at: executable, to: command.executable)
        guard try command.isValid() else { throw Self.invalid }
        return try run(command.executable)
    }

    static func prepare(in directory: URL = cache) async throws -> Self {
        let tool = Self(executable: directory.appending(path: "esptool"), sha256: binarySHA256)
        if try tool.isValid() {
            try verifySignature(tool.executable)
            return tool
        }

        let release = "https://github.com/espressif/esptool/releases/download/v\(version)"
        guard let url = URL(string: "\(release)/esptool-v\(version)-macos-\(platform).tar.gz") else { throw invalid }
        let (archive, response) = try await URLSession.shared.download(from: url)
        defer { try? FileManager.default.removeItem(at: archive) }
        guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.url?.scheme == "https" else {
            throw FirmwareError("Could not download Espressif's USB tool. Check your connection and try again.")
        }
        try Task.checkCancellation()
        try install(archive: archive, in: directory)
        return tool
    }

    static func install(archive: URL, in directory: URL) throws {
        guard try digest(archive) == archiveSHA256 else { throw invalid }

        let tar = Process()
        tar.executableURL = URL(filePath: "/usr/bin/tar")
        tar.arguments = ["-xOzf", archive.path, "esptool-macos-\(platform)/esptool"]
        let output = Pipe()
        tar.standardOutput = output
        try tar.run()
        let binary = output.fileHandleForReading.readDataToEndOfFile()
        tar.waitUntilExit()
        guard tar.terminationStatus == 0 else { throw invalid }

        let files = FileManager.default
        try files.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let staged = directory.appending(path: UUID().uuidString)
        try binary.write(to: staged, options: .withoutOverwriting)
        defer { try? files.removeItem(at: staged) }
        guard try digest(staged) == binarySHA256 else { throw invalid }
        try verifySignature(staged)
        try files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: staged.path)
        guard rename(staged.path, directory.appending(path: "esptool").path) == 0 else {
            throw FirmwareError("Could not save the USB tool in Prompty's cache.")
        }
    }

    private static func verifySignature(_ executable: URL) throws {
        let check = Process()
        check.executableURL = URL(filePath: "/usr/bin/codesign")
        check.arguments = ["--verify", "--strict", #"-R=anchor apple generic and certificate leaf[subject.OU] = "QWXF6GB4AV""#, executable.path]
        try check.run()
        check.waitUntilExit()
        guard check.terminationStatus == 0 else { throw invalid }
    }
}
