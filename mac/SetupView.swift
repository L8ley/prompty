import SwiftUI

struct SetupView: View {
    @ObservedObject var projects: ProjectHost
    @ObservedObject var bridge: BluetoothBridge
    @Binding var skippedPairing: Bool
    let chooseProjects: () -> Void
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            switch projects.speechSetup {
            case .checking:
                Text("Checking dictation").font(.title)
                ProgressView().controlSize(.small)
            case .needsDownload, .failed, .downloading:
                introduction("Set up dictation", "Prompty transcribes English on this Mac. The speech model needs one download of \(projects.downloadSize).")
                if case .failed(let message) = projects.speechSetup {
                    Text(message).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                }
                if projects.speechSetup == .downloading {
                    HStack(spacing: 10) {
                        ProgressView().controlSize(.small)
                        Text("Downloading model…")
                        Spacer()
                        Button("Cancel", action: projects.cancelDownload)
                    }
                } else {
                    primary("Download model") { projects.prepareSpeech(download: true) }
                }
            case .ready:
                if projects.roots.isEmpty {
                    if let notice = projects.unavailableNotice {
                        introduction(notice, "Restore access to your saved folders or choose a new location.")
                    } else {
                        introduction("Choose a project", "Share conversations in a folder and its subfolders with your device. Your agents keep their existing permissions.")
                    }
                    primary("Choose projects…", action: chooseProjects)
                } else {
                    introduction("Pair your device", "Turn on Prompty and keep it nearby. Enter the code on the display when macOS asks. Then compare the second code on both screens.")
                    if bridge.isConnecting {
                        HStack {
                            ProgressView().controlSize(.small)
                            Text(bridge.status)
                            Button("Cancel", action: bridge.disconnect)
                        }
                    } else {
                        if bridge.status != "Not connected" { Text(bridge.status).foregroundStyle(.secondary) }
                        HStack(spacing: 18) {
                            primary("Pair device", action: bridge.connect)
                            Button("Later") { skippedPairing = true }.buttonStyle(.plain)
                        }
                        if FirmwareInstaller.isAvailable { FirmwareButton() }
                    }
                }
            }
        }
        .frame(maxWidth: 340, alignment: .leading)
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func introduction(_ title: String, _ body: String) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).font(.system(size: 29, weight: .semibold)).tracking(-0.9)
            Text(body).font(.system(size: 15)).foregroundStyle(scheme.muted)
                .lineSpacing(3).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func primary(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).font(.system(size: 14, weight: .medium))
                .foregroundStyle(scheme == .dark ? .black : .white)
                .padding(.horizontal, 19).frame(height: 38)
                .background(scheme == .dark ? .white : Color(rgb: 0x272824), in: Capsule())
        }
        .buttonStyle(.plain)
    }
}

struct FirmwareButton: View {
    @State private var showingInstaller = false

    var body: some View {
        Button("Install or update firmware via USB…") { showingInstaller = true }
            .sheet(isPresented: $showingInstaller) { FirmwareInstaller() }
    }
}
