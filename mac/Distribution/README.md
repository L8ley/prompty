# Build the Mac installer

To package the installer, select Xcode 26 or later and install CMake, Python 3.11 or later, Node.js 24 or later and [ESP-IDF 5.5.5](../../firmware/README.md). The build uses `IDF_PATH` or `~/esp/esp-idf`. The build installs a pinned copy of dmgbuild in a temporary Python environment. It needs internet access. Finder can stay closed. Build on the processor architecture you're distributing.

```sh
npm ci
npm run dmg
```

Xcode compiles the layered Dial icon for macOS 26 and later. Older Macs use the bundled `Prompty.icns`.

The locally signed disk image is `mac/build/Prompty.dmg`. Its application bundle is also available at `mac/build/distribution/Prompty.app`. The app uses its own Node executable and speech worker. A separate `npm run mac` build uses the developer's installed tools.

## Test the image

```sh
npm run speech
npm run check
npm run test:mac
npm run test:dmg
```

The disk image check mounts the image read only and uses the downloaded model and public audio sample to exercise the bundled engine. It checks that the firmware and notices are present and that the image excludes esptool. It never flashes a device. To exercise the simulated USB tests with packaged images, run `PROMPTY_FIRMWARE_DIR="$PWD/mac/build/distribution/Prompty.app/Contents/Resources/Firmware" npm run test:mac`.

Before publishing, try the copied app on a fresh Mac account. Verify model download, cancellation and retry, folder selection, Bluetooth pairing, and a voice prompt in a disposable conversation. On a test board, back up the flash, confirm the displayed target version, update and verify automatic reconnection with the original pairing. Keep the USB cable connected through verification.

## Sign a public release

Review the [third-party notices](../../THIRD_PARTY_NOTICES.md) before release. The first USB check downloads esptool directly from Espressif. Prompty pins the archive and executable SHA-256 digests for each architecture in [ESPTool.swift](../ESPTool.swift). It checks Espressif's Developer ID signature on setup and rechecks the executable digest before every USB command. To test first use, start with an empty `~/Library/Caches/Prompty/usb` on a test account. Verify that a second check works offline.

Use a Mac with Apple's Developer ID Application certificate and private key in Keychain. Configure an [Apple notarytool profile](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution) and a separate [Sparkle signing key](https://sparkle-project.org/documentation/). Use a different feed URL for each architecture. Keep the same app identifier and signing keys between releases.

Run these commands in Bash at the repository root. On the first release, create the Sparkle key and back it up securely. On subsequent builds, skip the key creation step. The app embeds the public key.

```bash
source mac/Distribution/sparkle.sh
prepare_sparkle "$(mktemp -d)"
"$SPARKLE_BIN/generate_keys" --account com.l8ley.Prompty
export SU_PUBLIC_ED_KEY="$("$SPARKLE_BIN/generate_keys" --account com.l8ley.Prompty -p)"
```

Set the remaining variables in the release environment.

| Variable | Value |
| --- | --- |
| `DEVELOPER_ID_APPLICATION` | Exact Developer ID Application identity shown by `security find-identity -v -p codesigning`, including team ID |
| `NOTARY_PROFILE` | Keychain profile name for `xcrun notarytool` |
| `PROMPTY_BUILD_NUMBER` | A positive integer larger than any prior build on this feed |
| `SU_FEED_URL` | Optional HTTPS override. Releases default to `updates/<architecture>/appcast.xml` under the homepage in `package.json`. |
| `SU_PUBLIC_ED_KEY` | Base64 public key matching the Sparkle private key |

For isolated release automation, `SPARKLE_KEY_FILE` can point to a protected signing key file outside the checkout instead of using Keychain. Never commit signing material.

```sh
npm run release:mac
npm run test:dmg -- mac/build/release/Prompty.dmg
```

The release command submits the signed image to Apple's notary service, staples the result and generates a feed under `mac/build/release`. It signs the feed, binds it to this app and checks the disk image signature against the embedded public key. Keep the signing key backed up. The app rejects unsigned feeds and checks the update before extraction. It leaves publication to the maintainer.

## Publish an update

Use a new package version for each release. The feed points at the GitHub repository in `package.json`. Forks should change both `repository` and `homepage`, use their own app identifier and create their own keys.

1. Create a draft GitHub Release for the exact commit you built. Tag it `v` followed by the package version. Attach the versioned `Prompty-<build>-<architecture>.dmg` for each supported architecture. The firmware is inside the disk image.
2. After testing, publish the release. Download the URL in each generated feed and compare the file with the tested image. Keep earlier images available for clients with cached feeds.
3. Copy each signed `appcast.xml` unchanged to `docs/updates/arm64/` or `docs/updates/x86_64/`. Merge the feeds into `main`. With GitHub Actions as the Pages source, [the Pages workflow](../../.github/workflows/pages.yml) publishes them alongside the guide. Verify that the public XML matches the signed bytes. Test the upgrade on a previous signed build before announcing it.

To preview the static site, run `bash docs/build.sh _site` with a new output directory and open `_site/index.html`. The site includes only the guide, simulator, their assets and any published feeds.

[Automatic checks](https://sparkle-project.org/documentation/customization/) are opt-in. Users can change the preference in Settings or use **Check for Updates** in the Prompty menu. Local builds without feed configuration omit Sparkle. Firmware travels with the app and requires separate USB confirmation. A Mac update never flashes a board.
