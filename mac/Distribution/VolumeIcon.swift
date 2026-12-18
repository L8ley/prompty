import SwiftUI

private struct VolumeIcon: View {
    let dial: CGImage

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 105, style: .continuous)
                .fill(LinearGradient(colors: [0x424345, 0x77797c, 0x555658, 0x363839, 0x555658, 0x303132].map { Color(rgb: $0) },
                                     startPoint: .leading, endPoint: .trailing))
                .frame(width: 824, height: 774)
                .offset(y: 56)
            RoundedRectangle(cornerRadius: 105, style: .continuous)
                .fill(LinearGradient(colors: [Color(rgb: 0xf5f3ec), Color(rgb: 0xd0cfcb), Color(rgb: 0xa5a5a3)],
                                     startPoint: .topLeading, endPoint: .bottomTrailing))
                .overlay(RoundedRectangle(cornerRadius: 105, style: .continuous).stroke(.white.opacity(0.6), lineWidth: 6))
                .frame(width: 824, height: 716)
                .offset(y: -62)
            Image(decorative: dial, scale: 1)
                .resizable()
                .frame(width: 650, height: 650)
                .shadow(color: .black.opacity(0.22), radius: 10, y: 8)
                .offset(y: -62)
            Capsule().fill(Color(rgb: 0x73f5de))
                .frame(width: 82, height: 24)
                .offset(x: 250, y: 370)
        }
        .frame(width: 1024, height: 1024)
    }
}

@MainActor func writeVolumeIcon(to destination: URL) throws {
    try writeIconSet(to: destination) { pixels in
        let renderer = ImageRenderer(content: VolumeIcon(dial: try appIcon(pixels: pixels)))
        renderer.scale = CGFloat(pixels) / 1024
        guard let image = renderer.cgImage else { throw CocoaError(.fileWriteUnknown) }
        return image
    }
}
