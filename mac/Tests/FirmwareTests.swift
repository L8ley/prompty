import CryptoKit
import Foundation

@main
struct FirmwareTests {
    static func main() throws {
        let dir = URL(filePath: CommandLine.arguments[1])
        let port = FirmwarePort(path: "/dev/cu.usbmodem123", serial: "AB:CD:EF:00:01:02")
        let board = dir.appending(path: "board.bin")
        let payload = FirmwarePayload(directory: dir, tool: dir.appending(path: "esptool"))
        func inspect(_ fault: String = "") throws -> FirmwarePlan {
            try Data(fault.utf8).write(to: dir.appending(path: "fault"))
            return try payload.inspect(port: port, backups: dir.appending(path: "Backups"))
        }
        func rejects<T>(_ operation: @autoclosure () throws -> T) {
            do {
                _ = try operation()
                fatalError("Expected firmware operation to fail")
            } catch {
                precondition(!error.localizedDescription.isEmpty)
            }
        }
        let app = try Data(contentsOf: dir.appending(path: "prompty.bin"))
        let table = try Data(contentsOf: dir.appending(path: "partition-table.bin"))
        let boot = try Data(contentsOf: dir.appending(path: "bootloader.bin"))
        let blank = Data(repeating: 0xff, count: 16 * 1024 * 1024)
        var compatible = blank
        compatible.replaceSubrange(0..<boot.count, with: boot)
        compatible.replaceSubrange(0x8000..<0x8000+table.count, with: table)
        compatible.replaceSubrange(0x10000..<0x10000+app.count, with: app)
        compatible[0x9000] = 73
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
        try blank.write(to: board)
        do {
            let plan = try inspect()
            precondition(plan.action == .initialize)
            try plan.install()
        }
        var interrupted = blank
        interrupted.replaceSubrange(0..<boot.count, with: boot)
        interrupted[0x9000] = 1
        try interrupted.write(to: board)
        rejects(try inspect())
        interrupted[0x9000] = 0xff
        try interrupted.write(to: board)
        do {
            let plan = try inspect()
            precondition(plan.action == .resume)
            try plan.install()
        }
        interrupted[0x8000] = table[0]
        try interrupted.write(to: board)
        rejects(try inspect())
        interrupted.replaceSubrange(0x8000..<0x8000+table.count, with: table)
        try interrupted.write(to: board)
        do {
            let plan = try inspect()
            precondition(plan.action == .resume)
            try plan.install()
        }
        interrupted[0x10000] = 0xe9
        try interrupted.write(to: board)
        do {
            let plan = try inspect()
            precondition(plan.action == .replace)
            try plan.install()
        }
        try Data(compatible.prefix(0x10000)).write(to: board)
        rejects(try inspect())
        var mismatched = compatible
        mismatched[0x8000] = 1
        try mismatched.write(to: board)
        rejects(try inspect())
        mismatched = compatible
        mismatched[140] ^= 1
        try mismatched.write(to: board)
        rejects(try inspect())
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
        var otherApp = app.dropLast(32)
        otherApp[80] = 0x46
        otherApp.append(contentsOf: SHA256.hash(data: otherApp))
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
    }
}
