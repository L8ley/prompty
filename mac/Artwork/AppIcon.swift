import AppKit

private func color(_ hex: Int, alpha: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: CGFloat(hex >> 16) / 255, green: CGFloat(hex >> 8 & 255) / 255,
            blue: CGFloat(hex & 255) / 255, alpha: alpha)
}

private func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }

private func cushion(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, roundness: CGFloat) -> CGPath {
    let p = CGMutablePath()
    let dx = w * roundness
    let dy = h * roundness
    p.move(to: point(x, y - h))
    p.addCurve(to: point(x + w, y), control1: point(x + dx, y - h), control2: point(x + w, y - dy))
    p.addCurve(to: point(x, y + h), control1: point(x + w, y + dy), control2: point(x + dx, y + h))
    p.addCurve(to: point(x - w, y), control1: point(x - dx, y + h), control2: point(x - w, y + dy))
    p.addCurve(to: point(x, y - h), control1: point(x - w, y - dy), control2: point(x - dx, y - h))
    p.closeSubpath()
    return p
}

func appIcon(pixels: Int) throws -> CGImage {
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8,
                                  bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { throw CocoaError(.fileWriteUnknown) }
    let canvasSize: CGFloat = 1024
    let scale = CGFloat(pixels) / canvasSize
    let isSmallest = pixels == 16
    context.translateBy(x: 0, y: CGFloat(pixels))
    context.scaleBy(x: scale, y: -scale)
    context.setLineCap(.round)

    func fill(_ shape: CGPath, _ rgb: Int) {
        context.setFillColor(color(rgb))
        context.addPath(shape)
        context.fillPath()
    }

    func gradient(_ shape: CGPath, _ tones: [Int], _ start: CGPoint, _ end: CGPoint) throws {
        guard let ramp = CGGradient(colorsSpace: space, colors: tones.map { color($0) } as CFArray, locations: nil)
        else { throw CocoaError(.fileWriteUnknown) }
        context.saveGState()
        context.addPath(shape)
        context.clip()
        context.drawLinearGradient(ramp, start: start, end: end, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
        context.restoreGState()
    }

    func stroke(_ shape: CGPath, _ rgb: Int, _ weight: CGFloat, _ alpha: CGFloat = 1) {
        context.setStrokeColor(color(rgb, alpha: alpha))
        context.setLineWidth(weight)
        context.addPath(shape)
        context.strokePath()
    }

    let tile = CGMutablePath()
    tile.move(to: point(398, 100))
    for sign in [CGFloat(1), -1] {
        let transform = CGAffineTransform(translationX: canvasSize / 2, y: canvasSize / 2).scaledBy(x: sign, y: sign)
        func corner(_ x: CGFloat, _ y: CGFloat) -> CGPoint { point(x, y).applying(transform) }
        tile.addLine(to: corner(114, -412))
        tile.addCurve(to: corner(353, -353), control1: corner(257, -412), control2: corner(304, -402))
        tile.addCurve(to: corner(412, -114), control1: corner(402, -304), control2: corner(412, -257))
        tile.addLine(to: corner(412, 114))
        tile.addCurve(to: corner(353, 353), control1: corner(412, 257), control2: corner(402, 304))
        tile.addCurve(to: corner(114, 412), control1: corner(304, 402), control2: corner(257, 412))
    }
    tile.closeSubpath()
    try gradient(tile, [0x373a36, 0x1d2222, 0x0f1315], point(390, 100), point(620, 930))
    context.addPath(tile)
    context.clip()
    stroke(tile, 0xfff9ea, 6, 0.17)

    context.translateBy(x: canvasSize / 2, y: isSmallest ? 570 : 564)
    context.rotate(by: (isSmallest ? -4 : -6) * .pi / 180)
    let stem = CGMutablePath()
    stem.move(to: point(-22, -190))
    stem.addQuadCurve(to: point(10, -268), control: point(-20, -246))
    stroke(stem, 0xfff9ed, isSmallest ? 35 : 22)

    context.saveGState()
    if pixels <= 32 {
        context.translateBy(x: -8, y: -239)
        let growth: CGFloat = isSmallest ? 1.24 : 1.10
        context.scaleBy(x: growth, y: growth)
        context.translateBy(x: 0, y: 239)
    }
    let upper = CGMutablePath()
    upper.move(to: point(-11, -241))
    upper.addCurve(to: point(119, -333), control1: point(-7, -311), control2: point(49, -343))
    let leaf = CGMutablePath()
    leaf.addPath(upper)
    leaf.addCurve(to: point(-11, -241), control1: point(112, -261), control2: point(64, -226))
    try gradient(leaf, [0xff7a2e, 0xf14d14], point(54, -312), point(74, -240))
    upper.addQuadCurve(to: point(-11, -241), control: point(71, -268))
    try gradient(upper, [0xffb451, 0xff752e], point(7, -333), point(64, -248))
    context.restoreGState()

    for x in [CGFloat(-292), 292] {
        fill(cushion(x, 27, 62, 66, roundness: 0.84), 0xd94c14)
        try gradient(cushion(x, 19, 62, 62, roundness: 0.84), [0xffa34f, 0xff762d], point(x, -44), point(x, 82))
    }
    let contour = cushion(0, 8, 297, 213, roundness: 0.767)
    context.saveGState()
    context.setShadow(offset: CGSize(width: 0, height: -22 * scale), blur: 38 * scale, color: color(0x000000, alpha: 0.48))
    fill(contour, 0xb8bcb5)
    context.restoreGState()
    try gradient(contour, [0xe7e1cd, 0xaeb8b5], point(0, 70), point(0, 215))
    let shell = cushion(0, -2, 297, 206, roundness: 0.767)
    try gradient(shell, [0xfffef6, 0xfff8e8, 0xede4d0], point(-64, -168), point(92, 231))
    let screen = cushion(0, 12, isSmallest ? 240 : 251, isSmallest ? 138 : 149, roundness: 0.77)
    fill(screen, 0x061112)
    context.saveGState()
    context.addPath(screen)
    context.clip()
    let glass = cushion(0, 25, 252, 149, roundness: 0.77)
    try gradient(glass, [0x233236, 0x101f23, 0x0b1719], point(-117, -119), point(40, 160))
    context.restoreGState()

    for side in [CGFloat(-1), 1] {
        let eye = CGMutablePath()
        let x = side * (isSmallest ? 111 : 108)
        eye.move(to: point(x, -22))
        eye.addLine(to: point(x, 36))
        context.saveGState()
        context.setShadow(offset: .zero, blur: 28 * scale, color: color(0x43fdcc, alpha: 0.18))
        stroke(eye, 0x73f5de, isSmallest ? 78 : 68)
        context.restoreGState()
        if !isSmallest {
            let blush = CGMutablePath()
            blush.move(to: point(side * 171, 50))
            blush.addLine(to: point(side * 196, 50))
            stroke(blush, 0xff8742, pixels == 32 ? 29 : 15)
        }
    }
    let smile = CGMutablePath()
    let start: CGFloat = isSmallest ? 34 : 49
    smile.move(to: point(-31, start))
    smile.addQuadCurve(to: point(31, start), control: point(0, start + 42))
    stroke(smile, 0x73f5de, isSmallest ? 48 : pixels == 32 ? 27 : 16)

    guard let image = context.makeImage() else { throw CocoaError(.fileWriteUnknown) }
    return image
}

func writePNG(_ image: CGImage, to file: URL) throws {
    guard let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
    else { throw CocoaError(.fileWriteUnknown) }
    try png.write(to: file)
}

func writeIconSet(to icons: URL, render: (Int) throws -> CGImage) throws {
    for size in [16, 32, 128, 256, 512] {
        for scale in [1, 2] {
            let image = try render(size * scale)
            let suffix = scale == 2 ? "@2x" : ""
            try writePNG(image, to: icons.appending(path: "icon_\(size)x\(size)\(suffix).png"))
        }
    }
}
