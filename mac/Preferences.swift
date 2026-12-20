import SwiftUI

struct Preferences: View {
    @ObservedObject var host: HostClient
    @ObservedObject var bridge: BluetoothBridge
    @ObservedObject var projects: ProjectHost
    @State private var showingProjects = false
    @State private var confirmForget = false
    #if canImport(Sparkle)
    @EnvironmentObject private var updates: Updates
    #endif

    var body: some View {
        Form {
            Section("Bluetooth device") {
                HStack {
                    Text(bridge.status).fixedSize(horizontal: false, vertical: true)
                    Spacer()
                    DeviceAction(bridge: bridge)
                }
                if FirmwareInstaller.isAvailable { FirmwareButton() }
                if bridge.hasSavedDevice {
                    Button("Forget Device…") { confirmForget = true }
                        .confirmationDialog("Forget this device?", isPresented: $confirmForget) {
                            Button("Forget Device", role: .destructive, action: bridge.forget)
                        } message: {
                            Text("This Mac will stop reconnecting. Reset the device over USB before pairing it again.")
                        }
                }
            }

            Section("Shared projects") {
                let roots = projects.managesHost ? projects.roots : host.connectedRoots ?? projects.roots
                HStack {
                    Text("\(roots.count) shared").foregroundStyle(.secondary)
                    if let notice = projects.unavailableNotice { Text(notice) }
                    Spacer()
                    Button("Projects…") { showingProjects = true }
                }
                if !projects.managesHost && host.snapshot == nil {
                    Button("Use App Projects") {
                        projects.useSavedProjects()
                        host.reconnect()
                    }
                }
            }
            #if canImport(Sparkle)
            Section("Mac app") {
                Toggle("Automatically check for updates", isOn: Binding(
                    get: { updates.checksAutomatically }, set: updates.setAutomaticChecks
                ))
                Button("Check for Updates…", action: updates.check).disabled(!updates.canCheck)
            }
            #endif
            Section("Local host") {
                if let snapshot = host.snapshot {
                    LabeledContent("Device dictation", value: snapshot.speech ? "Available" : "Off")
                    if let providers = snapshot.providers {
                        if let codex = providers["codex"] {
                            LabeledContent("Codex", value: codex.capitalized)
                        }
                        if let claude = providers["claude"] {
                            LabeledContent("Claude Code", value: claude.capitalized)
                        }
                    }
                } else if projects.managesHost && projects.roots.isEmpty {
                    Text("Choose an available folder to start the host.").foregroundStyle(.secondary)
                } else {
                    HStack {
                        Text(projects.hostNotice ?? "Host offline")
                        Spacer()
                        ReconnectHost(host: host, projects: projects)
                    }
                }
            }
        }
        .formStyle(.grouped)
        .frame(width: 480, height: 460)
        .sheet(isPresented: $showingProjects) {
            ProjectEditor(host: host, projects: projects, compact: false) { showingProjects = false }
        }
    }
}

struct ReconnectHost: View {
    let host: HostClient
    let projects: ProjectHost

    var body: some View {
        Button("Reconnect to Host") {
            projects.retry()
            host.reconnect()
        }
    }
}

struct DeviceAction: View {
    @ObservedObject var bridge: BluetoothBridge

    var body: some View {
        if bridge.isConnected || bridge.isConnecting {
            Button(bridge.isConnected ? "Disconnect" : "Cancel", action: bridge.disconnect)
        } else {
            Button(bridge.hasSavedDevice ? "Reconnect Device" : "Pair Device…", action: bridge.connect)
        }
    }
}

struct ProjectEditor: View {
    @ObservedObject var host: HostClient
    @ObservedObject var projects: ProjectHost
    let compact: Bool
    let close: () -> Void
    @State private var draft: [ProjectFolder] = []

    private var externalRoots: [String] {
        host.connectedRoots ?? projects.roots
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Shared projects").font(.system(size: compact ? 15 : 19, weight: .semibold))
            if projects.managesHost {
                Text("Prompty includes conversations in subfolders. Agents keep their existing permissions.")
                    .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            ScrollView {
                VStack(spacing: 0) {
                    if projects.managesHost {
                        ForEach($draft) { $folder in
                            HStack {
                                folderLabel(folder)
                                if folder.isShared && !folder.isAvailable {
                                    Text("Unavailable").font(.caption).fixedSize()
                                }
                                Toggle("Share \(folder.name)", isOn: $folder.isShared)
                                    .labelsHidden().toggleStyle(.switch).controlSize(.small)
                                    .tint(Color(rgb: 0x008375))
                                if !compact {
                                    Button("Remove \(folder.name)", systemImage: "minus.circle") {
                                        draft.removeAll { $0.path == folder.path }
                                    }
                                    .buttonStyle(.plain).labelStyle(.iconOnly)
                                    .foregroundStyle(.secondary)
                                    .help("Remove this folder from Prompty")
                                }
                            }
                            if folder.isAvailable, let parent = draft.coveringFolder(for: folder) {
                                Text("Shared through \(parent.name) even with this switch off.")
                                    .font(.caption).foregroundStyle(.secondary)
                                    .frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 8)
                                    .help(parent.path)
                            }
                            Divider()
                        }
                        if draft.isEmpty {
                            Text(compact ? "Add a folder in the Prompty window." : "No folders added.")
                                .foregroundStyle(.secondary).padding(.top)
                        }
                    } else {
                        ForEach(externalRoots, id: \.self) { path in folderLabel(ProjectFolder(path: path)) }
                    }
                }
            }
            if !projects.managesHost {
                Text("The host running in Terminal controls these folders.").foregroundStyle(.secondary)
            } else if draft.availablePaths != projects.roots && !projects.roots.isEmpty {
                Text("Changing shared folders restarts the host and stops any recording in progress.")
                    .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 12) {
                if !compact && projects.managesHost {
                    Button("Add Folder…", systemImage: "folder.badge.plus", action: addFolders)
                }
                Spacer()
                if projects.managesHost {
                    Button("Cancel", action: close).keyboardShortcut(.cancelAction)
                }
                Button("Done") {
                    if projects.managesHost { projects.apply(draft) }
                    close()
                }
                .keyboardShortcut(.defaultAction)
                .buttonStyle(.borderedProminent)
                .tint(Color(rgb: 0x272824))
            }
        }
        .font(.system(size: compact ? 12 : 13))
        .padding(compact ? 14 : 24)
        .frame(width: compact ? nil : 430, height: compact ? nil : 410)
        .background(.background.opacity(0.85), in: RoundedRectangle(cornerRadius: 16))
        .onAppear { draft = projects.folders.map(\.checked) }
        .onChange(of: projects.folders) {
            if draft != projects.folders { close() }
        }
    }

    private func folderLabel(_ folder: ProjectFolder) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "folder").foregroundStyle(.secondary)
            VStack(alignment: .leading, spacing: 3) {
                Text(folder.name).fontWeight(.medium)
                Text((folder.path as NSString).abbreviatingWithTildeInPath)
                    .font(.caption).foregroundStyle(.secondary)
            }
            .lineLimit(1).truncationMode(.middle)
            Spacer(minLength: 0)
        }
        .frame(height: compact ? 46 : 54)
        .help(folder.path)
    }

    private func addFolders() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = true
        panel.prompt = "Add"
        panel.message = "Choose project folders to share with Prompty."
        guard panel.runModal() == .OK else { return }
        draft.share(panel.urls)
    }
}
