import Foundation

@main
struct ModelTests {
    static func main() throws {
        let directory = URL(filePath: CommandLine.arguments[1])
        let manifest = directory.appending(path: "model.json")
        let download = directory.appending(path: "download")
        let cache = directory.appending(path: "cache")
        let destination = cache.appending(path: "test.bin")
        let valid = Data("abc".utf8)
        let model = try SpeechModel(manifest: manifest)
        precondition(model.filename == "test.bin")
        let missing = try model.isInstalled(in: cache)
        precondition(!missing)
        try valid.write(to: download)
        try model.install(download, in: cache)
        let installed = try model.isInstalled(in: cache)
        precondition(installed)
        for bad in ["ab", "xyz", "abcd"] {
            let corrupt = Data(bad.utf8)
            try corrupt.write(to: download)
            do {
                try model.install(download, in: cache)
                preconditionFailure("A corrupt model replaced the verified copy")
            } catch SpeechModel.Failure.invalidDownload {}
            let previous = try Data(contentsOf: destination)
            precondition(previous == valid)
            try corrupt.write(to: destination)
            let accepted = try model.isInstalled(in: cache)
            precondition(!accepted)
            try valid.write(to: download)
            try model.install(download, in: cache)
        }
        for invalid in CommandLine.arguments.dropFirst(2) {
            precondition((try? SpeechModel(manifest: URL(filePath: invalid))) == nil)
        }
    }
}
