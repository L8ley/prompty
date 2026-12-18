import Combine
import Foundation

struct ProjectFolder: Identifiable, Equatable {
    let path: String
    var isShared = true
    var id: String { path }
    var name: String { URL(filePath: path).lastPathComponent }
}

extension Array where Element == ProjectFolder {
    var sharedPaths: [String] { filter(\.isShared).map(\.path) }

    func matchesSharedPaths(_ paths: [String]) -> Bool {
        // Node's realpath keeps /private on paths such as /tmp. Foundation removes it.
        paths.elementsEqual(sharedPaths) { actual, saved in
            URL(filePath: actual).standardizedFileURL.path == URL(filePath: saved).standardizedFileURL.path
        }
    }

    func coveringFolder(for folder: ProjectFolder) -> ProjectFolder? {
        first { parent in
            parent.isShared && parent.path != folder.path && folder.path.hasPrefix(parent.path == "/" ? "/" : parent.path + "/")
        }
    }

    mutating func share(_ urls: [URL]) {
        for url in urls {
            let path = url.resolvingSymlinksInPath().standardizedFileURL.path
            if let index = firstIndex(where: { $0.path == path }) {
                self[index].isShared = true
            } else {
                append(ProjectFolder(path: path))
            }
        }
    }
}

@MainActor
final class ProjectHost: ObservableObject {
    enum SpeechSetup: Equatable {
        case checking, needsDownload, downloading, failed(String), ready
    }

    @Published private(set) var speechSetup: SpeechSetup = .ready
    @Published private(set) var downloadSize = ""
    @Published private(set) var folders: [ProjectFolder] = []
    var roots: [String] { folders.sharedPaths }
    @Published private(set) var hostNotice: String?
    @Published private(set) var managesHost = true

    private static let projects = "sharedProjectPaths"
    private static let inactive = "inactiveProjectPaths"
    let bundled = Bundle.main.object(forInfoDictionaryKey: "PromptyBundledRuntime") as? Bool == true
    private var setupTask: Task<Void, Never>?
    private var child: Process?
    private var isRestarting = false

    init(endpointFile: URL = HostEndpoint.file, port: Int = HostEndpoint.port) {
        if let endpoint = try? HostEndpoint.read(from: endpointFile, port: port), endpoint.pid > 1, kill(endpoint.pid, 0) == 0 {
            folders = endpoint.roots.map { ProjectFolder(path: $0) }
            managesHost = false
            return
        }
        useSavedProjects()
    }

    func useSavedProjects() {
        guard child == nil else { return }
        managesHost = true
        let saved = UserDefaults.standard
        let active = saved.stringArray(forKey: Self.projects) ?? []
        let inactive = saved.stringArray(forKey: Self.inactive) ?? []
        folders = active.map { ProjectFolder(path: $0) } +
            inactive.filter { !active.contains($0) }.map { ProjectFolder(path: $0, isShared: false) }
        if bundled { prepareSpeech() } else { launch() }
    }

    func prepareSpeech(download: Bool = false) {
        guard bundled, managesHost, setupTask == nil, child == nil else { return }
        hostNotice = nil
        speechSetup = download ? .downloading : .checking
        setupTask = Task {
            defer { setupTask = nil }
            do {
                guard let resources = Bundle.main.resourceURL else { throw SpeechModel.Failure.invalidManifest }
                let model = try SpeechModel(manifest: resources.appending(path: "PromptyHost/host/speech/model.json"))
                downloadSize = ByteCountFormatter.string(fromByteCount: Int64(model.bytes), countStyle: .file)
                if download {
                    try await model.download()
                } else {
                    let verified = try await Task.detached { try model.isInstalled(in: SpeechModel.cache) }.value
                    guard verified else {
                        speechSetup = .needsDownload
                        return
                    }
                }
                speechSetup = .ready
                launch()
            } catch {
                speechSetup = Task.isCancelled ? .needsDownload : .failed(error.localizedDescription)
            }
        }
    }

    func cancelDownload() {
        if speechSetup == .downloading { setupTask?.cancel() }
    }

    func accepts(_ endpoint: HostEndpoint) -> Bool {
        guard managesHost else { return true }
        return child?.isRunning == true && child?.processIdentifier == endpoint.pid && folders.matchesSharedPaths(endpoint.roots)
    }

    func retry() {
        guard child == nil, managesHost else { return }
        if bundled { prepareSpeech() } else { launch() }
    }

    func apply(_ updated: [ProjectFolder]) {
        guard managesHost, folders != updated else { return }
        let previous = roots
        folders = updated
        let saved = UserDefaults.standard
        saved.set(roots, forKey: Self.projects)
        saved.set(folders.filter { !$0.isShared }.map(\.path), forKey: Self.inactive)
        guard roots != previous else { return }
        if let child {
            isRestarting = true
            if child.isRunning { child.terminate() }
        } else {
            launch()
        }
    }

    private func launch() {
        hostNotice = nil
        guard speechSetup == .ready, !roots.isEmpty else { return }
        guard let root = Bundle.main.resourceURL?.appending(path: "PromptyHost") else {
            hostNotice = "The app is missing its host files."
            return
        }

        let directories = ["/opt/homebrew/bin", "/usr/local/bin", URL.homeDirectory.appending(path: ".local/bin").path]
        var environment = ProcessInfo.processInfo.environment
        var search = directories + (environment["PATH"] ?? "/usr/bin:/bin").components(separatedBy: ":")
        let binary: String
        if bundled {
            let helpers = Bundle.main.bundleURL.appending(path: "Contents/Helpers")
            binary = helpers.appending(path: "node").path
            search.insert(helpers.path, at: 0)
            guard FileManager.default.isExecutableFile(atPath: binary),
                  FileManager.default.isExecutableFile(atPath: helpers.appending(path: "prompty-speech").path) else {
                hostNotice = "The local runtime is missing. Reinstall Prompty."
                return
            }
            environment.removeValue(forKey: "NODE_OPTIONS")
            environment.removeValue(forKey: "NODE_PATH")
        } else {
            guard let node = search.map({ $0 + "/node" }).first(where: FileManager.default.isExecutableFile) else {
                hostNotice = "Install Node.js 24 or newer, then reopen Prompty."
                return
            }
            binary = node
        }
        environment["PATH"] = search.joined(separator: ":")
        let process = Process()
        process.executableURL = URL(fileURLWithPath: binary)
        process.currentDirectoryURL = root
        process.arguments = ["host/main.mjs", "--desktop"] + (bundled ? ["--bundled"] : []) + roots.flatMap { ["--root", $0] }
        process.environment = environment
        // The host exits on EOF even if the app is force-quit.
        process.standardInput = Pipe()
        process.standardOutput = FileHandle.nullDevice
        process.terminationHandler = { [weak self] process in
            Task { @MainActor in
                guard let self, self.child === process else { return }
                self.child = nil
                if self.isRestarting {
                    self.isRestarting = false
                    self.launch()
                } else {
                    self.hostNotice = "Host stopped. Check your project folders and speech setup, then reopen Prompty."
                }
            }
        }
        do {
            try process.run()
            child = process
        } catch {
            hostNotice = "Could not start Prompty. \(error.localizedDescription)"
        }
    }
}
