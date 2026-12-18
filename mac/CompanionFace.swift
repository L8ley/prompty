import SwiftUI

extension Color {
    init(rgb: UInt32) {
        self.init(red: Double(rgb >> 16) / 255, green: Double(rgb >> 8 & 255) / 255, blue: Double(rgb & 255) / 255)
    }
}

struct Wordmark: View {
    let size: CGFloat

    var body: some View {
        Text("Prompty")
            .font(.custom("TimesNewRomanPSMT", size: size))
            .tracking(-size * 0.055)
            .fixedSize()
            .overlay(alignment: .topTrailing) {
                let side = size * 0.29
                Path { leaf in
                    leaf.move(to: CGPoint(x: 0, y: side))
                    leaf.addQuadCurve(to: CGPoint(x: side, y: 0), control: CGPoint(x: 1, y: 1))
                    leaf.addQuadCurve(to: CGPoint(x: 0, y: side), control: CGPoint(x: side * 0.85, y: side * 0.92))
                }
                .fill(LinearGradient(colors: [Color(rgb: 0xff9b45), Color(rgb: 0xf35917)],
                                     startPoint: .leading, endPoint: .trailing))
                .frame(width: side, height: side)
                .offset(y: -size * 0.03)
            }
    }
}

struct Artwork: View {
    let name: String

    var body: some View {
        if let image = NSImage(named: name) {
            Image(nsImage: image).resizable().scaledToFit()
        }
    }
}

struct CompanionPicker: View {
    @ObservedObject var host: HostClient
    let compact: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var slider

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Companion.allCases, id: \.self) { companion in
                let picked = companion == host.snapshot?.companion
                Button {
                    host.choose(companion)
                } label: {
                    HStack(spacing: compact ? 4 : 7) {
                        let side: CGFloat = compact ? 19 : 24
                        Artwork(name: companion.rawValue)
                            .frame(width: side, height: side).accessibilityHidden(true)
                        Text(companion.rawValue).font(.system(size: compact ? 12 : 13, weight: .medium))
                    }
                    .frame(width: compact ? 71 : 90, height: compact ? 26 : 34)
                    .contentShape(Capsule())
                    .background {
                        if picked {
                            Capsule().fill(scheme == .dark ? Color(rgb: 0x51514e) : .white)
                                .shadow(color: .black.opacity(0.16), radius: 2, y: 1)
                                .matchedGeometryEffect(id: "selection", in: slider)
                        }
                    }
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(picked ? .isSelected : [])
            }
        }
        .padding(compact ? 3 : 4)
        .background(.primary.opacity(0.065), in: Capsule())
        .animation(reduceMotion ? nil : .snappy(duration: 0.23), value: host.snapshot?.companion)
        .disabled(host.snapshot == nil)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Companion")
    }
}

struct CompanionFace: View {
    @ObservedObject var host: HostClient
    let preview: Bool
    let diameter: CGFloat
    let compact: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var started = Date()

    private var pose: Pose {
        preview ? IDLE : host.selection?.activity.pose ?? (host.snapshot == nil ? OFFLINE : IDLE)
    }

    private var caption: String {
        if preview { return "Pip" }
        if let item = host.selection { return item.status }
        if host.snapshot == nil { return "Host offline" }
        return host.snapshot?.sessions.isEmpty == true ? "At rest" : "Ready"
    }

    private var accent: Color {
        if pose == ERROR { return Color(rgb: 0xff9487) }
        if pose == WAITING || host.snapshot?.companion == .tuck { return Color(rgb: 0xffbd6f) }
        return Color(rgb: 0x74efda)
    }

    var body: some View {
        let glass = diameter * 0.93
        ZStack {
            casing
            VStack(spacing: 4) {
                TimelineView(.animation(minimumInterval: Double(TYPING_FRAME_MS) / 1000, paused: reduceMotion || pose == OFFLINE)) { tick in
                    let ms = reduceMotion ? 0 : Int64(max(0, tick.date.timeIntervalSince(started)) * 1000)
                    let frame = Int(sprite_index(pose, ms, 0, 0)) + (host.snapshot?.companion == .tuck ? Int(SPRITES) : 0)
                    Artwork(name: "pose-\(frame)")
                }
                .frame(width: glass * 0.82, height: glass * 0.82 * CGFloat(HEIGHT) / CGFloat(WIDTH))
                .onChange(of: pose) { started = Date() }
                if !compact {
                    Text(caption).font(.system(size: 17, weight: .semibold)).foregroundStyle(accent)
                    if let item = host.selection {
                        HStack(spacing: 6) {
                            Text(item.project)
                            if let code = item.label.code {
                                Text("·")
                                Text(code).monospaced().fixedSize()
                            }
                        }
                        .font(.system(size: 12)).foregroundStyle(.white.opacity(0.8))
                        .frame(maxWidth: glass * 0.6).lineLimit(1)
                    }
                }
            }
            .frame(width: glass, height: glass)
            .background(.black)
            .clipShape(Circle())
            .overlay {
                Circle().fill(RadialGradient(colors: [.white.opacity(0.17), .clear],
                                             center: .init(x: 0.18, y: 0), startRadius: 0, endRadius: glass * 0.52))
                    .overlay { Circle().strokeBorder(.white.opacity(0.13), lineWidth: 1).padding(2) }
                    .overlay { Circle().stroke(Color(rgb: 0x191815), lineWidth: 1.5) }
            }
            .shadow(color: .white, radius: 0.6, x: 1, y: 1)
            .shadow(color: .black.opacity(0.75), radius: 1, x: -1, y: -1)
            .offset(y: -diameter * 0.005)
        }
        .frame(width: diameter, height: diameter)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(caption)
    }

    private var casing: some View {
        let metal: [UInt32] = [0xfffef8, 0xbcb6ac, 0xfaf6ed, 0xbbb6ae, 0x938f86, 0xf2f0e9, 0xb6b0a5,
                               0x969288, 0xfbf9f1, 0xacaaa3, 0xd3d0ca, 0xfffffb, 0xfffef8]
        return ZStack {
            RoundedRectangle(cornerRadius: diameter * 0.02)
                .fill(LinearGradient(colors: [0x959086, 0xffffff, 0xbdb7ac, 0x857f74, 0x554f43].map(Color.init(rgb:)),
                                     startPoint: .top, endPoint: .bottom))
                .frame(width: diameter * 0.07, height: diameter * 0.11)
                .offset(x: -diameter * 0.48)
            RoundedRectangle(cornerRadius: diameter * 0.02)
                .fill(LinearGradient(colors: [0xb3501b, 0xffad6a, 0xff882d, 0xff7721, 0xdb5d0c, 0x722d08].map(Color.init(rgb:)),
                                     startPoint: .top, endPoint: .bottom))
                .frame(width: diameter * 0.07, height: diameter * 0.15)
                .offset(x: diameter * 0.488)
            Circle().fill(LinearGradient(colors: [.white, Color(rgb: 0x423e35)], startPoint: .topLeading, endPoint: .bottomTrailing))
            Circle().fill(AngularGradient(colors: metal.map(Color.init(rgb:)), center: .center, angle: .degrees(-125)))
                .padding(diameter * 0.008).offset(y: -diameter * 0.006)
        }
        .compositingGroup()
        .shadow(color: .black.opacity(0.23), radius: 2, y: 2)
        .shadow(color: .black.opacity(0.18), radius: diameter * 0.045, x: diameter * 0.02, y: diameter * 0.05)
    }
}
