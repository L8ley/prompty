<a href="https://l8ley.github.io/prompty/">
  <picture>
    <source media="(prefers-reduced-motion: no-preference)" srcset="docs/images/prompty.webp">
    <img src="docs/images/prompty-still.webp" width="100%" alt="Prompty, a face for your coding agent. Pip types on a tiny laptop while Tuck listens.">
  </picture>
</a>

<p align="center">
  <a href="https://l8ley.github.io/prompty/guide.html"><strong>Get started</strong></a>
  &nbsp;·&nbsp;
  <a href="https://l8ley.github.io/prompty/simulator.html">Simulator</a>
  &nbsp;·&nbsp;
  <a href="https://l8ley.github.io/prompty/support.html">Troubleshooting</a>
</p>

**Prompty is a handheld Bluetooth companion for Codex.** Start a task in your terminal and step away. On the round display, Pip and Tuck type while Codex works and raise a hand when it needs you.

Swipe up to choose a conversation. Hold **BOOT** on the lower right to speak and release to send. Your Mac transcribes your voice locally and sends only the final text to your agent. Approvals stay on your computer.

Press **PWR** on the upper right to put the display to sleep or wake it. Hold it to power off the board.

## Build one

Use the standard [Waveshare ESP32-S3-Touch-AMOLED-1.75](https://www.waveshare.com/esp32-s3-touch-amoled-1.75.htm), a USB data cable and a Mac running macOS 14 or later. The 1.75C is unsupported. Voice replies require a verified Codex CLI 0.178.0 or 0.179.0 session.

[Download Prompty for Apple silicon](https://github.com/L8ley/prompty/releases/download/v0.2.2/Prompty-8-arm64.dmg) to install the app and set up the board over USB. You can also build the [Mac app](https://l8ley.github.io/prompty/developers.html#source) and [firmware](firmware/README.md) from source.

[Agent support](https://l8ley.github.io/prompty/using.html#agents) · [Controls](https://l8ley.github.io/prompty/using.html#controls) · [Privacy](https://l8ley.github.io/prompty/support.html#privacy)

---

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
