import CryptoKit
import Foundation
import IOKit.serial

private struct FirmwareError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

struct FirmwarePort: Hashable {
    let path: String
    let serial: String

    private static let vendor = 0x303a
    private static let product = 0x1001

    static func connected() throws -> [Self] {
        var iterator: io_iterator_t = 0
        guard IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching(kIOSerialBSDServiceValue),
                                           &iterator) == KERN_SUCCESS else {
            throw FirmwareError("Could not look up USB devices. Reconnect the board and try again.")
        }
        defer { IOObjectRelease(iterator) }
        var ports: [Self] = []
        while case let service = IOIteratorNext(iterator), service != IO_OBJECT_NULL {
            defer { IOObjectRelease(service) }
            func property(_ name: String) -> CFTypeRef? {
                IORegistryEntrySearchCFProperty(service, kIOServicePlane, name as CFString, nil,
                                                 IOOptionBits(kIORegistryIterateRecursively | kIORegistryIterateParents))
            }
            guard property("idVendor") as? Int == vendor, property("idProduct") as? Int == product,
                  let path = property(kIOCalloutDeviceKey) as? String,
                  let serial = property("USB Serial Number") as? String,
                  path.wholeMatch(of: #/\/dev\/cu\.usbmodem[A-Za-z0-9._-]+/#) != nil,
                  serial.wholeMatch(of: #/(?:[a-fA-F0-9]{2}:){5}[a-fA-F0-9]{2}/#) != nil else { continue }
            ports.append(Self(path: path, serial: serial))
        }
        return ports.sorted { $0.path < $1.path }
    }

    fileprivate func run(_ tool: URL, _ arguments: [String], writing: Bool = false) throws -> [String] {
        let process = Process()
        let pipe = Pipe()
        process.executableURL = tool
        // An explicit --port or inherited ESPTOOL_PORT would bypass esptool's USB serial filter.
        process.environment = ["PATH": "/usr/bin:/bin", "NO_COLOR": "1", "COLUMNS": "256",
                               "HOME": tool.deletingLastPathComponent().path]
        process.currentDirectoryURL = tool.deletingLastPathComponent()
        process.arguments = ["--chip", "esp32s3", "--port-filter", "vid=0x\(String(Self.vendor, radix: 16))",
                             "pid=0x\(String(Self.product, radix: 16))", "name=\(path)", "serial=\(serial)",
                             "--after", writing ? "hard-reset" : "no-reset"] + arguments
        process.standardOutput = pipe
        process.standardError = pipe
        try process.run()
        let output = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else {
            if writing {
                throw FirmwareError("The write may be incomplete. Keep the backup, reconnect the same board and try again.")
            }
            throw FirmwareError("USB check failed. Close serial monitors, reconnect the same board and try again.")
        }
        let lines = String(decoding: output, as: UTF8.self).split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }
        guard lines.contains("esptool v5.7.0"),
              lines.contains("Connected to ESP32-S3 on \(path):"),
              lines.contains(where: { $0.wholeMatch(of: #/Chip type:\s+ESP32-S3 \(QFN56\) \(revision v0\.[0-9]{1,2}\)/#) != nil }),
              lines.contains(where: { $0.hasPrefix("Features:") && $0.contains("Embedded PSRAM 8MB") }),
              lines.contains(where: { $0.split(separator: " ") == ["MAC:", Substring(serial.lowercased())] })
        else { throw FirmwareError("Could not confirm this board's USB identity, ESP32-S3 revision and 8 MB PSRAM.") }
        return lines
    }
}

struct FirmwarePayload {
    let directory: URL
    let tool: URL
    private var app: URL { directory.appending(path: "prompty.bin") }
    private var boot: URL { directory.appending(path: "bootloader.bin") }
    private var table: URL { directory.appending(path: "partition-table.bin") }

    static let bundled = Self(directory: Bundle.main.bundleURL.appending(path: "Contents/Resources/Firmware"),
                              tool: Bundle.main.bundleURL.appending(path: "Contents/Helpers/esptool"))

    var isAvailable: Bool {
        FileManager.default.isExecutableFile(atPath: tool.path) &&
        [app, boot, table].allSatisfy { FileManager.default.isReadableFile(atPath: $0.path) }
    }

    private static let tableOffset = 0x8000
    private static let appOffset = 0x10000
    private static let appLimit = 4 * 1024 * 1024
    private static let flashBytes = 16 * 1024 * 1024
    // ESP-IDF 5.5.5 output for firmware/partitions.csv. A different layout needs a new installation plan.
    private static let tableSHA256 = "fd8026bff850ca0dee41c41305160317fffe604dda30a9bd5a701ac82d96fa17"

    private func version(_ image: Data) -> String? {
        guard image.count >= 112, image[32..<36].elementsEqual([0x32, 0x54, 0xcd, 0xab]),
              image[80..<88].elementsEqual("prompty\0".utf8),
              let value = String(bytes: image[48..<80].prefix(while: { $0 != 0 }), encoding: .utf8),
              value.wholeMatch(of: #/[a-zA-Z0-9._+-]+/#) != nil else { return nil }
        return value
    }

    private func hasValidBootloader(_ flash: Data) -> Bool {
        guard flash[32..<36].elementsEqual([0x50, 0, 0, 0]), flash[40] == 0x76 else { return false }
        // ESP-IDF appends a 32-byte SHA-256 after the last segment and a 16-byte aligned checksum.
        var offset = 24
        for _ in 0..<flash[1] {
            guard offset + 8 <= Self.tableOffset, offset + 8 <= flash.count else { return false }
            let length = flash.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: offset + 4, as: UInt32.self) }
            offset += 8 + Int(UInt32(littleEndian: length))
        }
        let end = (offset / 16 + 1) * 16 + 32
        guard end <= Self.tableOffset, end <= flash.count else { return false }
        return validateImage(flash.prefix(end), limit: Self.tableOffset)
    }

    private func validateImage(_ image: Data, limit: Int) -> Bool {
        image.count >= 144 && image.count <= limit && image[0] == 0xe9 &&
        image[12] == 9 && image[13] == 0 && image[23] == 1 &&
        image.suffix(32).elementsEqual(SHA256.hash(data: image.dropLast(32)))
    }

    func inspect(port: FirmwarePort, backups: URL) throws -> FirmwarePlan {
        let application = try Data(contentsOf: app)
        let loader = try Data(contentsOf: boot)
        let partitions = try Data(contentsOf: table)
        guard validateImage(application, limit: Self.appLimit), let target = version(application),
              loader.count >= 144, loader.count <= Self.tableOffset, hasValidBootloader(loader),
              SHA256.hash(data: partitions).map({ String(format: "%02x", $0) }).joined() == Self.tableSHA256
        else { throw FirmwareError("The bundled firmware failed validation. Reinstall Prompty.") }

        let manager = FileManager.default
        try manager.createDirectory(at: backups, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let fd = open(backups.path, O_RDONLY | O_DIRECTORY | O_EXLOCK | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw FirmwareError("Cannot lock the backup folder. Close other installers and try again.") }
        let lock = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        let security = try port.run(tool, ["--no-stub", "get-security-info"])
        guard security.filter({ $0.hasPrefix("Secure Boot:") }) == ["Secure Boot: Disabled"],
              security.filter({ $0.hasPrefix("Flash Encryption:") }) == ["Flash Encryption: Disabled"]
        else { throw FirmwareError("Prompty requires a board with secure boot and flash encryption disabled.") }
        let flash = try port.run(tool, ["flash-id"])
        guard flash.filter({ $0.hasPrefix("Detected flash size:") }) == ["Detected flash size: 16MB"]
        else { throw FirmwareError("Prompty requires 16 MB flash.") }

        let name = port.serial.replacingOccurrences(of: ":", with: "") + "-" + UUID().uuidString
        let folder = backups.appending(path: name)
        try manager.createDirectory(at: folder, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        let backup = folder.appending(path: "flash.bin")
        let partial = folder.appending(path: "flash.partial")
        guard manager.createFile(atPath: partial.path, contents: nil, attributes: [.posixPermissions: 0o600]) else {
            throw FirmwareError("Unable to save a private backup. Check the available space on this Mac.")
        }
        _ = try port.run(tool, ["read-flash", "0x0", "0x\(String(Self.flashBytes, radix: 16))", partial.path])
        let contents = try Data(contentsOf: partial)
        guard contents.count == Self.flashBytes else { throw FirmwareError("Incomplete USB backup. Reconnect and try again.") }

        try manager.moveItem(at: partial, to: backup)
        let (action, files) = try installation(for: contents, loader: loader, partitions: partitions)
        return FirmwarePlan(port: port, tool: tool, files: files, lock: lock, backup: backup,
                            checksums: [backup: SHA256.hash(data: contents), app: SHA256.hash(data: application),
                                        boot: SHA256.hash(data: loader), table: SHA256.hash(data: partitions)],
                            action: action, target: target)
    }

    private func installation(for contents: Data, loader: Data, partitions: Data) throws -> (FirmwarePlan.Action, [String]) {
        let appFiles = ["0x\(String(Self.appOffset, radix: 16))", app.path]
        let tableFiles = ["0x\(String(Self.tableOffset, radix: 16))", table.path] + appFiles
        var expected = Data(repeating: 0xff, count: Self.flashBytes)
        if contents == expected { return (.initialize, ["0x0", boot.path] + tableFiles) }

        // An interrupted first install can resume only at the boundary of a complete, identical image.
        expected.replaceSubrange(0..<loader.count, with: loader)
        if contents == expected { return (.resume, tableFiles) }
        expected.replaceSubrange(Self.tableOffset..<(Self.tableOffset + partitions.count), with: partitions)
        if contents == expected { return (.resume, appFiles) }

        guard contents[Self.tableOffset...].starts(with: partitions), hasValidBootloader(contents) else {
            throw FirmwareError("The bootloader or partition layout is incompatible. Nothing was written. See the firmware guide for recovery steps.")
        }
        let current = version(Data(contents[Self.appOffset..<(Self.appOffset + 112)]))
        return (current.map(FirmwarePlan.Action.update) ?? .replace, appFiles)
    }
}

struct FirmwarePlan {
    enum Action: Equatable { case initialize, resume, replace, update(String) }

    fileprivate let port: FirmwarePort
    fileprivate let tool: URL
    fileprivate let files: [String]
    fileprivate let lock: FileHandle
    let backup: URL
    fileprivate let checksums: [URL: SHA256.Digest]
    let action: Action
    let target: String

    func install() throws {
        for (file, digest) in checksums {
            guard try SHA256.hash(data: Data(contentsOf: file)) == digest else {
                throw FirmwareError("The firmware or backup changed. Check the board again.")
            }
        }
        let verified = try port.run(tool, ["verify-flash", "0x0", backup.path])
        guard verified.contains("Verification successful (digest matched).") else {
            throw FirmwareError("The backup no longer matches the board. Check the board again.")
        }
        let written = try port.run(tool, ["write-flash"] + files, writing: true)
        guard written.filter({ $0 == "Hash of data verified." }).count == files.count / 2 else {
            throw FirmwareError("Could not verify the write. Keep the backup and check the board again.")
        }
    }
}
