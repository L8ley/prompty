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
