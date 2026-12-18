import AppKit

let bytes = try Data(contentsOf: URL(filePath: CommandLine.arguments[1]))
let output = URL(filePath: CommandLine.arguments[2])
let icons = URL(filePath: CommandLine.arguments[3])
let width = Int(WIDTH), height = Int(HEIGHT)

func render(_ frame: [UInt16]) throws -> CGImage {
    guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height,
            bitsPerSample: 8, samplesPerPixel: 3, hasAlpha: false, isPlanar: false, colorSpaceName: .deviceRGB,
            bytesPerRow: width * 3, bitsPerPixel: 24), let pixels = bitmap.bitmapData
    else { throw CocoaError(.fileReadCorruptFile) }
    for (i, value) in frame.enumerated() {
        let color = Int(value)
        pixels[3 * i] = UInt8((color >> 11) * 255 / 31)
        pixels[3 * i + 1] = UInt8(((color >> 5) & 63) * 255 / 63)
        pixels[3 * i + 2] = UInt8((color & 31) * 255 / 31)
    }
    guard let image = bitmap.cgImage else { throw CocoaError(.fileReadCorruptFile) }
    return image
}

guard let sprites = bytes.withUnsafeBytes({ sprites_load($0.bindMemory(to: UInt8.self).baseAddress, $0.count) })
else { throw CocoaError(.fileReadCorruptFile) }
defer { free(sprites) }
var frame = [UInt16](repeating: 0, count: width * height)
for index in 0..<(Int(SPRITES) * 2) {
    try autoreleasepool {
        _ = sprite_draw(sprites, Int32(index - 1), Int32(index), &frame)
        try writePNG(render(frame), to: output.appending(path: "pose-\(index).png"))
    }
}

try writeIconSet(to: icons, render: appIcon)
