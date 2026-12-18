import AppKit

// Unpack firmware/artwork.mjs's RGB565 runs once at build time.
let bytes = try Data(contentsOf: URL(filePath: CommandLine.arguments[1]))
let output = URL(filePath: CommandLine.arguments[2])
let icons = URL(filePath: CommandLine.arguments[3])
let width = Int(WIDTH), height = Int(HEIGHT)
let count = Int(SPRITES) * 2
let paletteSize = 256

func render(_ index: Int) throws -> CGImage {
    try bytes.withUnsafeBytes { data in
        let start = Int(data.loadUnaligned(fromByteOffset: index * 4, as: UInt32.self))
        let end = index + 1 == count ? bytes.count :
            Int(data.loadUnaligned(fromByteOffset: (index + 1) * 4, as: UInt32.self))
        guard start >= count * 4, end <= bytes.count, end > start + paletteSize * 2, end.isMultiple(of: 2),
              let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height,
                bitsPerSample: 8, samplesPerPixel: 3, hasAlpha: false, isPlanar: false, colorSpaceName: .deviceRGB,
                bytesPerRow: width * 3, bitsPerPixel: 24), let pixels = bitmap.bitmapData
        else { throw CocoaError(.fileReadCorruptFile) }
        let words = data.bindMemory(to: UInt16.self)
        var offset = 0
        for run in words[(start / 2 + paletteSize)..<(end / 2)] {
            let color = Int(words[start / 2 + Int(run & 255)])
            let length = Int(run >> 8)
            guard offset + length * 3 <= width * height * 3 else { throw CocoaError(.fileReadCorruptFile) }
            for _ in 0..<length {
                pixels[offset] = UInt8((color >> 11) * 255 / 31)
                pixels[offset + 1] = UInt8(((color >> 5) & 63) * 255 / 63)
                pixels[offset + 2] = UInt8((color & 31) * 255 / 31)
                offset += 3
            }
        }
        guard offset == width * height * 3, let image = bitmap.cgImage else { throw CocoaError(.fileReadCorruptFile) }
        return image
    }
}

func writePNG(_ image: CGImage, to file: URL) throws {
    guard let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
    else { throw CocoaError(.fileWriteUnknown) }
    try png.write(to: file)
}

for index in 0..<count {
    try autoreleasepool {
        try writePNG(render(index), to: output.appending(path: "pose-\(index).png"))
    }
}

let pip = try render(Int(IDLE.rawValue))
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = size * scale
        guard let context = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { throw CocoaError(.fileWriteUnknown) }
        let ratio = CGFloat(pixels) / CGFloat(width)
        context.scaleBy(x: ratio, y: ratio)
        let bounds = CGRect(x: 28, y: 28, width: width - 56, height: width - 56)
        context.addPath(CGPath(roundedRect: bounds, cornerWidth: 78, cornerHeight: 78, transform: nil))
        context.clip()
        context.fill(bounds)
        context.interpolationQuality = .high
        context.draw(pip, in: CGRect(x: 0, y: (width - height) / 2, width: width, height: height))
        guard let image = context.makeImage() else { throw CocoaError(.fileWriteUnknown) }
        let suffix = scale == 2 ? "@2x" : ""
        try writePNG(image, to: icons.appending(path: "icon_\(size)x\(size)\(suffix).png"))
    }
}
