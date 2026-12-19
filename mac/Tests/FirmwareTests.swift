import CryptoKit
import Foundation

@main
struct FirmwareTests {
    static func main() throws {
        let dir = URL(filePath: CommandLine.arguments[1])
        let port = FirmwarePort(path: "/dev/cu.usbmodem123", serial: "AB:CD:EF:00:01:02")
        let board = dir.appending(path: "board.bin")
        let executable = dir.appending(path: "esptool")
        let originalTool = try Data(contentsOf: executable)
        let digest = SHA256.hash(data: originalTool).map { String(format: "%02x", $0) }.joined()
        let tool = ESPTool(executable: executable, sha256: digest)
        let payload = FirmwarePayload(directory: dir)
        func inspect(_ fault: String = "") throws -> FirmwarePlan {
            try Data(fault.utf8).write(to: dir.appending(path: "fault"))
            return try payload.inspect(port: port, tool: tool, backups: dir.appending(path: "Backups"))
        }
        func rejects<T>(_ operation: @autoclosure () throws -> T, line: UInt = #line) {
            do {
                _ = try operation()
                fatalError("Expected firmware operation to fail", line: line)
            } catch {
                precondition(!error.localizedDescription.isEmpty, line: line)
            }
        }
        func rejectBoard(_ contents: Data, line: UInt = #line) throws {
            try contents.write(to: board)
            rejects(try inspect(), line: line)
        }
        func install(_ contents: Data, expecting action: FirmwarePlan.Action, line: UInt = #line) throws {
            try contents.write(to: board)
            let plan = try inspect()
            precondition(plan.action == action, "Expected \(action), got \(plan.action)", line: line)
            try plan.install()
        }
        precondition(payload.isAvailable)
        let destination = dir.appending(path: "USB")
        rejects(try ESPTool.install(archive: executable, in: destination))
        precondition(!FileManager.default.fileExists(atPath: destination.path))
        let link = dir.appending(path: "alias")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: executable)
        rejects(try ESPTool(executable: link, sha256: digest).withVerifiedExecutable { $0 })
        try tool.withVerifiedExecutable { verified in
            try Data("replaced".utf8).write(to: executable)
            let command = try Data(contentsOf: verified)
            precondition(command == originalTool, "A cache replacement changed the verified command")
        }
        try originalTool.write(to: executable)
        let app = try Data(contentsOf: dir.appending(path: "prompty.bin"))
        let table = try Data(contentsOf: dir.appending(path: "partition-table.bin"))
        let boot = try Data(contentsOf: dir.appending(path: "bootloader.bin"))
        let blank = Data(repeating: 0xff, count: 16 * 1024 * 1024)
        func boardImage(table: Data, app: Data) -> Data {
            var contents = blank
            contents.replaceSubrange(0..<boot.count, with: boot)
            contents.replaceSubrange(0x8000..<0x8000+table.count, with: table)
            contents.replaceSubrange(0x10000..<0x10000+app.count, with: app)
            contents[0x9000] = 73
            return contents
        }
        var compatible = boardImage(table: table, app: app)
        try compatible.write(to: board)
        for fault in ["secure", "encrypted", "small", "wrongChip", "noPSRAM"] { rejects(try inspect(fault)) }
        do {
            let plan = try inspect()
            guard case .update(let current) = plan.action else { fatalError("Expected a Prompty update") }
            precondition(current == plan.target)
            let backup = try Data(contentsOf: plan.backup)
            precondition(backup == compatible)
            for (url, mode) in [(plan.backup, 0o600), (plan.backup.deletingLastPathComponent(), 0o700)] {
                let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
                precondition(attributes[.posixPermissions] as? Int == mode)
            }
            rejects(try inspect())
            try plan.install()
        }
        do {
            let plan = try inspect()
            try (originalTool + Data("\n# replaced".utf8)).write(to: executable)
            rejects(try plan.install())
            try originalTool.write(to: executable)
        }
        let oldTable = try Data(contentsOf: dir.appending(path: "old-table.bin"))
        let oldApp = try Data(contentsOf: dir.appending(path: "old-app.bin"))
        var old = boardImage(table: oldTable, app: oldApp)
        old[0xf000] = 12
        old[0x810000] = 34
        var bootFor8MiB = boot.dropLast(32)
        bootFor8MiB[3] = 0x3f
        bootFor8MiB.append(contentsOf: SHA256.hash(data: bootFor8MiB))
        var limited = old
        limited.replaceSubrange(0..<boot.count, with: bootFor8MiB)
        try rejectBoard(limited)
        try old.write(to: board)
        do {
            let plan = try inspect()
            precondition(plan.action == .expand("1.0", containsData: false))
            precondition(!plan.requiresOverwriteConsent)
            let backup = try Data(contentsOf: plan.backup)
            precondition(backup == old)
            try plan.install()
        }
        do {
            let plan = try inspect()
            try oldTable.write(to: dir.appending(path: "partition-table.bin"))
            rejects(try plan.install())
            try table.write(to: dir.appending(path: "partition-table.bin"))
        }
        do {
            let plan = try inspect()
            var changed = old
            changed[0x410000] = 0
            try changed.write(to: board)
            rejects(try plan.install())
        }
        for index in [0x410000, 0x80ffff] {
            var occupied = old
            occupied[index] = 0
            try occupied.write(to: board)
            let plan = try inspect()
            precondition(plan.action == .expand("1.0", containsData: true))
            precondition(plan.requiresOverwriteConsent)
            let backup = try Data(contentsOf: plan.backup)
            precondition(backup == occupied)
            rejects(try plan.install())
            if index == 0x410000 {
                try plan.install(hasOverwriteConsent: true)
            } else {
                try old.write(to: board)
                rejects(try plan.install(hasOverwriteConsent: true))
            }
        }
        for index in [140, 0x8000, 0x8c00, 0x10000 + oldApp.count - 1] {
            var damaged = old
            damaged[index] ^= 1
            try rejectBoard(damaged)
        }
        let otherApp = try Data(contentsOf: dir.appending(path: "other-app.bin"))
        old.replaceSubrange(0x10000..<0x10000+otherApp.count, with: otherApp)
        try rejectBoard(old)
        try install(blank, expecting: .initialize)
        var interrupted = blank
        interrupted.replaceSubrange(0..<boot.count, with: boot)
        interrupted[0x9000] = 1
        try rejectBoard(interrupted)
        interrupted[0x9000] = 0xff
        try install(interrupted, expecting: .resume)
        interrupted[0x8000] = table[0]
        try rejectBoard(interrupted)
        interrupted.replaceSubrange(0x8000..<0x8000+table.count, with: table)
        try install(interrupted, expecting: .resume)
        interrupted[0x10000] = 0xe9
        try install(interrupted, expecting: .replace)
        try rejectBoard(Data(compatible.prefix(0x10000)))
        var mismatched = compatible
        mismatched[0x8000] = 1
        try rejectBoard(mismatched)
        mismatched = compatible
        mismatched[140] ^= 1
        try rejectBoard(mismatched)
        try compatible.write(to: board)
        do {
            let plan = try inspect()
            try app.dropLast().write(to: dir.appending(path: "prompty.bin"))
            rejects(try plan.install())
            try app.write(to: dir.appending(path: "prompty.bin"))
        }
        do {
            let plan = try inspect()
            try blank.write(to: plan.backup)
            try blank.write(to: board)
            rejects(try plan.install())
        }
        compatible.replaceSubrange(0x10000..<0x10000+otherApp.count, with: otherApp)
        try compatible.write(to: board)
        do {
            let plan = try inspect()
            precondition(plan.action == .replace)
            try blank.write(to: board)
            rejects(try plan.install())
        }
        try compatible.write(to: board)
        for fault in ["swapped", "disconnect", "unverified"] {
            let plan = try inspect(fault)
            rejects(try plan.install())
        }
        try app.dropLast().write(to: dir.appending(path: "prompty.bin"))
        rejects(try inspect())
        try Data(contentsOf: dir.appending(path: "oversize.bin")).write(to: dir.appending(path: "prompty.bin"))
        rejects(try inspect())
        try app.write(to: dir.appending(path: "prompty.bin"))
        try oldTable.write(to: dir.appending(path: "partition-table.bin"))
        rejects(try inspect())
    }
}
