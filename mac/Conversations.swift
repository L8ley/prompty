import SwiftUI

extension ColorScheme {
    var muted: Color { self == .dark ? Color(rgb: 0xbabbb5) : Color(rgb: 0x696963) }
}

extension Conversation {
    var activity: (pose: Pose, icon: String) {
        switch state {
        case .idle: (IDLE, "circle.fill")
        case .thinking: (THINKING, "ellipsis")
        case .working: (WORKING, "waveform")
        case .waiting: (WAITING, "exclamationmark.bubble")
        case .approval: (WAITING, "exclamationmark.shield")
        case .completed: (COMPLETED, "checkmark.circle")
        case .error: (ERROR, "exclamationmark.triangle")
        case .disconnected: (OFFLINE, "bolt.slash")
        }
    }
}

struct ActivityLabel: View {
    let item: Conversation
    let inverted: Bool
    @Environment(\.colorScheme) private var scheme

    private var tint: Color {
        let bright = inverted || scheme == .dark
        switch item.state {
        case .idle, .disconnected: return inverted ? .white.opacity(0.78) : scheme.muted
        case .approval, .waiting: return Color(rgb: bright ? 0xffbf80 : 0xac4a0b)
        case .error: return Color(rgb: bright ? 0xff9487 : 0xb02e2b)
        default: return Color(rgb: bright ? 0x74efda : 0x007568)
        }
    }

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: item.activity.icon)
                .font(.system(size: item.state == .idle ? 6 : 12))
                .accessibilityHidden(true)
            Text(item.status).font(.system(size: 12, weight: .medium))
        }
        .foregroundStyle(tint)
        .fixedSize()
    }
}

struct Identity: View {
    let item: Conversation
    let compact: Bool

    var body: some View {
        HStack(spacing: 5) {
            if compact {
                Text(item.project).truncationMode(.middle)
                Text("·")
            }
            Text(item.agent)
            if let code = item.label.code {
                Text("·")
                Text(code).font(.system(size: compact ? 10.5 : 11, design: .monospaced)).fixedSize()
            }
        }
        .font(.system(size: compact ? 11.5 : 12))
        .lineLimit(1)
    }
}

struct Conversations: View {
    static let compactRowHeight: CGFloat = 46
    @ObservedObject var host: HostClient
    @ObservedObject var projects: ProjectHost
    let compact: Bool
    let openProjects: () -> Void
    @Environment(\.colorScheme) private var scheme
    @Environment(\.openWindow) private var openWindow
    @State private var filter = ""
    @State private var searching = false
    @FocusState private var searchFocused: Bool

    var body: some View {
        VStack(spacing: 0) {
            header
            if projects.speechSetup != .ready {
                empty("Set up dictation", "Finish installing the speech model on this Mac.") {
                    Button("Show Prompty") {
                        openWindow(id: "prompty")
                        NSApp.activate()
                    }
                }
            } else if projects.managesHost && projects.roots.isEmpty {
                empty(projects.unavailableNotice ?? "Choose a project", "Share conversations in a folder and its subfolders with Prompty.") {
                    if !compact { Button("Shared projects", action: openProjects) }
                }
            } else if let snapshot = host.snapshot {
                if let notice = projects.unavailableNotice {
                    Button(notice, action: openProjects).buttonStyle(.link).padding(.bottom, 8)
                }
                if !snapshot.message.isEmpty {
                    empty("Conversations unavailable", snapshot.message)
                } else if snapshot.sessions.isEmpty {
                    empty("No conversations yet", snapshot.providers?["codex"] == "unavailable"
                        ? "Open Codex in a shared project and check that its local daemon is running."
                        : "Start a task in a shared project to see it here.")
                } else {
                    conversationList
                }
                if !host.notice.isEmpty {
                    Text(host.notice).foregroundStyle(.secondary).padding(8)
                }
            } else {
                empty("Host offline", projects.hostNotice ?? "Waiting for the local host.") {
                    ReconnectHost(host: host, projects: projects)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    private func empty(_ title: String, _ subtitle: String, @ViewBuilder action: () -> some View = { EmptyView() }) -> some View {
        VStack(spacing: 12) {
            Text(title).font(.system(size: compact ? 16 : 21, weight: .semibold))
            Text(subtitle).foregroundStyle(.secondary).frame(maxWidth: 280)
            action()
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var header: some View {
        HStack(spacing: 10) {
            if searching {
                HStack {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                    TextField("Find conversations", text: $filter)
                        .textFieldStyle(.plain)
                        .focused($searchFocused)
                        .onAppear { searchFocused = true }
                        .onExitCommand { endSearch() }
                        .onSubmit {
                            if let first = host.matches(filter).first {
                                host.select(first.id)
                                endSearch()
                            }
                        }
                    Button("Close search", systemImage: "xmark.circle.fill", action: endSearch)
                        .labelStyle(.iconOnly).foregroundStyle(.secondary)
                }
                .padding(.horizontal, 9)
                .frame(height: 29)
                .background(.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
            } else {
                Text("Conversations")
                    .font(.system(size: compact ? 13 : 23, weight: .semibold))
                    .tracking(compact ? -0.1 : -0.8)
                Spacer()
                Button("Find conversations", systemImage: "magnifyingglass") { searching = true }
                    .labelStyle(.iconOnly)
                    .keyboardShortcut("f")
                    .font(.system(size: compact ? 13 : 15))
                    .frame(width: 30, height: 30)
                    .help("Find conversations")
            }
            if !compact {
                Button(action: openProjects) {
                    Label("Projects", systemImage: "folder")
                        .font(.system(size: 13, weight: .medium))
                        .padding(.horizontal, 11)
                        .frame(height: 30)
                        .background(.background.opacity(0.4), in: RoundedRectangle(cornerRadius: 9))
                        .overlay { RoundedRectangle(cornerRadius: 9).strokeBorder(.primary.opacity(0.14)) }
                }
            }
        }
        .buttonStyle(.plain)
        .padding(.leading, compact ? 10 : 0)
        .frame(height: compact ? 36 : 78)
    }

    private func endSearch() {
        filter = ""
        searching = false
    }

    @ViewBuilder private var conversationList: some View {
        let matches = host.matches(filter)
        if matches.isEmpty {
            empty("No matches", "Try another conversation, project or agent.")
        } else {
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(spacing: 0) {
                        if compact {
                            rows(matches)
                        } else {
                            let groups = Dictionary(grouping: matches, by: \.project)
                            ForEach(matches.filter { groups[$0.project]?.first?.id == $0.id }) { first in
                                HStack(spacing: 8) {
                                    Label(first.project, systemImage: "folder").lineLimit(1)
                                    Rectangle().fill(.primary.opacity(0.09)).frame(height: 1)
                                }
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(scheme.muted)
                                .padding(.horizontal, 11)
                                .padding(.top, first.id == matches.first?.id ? 5 : 18)
                                .padding(.bottom, 9)
                                if let group = groups[first.project] { rows(group) }
                            }
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
                .onChange(of: host.selection?.id, initial: true) {
                    if let id = host.selection?.id { proxy.scrollTo(id) }
                }
            }
        }
    }

    private func rows(_ items: [Conversation]) -> some View {
        ForEach(items) { item in
            let selected = item.id == host.selection?.id
            let hint = item.hint(selected: selected, speech: host.snapshot?.speech == true)
            ConversationRow(item: item, selected: selected, compact: compact, hint: hint) {
                host.select(item.id)
                endSearch()
            }
        }
    }
}

private struct ConversationRow: View {
    let item: Conversation
    let selected: Bool
    let compact: Bool
    let hint: String
    let choose: () -> Void
    @Environment(\.colorScheme) private var scheme
    @State private var hovered = false

    private var fill: Color {
        if !selected { return .primary.opacity(hovered ? 0.045 : 0) }
        if compact { return Color(rgb: scheme == .dark ? 0x224943 : 0xe2f3ef) }
        return Color(rgb: scheme == .dark ? 0x393a37 : 0x272824)
    }

    var body: some View {
        let inverted = selected && !compact
        Button(action: choose) {
            HStack(spacing: 9) {
                if compact {
                    Image(systemName: selected ? "checkmark.circle.fill" : "bubble.right")
                        .foregroundStyle(selected ? Color(rgb: scheme == .dark ? 0x74efda : 0x008375) : .secondary)
                        .font(.system(size: selected ? 16 : 14))
                        .frame(width: 18)
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: compact ? 2 : 4) {
                    Text(item.label.title)
                        .font(.system(size: compact ? 13.5 : 15, weight: .medium))
                        .tracking(-0.15)
                    Identity(item: item, compact: compact)
                        .foregroundStyle(inverted ? .white.opacity(0.76) : scheme.muted)
                }
                Spacer(minLength: 0)
                ActivityLabel(item: item, inverted: inverted)
            }
            .padding(.horizontal, compact ? 9 : 13)
            .frame(height: compact ? Conversations.compactRowHeight : 56)
            .foregroundStyle(inverted ? .white : Color.primary)
            .lineLimit(1)
            .background(fill, in: RoundedRectangle(cornerRadius: compact ? 10 : 12))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovered = $0 }
        .help(hint.isEmpty ? item.name : item.name + "\n" + hint)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityHint(hint)
    }
}
