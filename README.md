# prompty

Prompty puts a live coding session on a 466 × 466 watch display. Swipe to another session, hold BOOT to speak and release to send. Pip and Tuck react to the agent and to your voice.

[Setup guide](https://l8ley.github.io/prompty/) · [Try the simulator](https://l8ley.github.io/prompty/simulator.html) · [See the companion studies](studies.png) · [Read the design proposal](direction.md)

## Install on a Mac

[Build from source](#build-the-mac-app-from-source) for now. The first signed installer will be available on [GitHub Releases](https://github.com/L8ley/prompty/releases). You can also open `simulator.html` offline without a board.

If you've built a local disk image, open it, drag **Prompty** to **Applications** and launch the copied app. The installer includes Node.js, the transcription engine and the board tools. You'll still need the coding agents you use. Prompty requires macOS 14 or later.

1. Click **Download model**. Prompty verifies the English speech model before using it. The download is about 148 MB. Dictation runs on your Mac. If macOS clears the model cache, Prompty will offer the download again.
2. Choose a project folder and click **Done**. The local host starts after you share a folder.
3. If the display isn't running Prompty yet, use **Install or update firmware via USB**. Then [pair over Bluetooth](#connect-the-board). You can skip pairing and return through Settings.

The local development disk image is ad hoc signed. Use a Developer ID signed and notarized build for public distribution. See [Mac packaging](mac/Distribution/README.md) to build a disk image or prepare an update.

## Build the Mac app from source

Use macOS 14 or later with Xcode Command Line Tools, Node.js 24 or later and CMake. The [English speech worker](host/speech/README.md) needs a C++17 compiler and internet access for its initial downloads. Install Node in a location the app can find, such as Homebrew's default bin directory.

```sh
npm ci
npm run speech
npm run mac
open mac/build/Prompty.app
```

The app is signed locally for development. You can move it to Applications. It includes the host code, WebSocket library and companion art. It uses the local Node executable and speech worker. Rebuild the app after changing the host or firmware art.

1. Open **Projects**, choose **Add Folder**, then click **Done**. Prompty includes conversations in subfolders. Only share directories you trust. Each agent keeps its existing permissions and may be able to act outside the folder.
2. Start Codex in that folder as usual and leave the terminal open. Choose a conversation in the window or the menu bar. Search by title, project, agent, status or six-character code. Both views follow the same selection and let you choose Pip or Tuck. Use the board to dictate messages.
3. Keep the app running for Bluetooth. You can close its window. Click the P in the menu bar, then the Prompty wordmark to reopen it. Quitting stops the host the app started.

Use **Shared projects** in the menu bar to turn folders on or off. A folder stays visible if you still share its parent. To remove a folder from the saved list, use the minus button in **Projects**. Applying changes to shared paths restarts the local host and interrupts any recording in progress.

## Connect the board

Use the standard Waveshare ESP32-S3-Touch-AMOLED-1.75. The packaged app includes **Install or update firmware via USB** in Settings. Use a USB data cable and close serial monitors first. Check the board marking and select its USB port. **Check & Back Up** restarts the device and saves a private 16 MB backup under `~/Library/Application Support/Prompty/Firmware Backups`. It can contain credentials.

Confirm the installation separately. On a compatible existing layout, Prompty writes only the app partition and preserves pairing. On a fully erased board, it also writes the bootloader and partition table. An incompatible layout or protected board stops the install. Leave USB connected until verification finishes. If you cancel after a backup, press RESET with BOOT released. For source builds, see the [firmware guide](firmware/README.md).

1. Choose **Pair device** during setup or use **Connect Device** in the main window. Allow Bluetooth access if asked.
2. Enter the six digits shown on the board in the macOS pairing prompt. Prompty then displays a second code. Confirm only if this code matches on both screens.
3. Check that the selected conversation is visible on the board. Prompty reconnects to that Mac over Bluetooth LE. Changing Wi-Fi networks doesn't require setup. The Mac must stay awake, unlocked and in range. Your agent may still need internet access.

Swipe up for sessions or sideways to change conversations. Tap the face for details. Hold the face to change companions. Hold BOOT to talk, tap the display while holding to discard, or release to submit. Keep BOOT released during reset. If the screen is dark, tap to wake it and check the target first.

The laptop stays out while Codex is working, including when it's reasoning or waiting for a command to finish. Typing doesn't track individual commands. A raised hand means Codex needs your attention. The animated thought bubble appears while Prompty processes your recording or switches sessions.

To stop reconnecting, choose **Disconnect**. For a lost board, choose **Forget Device** in Prompty and forget the device in macOS Bluetooth settings. To transfer a board to another Mac, also [clear its bond over USB](firmware/README.md#reset-pairing).

## Run in Terminal

For browser controls, start the host before opening the Mac app. Run `npm start -- --root .` and open the private link it prints. A restart creates a new link. Repeat `--root /path/to/project` to share other directories. The Mac app connects to this host and shows its project list as read-only. The browser, Mac app and board follow the same selection. The Mac controls can change the target and companion. The host rejects typed prompts and recordings on that connection.

Hold Space outside the text field or hold the microphone button. Allow microphone access and speak when **Listening** appears. Escape cancels. You can also type and press Enter. Shift+Enter starts another line. Use `npm start -- --root . --text-only` without the speech worker. The [offline simulator](simulator.html) uses sample sessions and never sends a prompt.

The browser host also has a Linux lock check. It requires a local graphical session with working `loginctl` reporting and remains unverified. The Bluetooth bridge currently requires the Mac app.

## What you can send

| Agent | Discovery and actions |
| --- | --- |
| Codex CLI | Loaded local conversations on the shared daemon. Steering and idle follow-ups require a verified 0.178.0 or 0.179.0 connection. Other versions are view-only when readable. |
| Claude Code | Automatic session status. An [opt-in development channel](host/agents/README.md) can forward idle follow-ups. A forwarded message has no agent receipt. |
| Codex desktop | Only sessions reachable on the same supported daemon and eligible for direct input. Standalone desktop control is unverified. |
| Claude desktop | No direct integration. |

Prompty displays up to 12 sessions. It never resumes an unloaded conversation. A short plain-text Codex question can be answered as a regular follow-up. Structured questions and approvals stay on the computer.

**Push to talk** sends to the Codex conversation you selected when you pressed the button. Release to send, even if a reply finished or another message arrived while you were speaking. Codex steers the current turn or starts a follow-up if idle. No pause is required before release.

**Sent** means Codex accepted the message. If a terminal approval is pending, Codex can wait to act on your message until you resolve the approval on the computer. Speech cannot grant permission. Check the terminal before retrying a missing receipt. Prompty never retries a prompt automatically. Queue is available in the simulator only.

## Privacy and limitations

- The board sends numbered 20 ms IMA ADPCM audio frames over an encrypted Bluetooth link. The Mac verifies a signature against the board key saved during pairing before sharing conversations. The app decodes audio to PCM. The host accepts local connections only on `127.0.0.1:7331`. Keep `~/.prompty/desktop.json` and the browser link private. They grant control over shared sessions. The host transcribes in memory with whisper.cpp. Live captions follow the last 15 seconds. On release, the host transcribes the full recording and sends only the final text to the agent. It enters the agent's normal history and the agent may use a cloud provider.
- Release within two minutes. Holding longer cancels the recording without submitting a partial prompt. Rebuild the speech worker with `npm run speech` and restart the host before updating the firmware so both clients receive the recording limit.
- The host shares session labels and limited previews. Locking the computer clears the session list on the next check. Other people holding a paired board can send prompts while the computer is unlocked.
- Host preferences live under `~/.prompty`. The app stores shared folder paths and the paired board's public key in macOS preferences. The board stores its bond and private key in unencrypted flash. Protect the hardware and any flash backups. Unpairing does not securely erase old flash sectors.
- This is a development build. Recognition can miss a negation or a code identifier. Verify the microphone, Bluetooth range, screen legibility and battery runtime on your hardware before relying on it away from the desk.

## Verify

After speech setup, run the following in the project directory. The Codex test needs a supported CLI on PATH. Run the native app tests on macOS. The Codex test uses a disposable home, a real app server, a simulated board and a scripted local model. It does not write to personal conversations.

```sh
npm run check
npm run test:mac
npm run test:codex
node host/speech/benchmark.mjs
```

The [firmware guide](firmware/README.md) covers native tests and hardware checks. For the first paired trial, use a disposable project. Start dictating while Codex is working and release after its reply finishes. Verify one message in the same terminal. Cancel a recording and try again with a locked computer. Neither attempt should send a message.

## License

Prompty's original code and artwork are available under the [MIT license](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for dependencies, fonts and model weights.
