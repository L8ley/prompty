import SwiftUI

@main
struct Installer: View {
    let tuck: CGImage
    static let size = CGSize(width: 620, height: 400)

    var body: some View {
        ZStack {
            RadialGradient(colors: [Color(rgb: 0x322f2b), Color(rgb: 0x201f1d), Color(rgb: 0x191918)],
                           center: .top, startRadius: 0, endRadius: 465)
            Wordmark(size: 42)
                .foregroundStyle(Color(rgb: 0xfaf9f3))
                .offset(y: -139)
            Path { path in
                path.move(to: CGPoint(x: 255, y: 181))
                path.addQuadCurve(to: CGPoint(x: 364, y: 179), control: CGPoint(x: 308, y: 150))
            }
            .stroke(LinearGradient(colors: [Color(rgb: 0xffb881).opacity(0.36), Color(rgb: 0xff9149)],
                                   startPoint: .leading, endPoint: .trailing),
                    style: StrokeStyle(lineWidth: 2.5, lineCap: .round, dash: [2, 6]))
            Path { path in
                path.move(to: CGPoint(x: 357, y: 165))
                path.addLine(to: CGPoint(x: 365, y: 179))
                path.addLine(to: CGPoint(x: 349, y: 182))
            }
            .stroke(Color(rgb: 0xff9149), style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
            // Finder draws black icon names even on a dark background.
            Rectangle()
                .fill(LinearGradient(colors: [Color(rgb: 0xf7f5ee), Color(rgb: 0xedeae1)],
                                     startPoint: .topLeading, endPoint: .bottomTrailing))
                .frame(height: 200)
                .offset(y: 100)
            Text("Drag Prompty to Applications.")
                .font(.system(size: 16, weight: .medium))
                .foregroundStyle(Color(rgb: 0x282724))
                .offset(y: 111)
            Image(decorative: tuck, scale: 2.5)
                .rotationEffect(.degrees(-9))
                .offset(x: 219, y: 153)
        }
        .frame(width: Self.size.width, height: Self.size.height)
        .clipped()
    }

    @MainActor static func main() throws {
        let resources = URL(filePath: CommandLine.arguments[1])
        let destination = URL(filePath: CommandLine.arguments[2])
        let frame = resources.appending(path: "pose-\(SPRITES).png")
        guard let sprite = NSBitmapImageRep(data: try Data(contentsOf: frame))?.cgImage,
              let tuck = sprite.copy(maskingColorComponents: [0, 0, 0, 0, 0, 0])
        else { throw CocoaError(.fileReadCorruptFile) }

        let renderer = ImageRenderer(content: Installer(tuck: tuck))
        let background = NSImage(size: size)
        for scale in [1, 2] {
            renderer.scale = CGFloat(scale)
            guard let image = renderer.cgImage else { throw CocoaError(.fileWriteUnknown) }
            let representation = NSBitmapImageRep(cgImage: image)
            representation.size = size
            background.addRepresentation(representation)
        }
        guard let tiff = background.tiffRepresentation else { throw CocoaError(.fileWriteUnknown) }
        try tiff.write(to: destination)
        try writeVolumeIcon(to: URL(filePath: CommandLine.arguments[3]))
    }
}
