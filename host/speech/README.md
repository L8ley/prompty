# Local English speech

From the project root, run the following on a little-endian Mac or Linux host with Node 24 or newer, Bash, curl, tar, CMake, a C++17 toolchain and a SHA-256 checker. On macOS, use the Command Line Tools and CMake. Linux uses sha256sum.

```sh
bash host/speech/setup.sh
node --test host/speech/*.test.mjs
node host/speech/benchmark.mjs
```

Setup verifies SHA-256 for [whisper.cpp v1.9.6](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.6) and the [English base model](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-base.en.bin). It builds a local worker and loads the model once to check it. The release archive has no Git metadata, so CMake can print Git lookup errors. Look for `ready` and a successful exit. Rerun after changing the C++ source or if the cache is cleared. Restart the host after setup.

The cache lives under `~/Library/Caches/Prompty/speech` on macOS and `~/.cache/prompty/speech` on Linux. Once installed, the worker runs offline over private pipes. The test and timing check use the public speech sample shipped in the verified source archive. Neither needs a microphone, agent session or network.

The timing check streams the same five-second clip in 20 ms frames at 24 kHz five times. It reports process startup separately, then time since press for the first preview and time since release for the final text. Each run requires a preview and checks all final words including the negation. This measures only local speech, excludes agent delivery and hardware latency, and does not estimate accuracy on other speech.

## Recording contract

Keep one `createSpeech()` instance open while the host needs speech and call `close()` at shutdown. Call `begin({ sampleRate, onPartial })` once per press. Push ordered mono signed 16-bit little-endian PCM buffers at 16 or 24 kHz. The transport must check frame continuity and cancel on a gap or disconnect. PCM by itself carries no sequence information.

The worker announces its limit at startup. The host reads `speech.maxSeconds` and publishes `recordingLimitMs` to the board and browser. Two minutes bounds the raw audio buffer at 5,760,000 bytes at 24 kHz. The host allows five more seconds for delivery of captured frames. Extra audio cancels the take.

If the worker stops, `speech.maxSeconds` drops to zero and the interrupted recording is discarded. The host starts one replacement and enables voice again once it reports ready. If it fails before the next recording, restart the host.

The first preview can appear after 700 ms of audio. If the worker needs more context, it gets another chance at the regular 850 ms mark. Previews cover the latest 15 seconds and can change. Send only the result of `await recording.finish()` after checking the target again. A fresh beam search uses the full recording on release. `cancel()` discards the recording immediately. A decode already in progress can finish in the worker, but its result is ignored. No captured audio is written to disk or logged.

Speak as soon as recording starts and release when you're done. No silence is required at either end. Prompty transcribes what the microphone captured, so releasing in the middle of a word can change the message. Silence, sustained overload and low-confidence speech still prompt a retry.
