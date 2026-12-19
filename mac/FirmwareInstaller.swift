import SwiftUI

struct FirmwareInstaller: View {
    private enum Step {
        case select
        case preparing
        case checking
        case ready(FirmwarePlan)
        case writing
        case finished
        case failed(String)
    }

    static var isAvailable: Bool { FirmwarePayload.bundled.isAvailable }
    @MainActor private(set) static var isBusy = false
    nonisolated private static let backups = URL.applicationSupportDirectory.appending(path: "Prompty/Firmware Backups")

    @Environment(\.dismiss) private var dismiss
    @State private var step = Step.select
    @State private var ports: [FirmwarePort] = []
    @State private var selected: FirmwarePort?
    @State private var confirmed = false
    @State private var hasOverwriteConsent = false
    @State private var backup: URL?
    @State private var inspection: Task<Void, Never>?

    private var running: Bool {
        switch step {
        case .preparing, .checking, .writing: true
        default: false
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Device firmware").font(.system(size: 19, weight: .semibold))
            switch step {
            case .select:
                Text("Connect the board with a USB data cable and close any serial monitors. Checking it restarts the board and saves a private backup on this Mac.")
                Text("The first check downloads and verifies Espressif's USB tool. It needs an internet connection.").foregroundStyle(.secondary)
                HStack {
                    if ports.isEmpty {
                        Text("No Espressif USB devices found.").foregroundStyle(.secondary)
                        Spacer()
                    } else {
                        Picker("USB port", selection: $selected) {
                            if selected == nil { Text("Choose a board").tag(nil as FirmwarePort?) }
                            ForEach(ports, id: \.self) { port in
                                Text(port.path).tag(Optional(port))
                            }
                        }
                        .onChange(of: selected) { confirmed = false }
                    }
                    Button("Refresh", action: refresh)
                }
                Toggle("I checked the board marking. It's the standard Waveshare ESP32-S3-Touch-AMOLED-1.75.", isOn: $confirmed)
                    .disabled(selected == nil)
                Text("The 1.75C is unsupported.").font(.callout).foregroundStyle(.secondary)
            case .preparing:
                ProgressView("Preparing Espressif's USB tool…")
            case .checking:
                ProgressView("Checking the board and backing up 16 MB…")
            case .ready(let plan):
                switch plan.action {
                case .initialize:
                    Text("This board is blank. Install the bootloader, partition table and Prompty \(plan.target)?")
                case .resume:
                    Text("This board has an unfinished installation. Finish installing Prompty \(plan.target)? Only the missing files will be written.")
                case .replace:
                    Text("Replace the current app with Prompty \(plan.target)? The board's bootloader and storage partitions will stay in place.")
                case .expand(let current, let containsData):
                    Text("Install Prompty \(plan.target) over \(current)? This rewrites the partition table to expand the app partition from 4 MiB to 8 MiB. Your pairing and bootloader will stay in place.")
                    Text("Keep the backup. If the table write is interrupted, you may need it for manual recovery.")
                    if containsData {
                        Toggle("The extra space contains data. I understand this installation or a future update may overwrite it.", isOn: $hasOverwriteConsent)
                    }
                case .update(let current):
                    if current == plan.target {
                        Text("Reinstall Prompty \(current)? Your pairing will stay on the device.")
                    } else {
                        Text("Update Prompty \(current) to \(plan.target)? Your pairing will stay on the device.")
                    }
                }
                Text("If you cancel, press RESET with BOOT released to restart the board.").foregroundStyle(.secondary)
            case .writing:
                ProgressView("Verifying the backup and installing firmware…")
            case .finished:
                Text("Firmware verified. When the board restarts, connect it in Prompty over Bluetooth.")
            case .failed(let message):
                Text(message)
                Text("If the board stays in download mode, press RESET with BOOT released.").foregroundStyle(.secondary)
            }
            if let selected, running || backup != nil {
                Text("\(selected.path)   ·   \(selected.serial)").font(.callout.monospaced()).textSelection(.enabled)
            }
            if running {
                Text("Keep the USB cable connected. This can take a few minutes.").foregroundStyle(.secondary)
            }
            if let backup {
                Button("Show Backup in Finder") { NSWorkspace.shared.activateFileViewerSelecting([backup]) }
                Text("Keep this backup private. It may contain credentials.").font(.callout).foregroundStyle(.secondary)
            }
            HStack {
                Spacer()
                if case .finished = step {
                    Button("Done") { dismiss() }.keyboardShortcut(.defaultAction)
                } else if case .preparing = step {
                    Button("Cancel") { inspection?.cancel() }.keyboardShortcut(.cancelAction)
                } else {
                    Button("Cancel") { dismiss() }.disabled(running).keyboardShortcut(.cancelAction)
                }
                switch step {
                case .select:
                    Button("Check & Back Up") { if let selected { inspect(selected) } }
                        .disabled(!confirmed || selected == nil)
                case .ready(let plan):
                    Button("Install Firmware") { install(plan) }
                        .buttonStyle(.borderedProminent)
                        .disabled(plan.requiresOverwriteConsent && !hasOverwriteConsent)
                case .failed: Button("Start Over", action: refresh)
                default: EmptyView()
                }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(24)
        .frame(width: 460)
        .interactiveDismissDisabled(running)
        .onAppear(perform: refresh)
    }

    private func refresh() {
        confirmed = false
        hasOverwriteConsent = false
        backup = nil
        do {
            ports = try FirmwarePort.connected()
            selected = ports.count == 1 ? ports.first : nil
            step = .select
        } catch {
            step = .failed(error.localizedDescription)
        }
    }

    private func inspect(_ port: FirmwarePort) {
        guard !Self.isBusy else {
            step = .failed("Another firmware installation is in progress.")
            return
        }
        step = .preparing
        Self.isBusy = true
        inspection = Task {
            defer {
                inspection = nil
                Self.isBusy = false
            }
            do {
                let tool = try await ESPTool.prepare()
                try Task.checkCancellation()
                step = .checking
                let plan = try await Task.detached {
                    try FirmwarePayload.bundled.inspect(port: port, tool: tool, backups: Self.backups)
                }.value
                backup = plan.backup
                step = .ready(plan)
            } catch where Task.isCancelled {
                dismiss()
            } catch {
                step = .failed(error.localizedDescription)
            }
        }
    }

    private func install(_ plan: FirmwarePlan) {
        guard !Self.isBusy else {
            step = .failed("Another firmware installation is in progress.")
            return
        }
        step = .writing
        Self.isBusy = true
        Task { [hasOverwriteConsent] in
            defer { Self.isBusy = false }
            do {
                try await Task.detached { try plan.install(hasOverwriteConsent: hasOverwriteConsent) }.value
                step = .finished
            } catch {
                step = .failed(error.localizedDescription)
            }
        }
    }
}
