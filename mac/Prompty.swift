import SwiftUI

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        FirmwareInstaller.isBusy ? .terminateCancel : .terminateNow
    }
}

@main
struct Prompty: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @StateObject private var projects: ProjectHost
    @StateObject private var bridge: BluetoothBridge
    @StateObject private var host: HostClient

    #if canImport(Sparkle)
    @StateObject private var updates = Updates()
    #endif

    init() {
        let projectHost = ProjectHost()
        let client = HostClient(projects: projectHost)
        _projects = StateObject(wrappedValue: projectHost)
        _host = StateObject(wrappedValue: client)
        _bridge = StateObject(wrappedValue: BluetoothBridge(host: client))
    }

    var body: some Scene {
        Window("Prompty", id: "prompty") {
            DeviceWindow(host: host, bridge: bridge, projects: projects)
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 862, height: 578)
        .windowResizability(.contentMinSize)
        #if canImport(Sparkle)
        .commands {
            CommandGroup(after: .appInfo) {
                Button("Check for Updates…", action: updates.check).disabled(!updates.canCheck)
            }
        }
        #endif

        Settings {
            Preferences(host: host, bridge: bridge, projects: projects)
                #if canImport(Sparkle)
                .environmentObject(updates)
                #endif
        }

        MenuBarExtra {
            PromptyMenu(host: host, bridge: bridge, projects: projects)
        } label: {
            if let mark = NSImage(named: "PromptyTemplate") {
                Image(nsImage: mark).renderingMode(.template).accessibilityLabel("Prompty")
            }
        }
        .menuBarExtraStyle(.window)
    }
}

struct DeviceWindow: View {
    @ObservedObject var host: HostClient
    @ObservedObject var bridge: BluetoothBridge
    @ObservedObject var projects: ProjectHost
    @Environment(\.colorScheme) private var scheme
    @State private var showingProjects = false
    @AppStorage("skippedDeviceSetup") private var skippedPairing = false
    @AppStorage("hasSeenWelcome") private var hasSeenWelcome = false
    @State private var welcome: SetupMotion?

    private var needsSetup: Bool {
        projects.bundled && projects.managesHost &&
            (projects.speechSetup != .ready || projects.roots.isEmpty ||
                (!bridge.hasSavedDevice && !skippedPairing && host.snapshot != nil))
    }

    var body: some View {
        GeometryReader { bounds in
            let width = min(bounds.size.width * 0.41, 460)
            HStack(spacing: 0) {
                VStack(spacing: 0) {
                    Spacer()
                    Wordmark(size: 43)
                    ConnectionMenu(bridge: bridge, compact: false)
                        .opacity(needsSetup ? 0 : 1)
                        .padding(.top, 6)
                    Spacer()
                    CompanionFace(host: host, preview: needsSetup || (projects.managesHost && projects.roots.isEmpty),
                                  diameter: min(width * 0.76, 270), compact: false,
                                  motion: bridge.pairedAt.map(SetupMotion.paired) ?? welcome)
                    Spacer()
                    CompanionPicker(host: host, compact: false).opacity(needsSetup ? 0 : 1)
                    Spacer()
                }
                .padding(.top, 12)
                .frame(width: width)
                .background(LinearGradient(colors: scheme == .dark
                    ? [Color(rgb: 0x272724), Color(rgb: 0x1e1e1b), Color(rgb: 0x242422)]
                    : [Color(rgb: 0xf7f5ee), Color(rgb: 0xedeae1), Color(rgb: 0xf2efe6)],
                    startPoint: .topLeading, endPoint: .bottomTrailing))
                Divider()
                if needsSetup {
                    SetupView(projects: projects, bridge: bridge, skippedPairing: $skippedPairing) {
                        showingProjects = true
                    }
                } else {
                    Conversations(host: host, projects: projects, compact: false) { showingProjects = true }
                        .padding(.horizontal, 28)
                        .padding(.bottom, 16)
                }
            }
        }
        .background(scheme == .dark ? Color(rgb: 0x191918) : Color(rgb: 0xfffefa))
        .foregroundStyle(scheme == .dark ? Color(rgb: 0xfaf9f3) : Color(rgb: 0x272824))
        .ignoresSafeArea(.container, edges: .top)
        .frame(minWidth: 754, minHeight: 510)
        .onChange(of: needsSetup, initial: true) {
            if needsSetup && !hasSeenWelcome {
                welcome = .welcome(Date())
                hasSeenWelcome = true
            } else if !needsSetup {
                welcome = nil
            }
        }
        .onChange(of: projects.speechSetup) {
            if projects.speechSetup == .ready && host.snapshot == nil { host.reconnect() }
        }
        .sheet(isPresented: $showingProjects) {
            ProjectEditor(host: host, projects: projects, compact: false) { showingProjects = false }
        }
    }
}

private struct ConnectionMenu: View {
    @ObservedObject var bridge: BluetoothBridge
    let compact: Bool

    private var title: String {
        if bridge.isConnected { return "Connected" }
        if bridge.isConnecting { return "Connecting" }
        return bridge.hasSavedDevice ? "Disconnected" : "Connect Device"
    }

    var body: some View {
        Menu {
            Text(bridge.status)
            DeviceAction(bridge: bridge)
            Divider()
            SettingsLink { Text("Settings…") }
            if compact {
                Button("Quit Prompty") { NSApp.terminate(nil) }
                    .keyboardShortcut("q")
            }
        } label: {
            HStack(spacing: 7) {
                Circle().fill(bridge.isConnected ? Color(rgb: 0x2b986e) : bridge.isConnecting ? .orange : .gray)
                    .frame(width: 7, height: 7)
                    .background(.primary.opacity(0.06), in: Circle().inset(by: -3))
                Text(title).font(.system(size: compact ? 12 : 13, weight: .medium))
                Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold))
            }
            .padding(5).contentShape(Rectangle())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .fixedSize()
        .help(bridge.status)
    }
}

struct PromptyMenu: View {
    @ObservedObject var host: HostClient
    @ObservedObject var bridge: BluetoothBridge
    @ObservedObject var projects: ProjectHost
    @Environment(\.openWindow) private var openWindow
    @Environment(\.colorScheme) private var scheme
    @State private var showingProjects = false

    private var height: CGFloat {
        let maximumRows = 6
        let count = host.snapshot?.sessions.count ?? 0
        let visibleRows = showingProjects ? maximumRows : min(max(count, count == 0 ? 3 : 2), maximumRows)
        return 560 - CGFloat(maximumRows - visibleRows) * Conversations.compactRowHeight
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Button {
                    openWindow(id: "prompty")
                    NSApp.activate()
                } label: {
                    Wordmark(size: 26)
                }
                .buttonStyle(.plain)
                .help("Show Prompty")
                Spacer()
                ConnectionMenu(bridge: bridge, compact: true)
            }
            .padding(.horizontal, 14)
            .frame(height: 42)
            HStack(spacing: 20) {
                CompanionFace(host: host, preview: projects.managesHost && projects.roots.isEmpty, diameter: 106,
                              compact: true, motion: bridge.pairedAt.map(SetupMotion.paired))
                VStack(alignment: .leading, spacing: 6) {
                    if let item = host.selection {
                        ActivityLabel(item: item, inverted: false)
                        Text(item.label.title).font(.system(size: 18, weight: .semibold))
                            .tracking(-0.45).lineLimit(2)
                        Identity(item: item, compact: true).foregroundStyle(scheme.muted)
                    } else {
                        Text(host.snapshot?.companion.rawValue ?? "Prompty").font(.title2.weight(.semibold))
                        Text(host.snapshot?.sessions.isEmpty == false ? "Select a conversation" : bridge.status)
                            .foregroundStyle(.secondary).lineLimit(2)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 13)
            .frame(height: 130)
            if showingProjects {
                ProjectEditor(host: host, projects: projects, compact: true) { showingProjects = false }
            } else {
                Conversations(host: host, projects: projects, compact: true) { showingProjects = true }
                    .padding(6)
                    .background(.background.opacity(0.85), in: RoundedRectangle(cornerRadius: 16))
                    .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(.primary.opacity(0.07)) }
                HStack {
                    CompanionPicker(host: host, compact: true)
                    Spacer()
                    Button {
                        showingProjects = true
                    } label: {
                        Label("Shared projects", systemImage: "folder")
                            .font(.system(size: 12, weight: .medium))
                        Image(systemName: "chevron.right").font(.caption2)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 10)
                .frame(height: 48)
            }
        }
        .padding(6)
        .frame(width: 412, height: height)
        .background(LinearGradient(colors: scheme == .dark
            ? [Color(rgb: 0x2b3132), Color(rgb: 0x202324)] : [.white, Color(rgb: 0xeff3f4), Color(rgb: 0xeaf0f1)],
            startPoint: .top, endPoint: .bottom))
        .foregroundStyle(scheme == .dark ? .white : Color(rgb: 0x192729))
        .onDisappear { showingProjects = false }
    }
}
