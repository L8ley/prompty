import AppKit

func appIcon(pixels: Int) throws -> CGImage {
    // Small sizes have wider eyes, a heavier smile and a larger side button.
    let sourceSize = pixels <= 64 ? pixels : 1024
    let url = URL(filePath: "mac/Artwork/Dial/\(sourceSize).png")
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else {
        throw CocoaError(.fileReadCorruptFile)
    }
    let image: CGImage?
    if pixels == sourceSize {
        image = CGImageSourceCreateImageAtIndex(source, 0, nil)
    } else {
        let options: [CFString: NSNumber] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: NSNumber(value: pixels)
        ]
        image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }
    guard let image, image.width == pixels, image.height == pixels else {
        throw CocoaError(.fileReadCorruptFile)
    }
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
