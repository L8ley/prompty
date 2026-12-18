# prompty

This is the original feasibility study and proposal. The [project guide](https://l8ley.github.io/prompty/guide.html) describes the current Bluetooth LE connection, native Mac app, local Node.js host, ESP-IDF build and integration limits. The experiments below describe the prototype before implementation.

## Build the reply first

**Start with Pip and one live Codex conversation.** Leave the terminal open, carry prompty across the room, hear nothing, see Pip looking for you, and answer a short question. Walk back to the same terminal and see the reply exactly once in the right conversation. That is the first demo I would ship to a builder.

The board has the parts for it. The strongest result of this investigation is that a second client actually reached a running, normally launched Codex CLI in an isolated test. The biggest outstanding risks are concurrent input, first-syllable capture, legibility at 44.45 mm and battery life with Wi-Fi connected. I would spend the first hardware iteration on those four questions.

[Open the offline simulator](simulator.html) or [see the native-pixel studies](studies.png). The simulator runs directly in a browser. Hold **Space** or the orange button, then release. Try **Working**, hold Space and click **Simulate a different turn starting**. Switch to **Screens** for the question, approval and error treatments. The enclosure is a design study. The display coordinates are real.

*Feasibility review • 17 December 2026 • macOS • Codex CLI 0.178.0 • Claude Code 2.1.290*

## What worked

I used the installed CLIs, generated both sets of Codex protocol schemas and ran a read-only discovery probe. The running server listed two loaded conversations in this project with different states. No text, approval or resume operation went to a personal session. `claude agents --json` returned an empty array. I could verify its availability here, but had no live Claude session to test.

For the write tests I used an isolated home, a dedicated temporary working directory, a private socket and a loopback model fixture. The terminal and app server were the real Codex binaries. The fixture returned scripted text and never requested tools. I tested an explicit `--remote unix://...` endpoint first, then a normal `codex 'papaya-23'` launch with the private profile. Neither required a paid model request.

| Experiment | Result |
| --- | --- |
| Discover the already running thread from a second client | Passed on both paths. A single terminal could expose an additional empty thread. The CLI thread even reported source `vscode`. A process count, source label or directory is a poor address. |
| Subscribe by ID, append `cobalt-51` to the idle thread | Passed. The terminal displayed the second message and reply, the model fixture received the original and new text, and the ID and working directory matched. |
| Deliver `saffron-64` to an active turn | Passed. `turn/steer` returned the captured turn ID and the history held both inputs in that turn. The fixture observed an interrupted response during steering. Streaming clients must tolerate that. |
| Deliver a delayed steer after completion and again during a different turn | Codex returned `-32600` in each situation. The later turn contained no stale message. |
| Detect a real permission request, recover during a device outage, or measure board performance | Still to test. No user hooks, settings, firmware or charging parameters were changed. |

**Delivery rule.** Steer is the default. Queue is a saved preference. Capture the preference and active Codex turn ID on button-down. If the turn ends, changes, becomes blocked or cannot be identified before submission, stop. Never switch delivery methods automatically.

## Compatibility

"Live" below means the host can reach the runtime responsible for this conversation. A saved transcript alone earns no write controls. Capabilities should be advertised for each session, since a single machine can have several launch modes.

| Surface, in priority order | Discover and identify | Monitor | Submit to existing session | Questions and approvals |
| --- | --- | --- | --- | --- |
| **Codex CLI** | Verified against the shared local daemon. Get loaded IDs and indexed metadata. Separate idle, active and historical entries. | Verified status, turn and item events after joining. Poll loaded metadata for other sessions. | Verified same-thread start and same-turn steer. Embedded or unreachable instances remain read-only. | Protocol supports typed questions, command, file and permission requests. Confirm each request actually reaches this client. Start with alerts and computer review. |
| **Claude Code CLI** | Supported `claude agents --json`, including live interactive and background sessions. A blocked job can outlive its process. IDs can be absent. | Poll status and `waitingFor`. Optional trusted hooks reduce latency and distinguish tool activity, notifications and turn ends. | Channels can deliver to a running, opted-in session. They queue events and can batch them. No equivalent same-turn guarantee. Ordinary unconfigured sessions get observation only. | Channel permission relay can answer supported tool prompts. Terminal can win first. Local trust and setup dialogs stay there. Test typed questions separately. |
| **Codex desktop / ChatGPT desktop** | Probe the same local server with a disposable desktop conversation. A shared library, deep link or matching source field is insufficient proof. | Trusted hooks are a fallback where enabled. Test which desktop events fire. | Conditional on a verified shared owner and a round trip visible in the app. No independent general desktop injection API established here. | Only native requests routed to our client qualify. Otherwise surface the need and return to the app. |
| **Claude desktop** | Local Code sessions share hook configuration with CLI. Anthropic's hardware API reports aggregate Code and Cowork activity. | Official BLE snapshots include counts, recent entries and an optional current permission prompt. | No targeted prompt operation in that BLE contract. Desktop resume is a handoff after closing the CLI. General Chat, remote and cloud sessions have no assumed support. | BLE supports matching a prompt ID for once or deny. The hint can lack project context. Keep it display-only until attribution is sufficient. |

### Why these paths

**Codex.** The [app server](https://learn.chatgpt.com/docs/app-server) already provides the event stream and request types. The [SDK](https://learn.chatgpt.com/docs/codex-sdk) is helpful for automation, while [trusted hooks](https://learn.chatgpt.com/docs/hooks) can observe lifecycle events on clients we cannot join. A hook must return promptly when the host is absent and leave native permission handling intact. Do not require hooks on the verified path. [CLI commands](https://learn.chatgpt.com/docs/developer-commands?surface=cli) include explicit remote attachment, resume, fork and queue. Fork creates different history. Resume on a different server can create another writer. Queueing can persist work for an unloaded thread, and even a failed optional resume can exit successfully. None meets the confirmed steering rule.

**Claude.** Prefer [agent view JSON](https://code.claude.com/docs/en/agent-view#list-sessions-as-json) and [hooks](https://code.claude.com/docs/en/hooks) over parsing mutable files. A standard MCP tool is callable by the agent. The [Channels preview](https://code.claude.com/docs/en/channels) adds inbound events to MCP and requires launch opt-in plus an allowed plugin and applicable organization policy. A custom plugin's development flag is unsuitable for public onboarding. The [channel contract](https://code.claude.com/docs/en/channels-reference#notification-format) has no delivery acknowledgment. Show "Sent to channel" at most. A tool reply is separate evidence. Keep the channel bound to the initiating session, and disable writes when identity is ambiguous. [Remote Control](https://code.claude.com/docs/en/remote-control) works via Anthropic's service for its clients. [Agent SDK resume](https://code.claude.com/docs/en/agent-sdk/sessions) is appropriate for a deliberate handoff, outside the first build.

**Desktop.** [Codex remote connections](https://learn.chatgpt.com/docs/remote-connections) and [Codex Micro](https://learn.chatgpt.com/docs/features/codex-micro) demonstrate first-party control. They don't establish a third-party hardware API. [Claude Desktop](https://code.claude.com/docs/en/desktop#use-the-cli-and-desktop-together) shares local configuration and can continue a closed terminal session. [Hardware Buddy](https://github.com/anthropics/claude-desktop-buddy) is a real exception to the two-component design. Its [BLE protocol](https://github.com/anthropics/claude-desktop-buddy/blob/main/REFERENCE.md) could support a later standalone glance mode. It cannot replace the host for voice and precise multi-agent addressing.

Avoid screen scraping, terminal keystrokes, private database edits and Accessibility automation. A focused pane can change while a person speaks. Keep Rex optional for opening an explicitly associated terminal later.

## Product and motion

**Give the circle one job at a time.** The face carries the state. A short conversation title identifies the work, a smaller line identifies project and agent, and two small marks show link and battery. After a quiet interval, fade the text on the desk. Bring identity back before a reply. With more than one candidate, never guess a target on first use.

1. **Start normally.** Pair once and allow the host to expose specific project roots. Start Codex as usual. A single eligible thread can appear immediately. If there are several, choose one. Use a short worktree label or unique suffix when titles collide.
2. **Step away.** Keep the computer awake on the same reachable LAN. Pip glances toward an edge when another conversation needs attention. A small amber point persists there. The selected conversation stays put. Lift to brighten, tap to inspect, swipe horizontally for adjacent threads or swipe up for the picker. One row names the conversation and its project. Group by project once the list exceeds one page. Swipe down to leave.
3. **Respond.** A question lifts Pip's gaze. Tap for one short, complete question. Pin the target before enabling capture. Immediate eye contact and a recording light precede the first level sample. Hold to speak, tap the face while holding to discard, release to end capture and submit. The meter settles, the light turns off and the eyes track transcription. Show a short transcript and "Sending" until the host receives a native acknowledgment. A silent clip, clipped start, ambiguous choice or uncertain transcription gets a retry. Never silently repeat a submission.
4. **Handle interruptions.** Differentiate a conversational follow-up, an actual structured question and a permission. Show exact short choices only when the whole question and consequences fit. A free-form reply goes only to a verified text destination. Permission details, secret fields, diffs and long choices stay on the computer. A spoken "yes" never approves a tool. The first release only alerts on approvals.
5. **Come back.** A finished turn gets one brief celebration, then rests. A failed turn gets a concerned expression and a short reason. A recoverable tool error during ongoing work should not trigger a failure alarm. On a lost connection, dim, cross out the link and block input. Reconnect automatically and show the refreshed truth before enabling capture.

### One button, one preference

Keep **While working** in host preferences. Choose it once for all eligible Codex conversations. The device always uses the same hold, speak and release gesture. An idle prompt still starts a turn. An answer to a pending question still goes to that question. Approval requests stay on the computer.

| While working | What happens on release |
| --- | --- |
| **Steer current turn** · default | "Use SQLite instead" reaches the same active turn. Earlier actions remain in effect. |
| **Queue for next turn** | "Write a changelog when you're done" waits until the current turn finishes. Show the pending message and let the user cancel it. |

If the selected method is unavailable, explain why and leave the message unsent. Stop work stays separate. Canceling a recording or a queued message must never interrupt the running agent.

Try **Preferences** below the talk button in the simulator. Choose **Queue for next turn**, then **Working**. Hold and release Space. Tap the face to cancel the simulated pending item. The choice stays in this browser when local storage is available. Changing it applies to future recordings only.

**Release gate for Queue.** Keep Queue in the simulator until a pinned Codex version can list a native queued item, observe consumption, cancel by server ID and report if the item already started. Test exit, unload, restart and lost acknowledgments. A timer is only appropriate in the mockup.

**Keep the device quiet.** No ambient recording, wake word, spoken output, feed of logs, live token totals or scrollable diffs. Test a single optional "find this terminal" action after reliable routing. It could save more time than a fourth screen.

### Companion studies

![Pip and Tuck at rest, with ten more screens at native resolution](studies.png)

**Pip** is the default companion. His mint eyes find something interesting, then the cream shell follows. The orange sprout bends a little past its resting position and springs back. Press the button and he looks right at you. His sprout responds to the rhythm of your voice.

**Tuck** moves a little faster. One ear flicks at a time. Both perk up when you speak and flatten when the connection drops. A brief wag gives away his excitement. When he needs an answer, he shows you the pink pads of one paw.

In the [simulator](simulator.html), switch between **Thinking**, **Working** and **Waiting**. Pause motion to compare their silhouettes. On the board, cover the captions and check whether someone at desk distance can tell which state needs a reply. Repeat with the punctuation hidden.

| State | Primary cue without text | Timing to try on hardware |
| --- | --- | --- |
| Idle | Suspended body, tiny gaze shifts, relaxed open eyes | Vary the blink interval. Avoid a synced breathing and blink loop. |
| Listening | Sprout perks up, eyes widen, voice level appears below | React on the button edge. Fast attack and slower decay follow speech. |
| Thinking | Hand under chin, eyes up to one side | Eyes lead the head. Pause between changes. |
| Working | Eyes scan over a small laptop, hands tap | Tie larger shifts to actual tool starts. Coalesce bursts. |
| Waiting | Direct eye contact and one raised hand | A short wave, then a long pause. |
| Completed | Closed smiling eyes, lifted body, brief glints | Compress, rise and settle once in about a second. |
| Error | Uneven brows and a small recoil | Preserve the expression until inspected or superseded. |
| Disconnected | Lowered eyes, drooping arms, broken link | Fade once. Reconnect attempts stay invisible. |
| Sleeping | Downturned closed lids and tucked arms | Settle, dim, then blank the panel. |

Use a 466 × 466 logical surface centered at 233,233. At 1.75 inches this is roughly 266 pixels per inch. Set important text near the center, calculate available width at both edges of each line using the circle chord, then reserve lateral padding. Aim for 24 to 29 px primary type and 18 to 21 px secondary. Three 84 px rows are about 8 mm each. Test at arm's length. Use shape and movement alongside color. The palette starts at black, near-white, sea green `#76F7DF`, warm amber for attention and coral for capture or concern. Separate the latter two with a recording light versus an expression. Offer reduced motion and shift persistent marks slightly to vary AMOLED wear.

The [browser study](simulator.html) uses procedural Canvas drawing and timed sample events. Session switching, expressions and the push-to-talk journey work offline. "Local mic" under Preferences uses an optional browser analyser while held. It measures amplitude only. Transcription, reconnect state, agent activity and the battery reading are illustrative. A full-size browser circle has the correct pixel count but its physical size depends on the monitor. The silver case and orange side key are proposed enclosure details.

For the next simulator, replay sanitized, timestamped host events and provide deterministic blink seeds and a frame scrubber. Once the device renderer exists, compile that same pose and drawing code to WebAssembly for RGB565 comparisons. Compare recorded poses against browser reference frames and photographs of the board. Browser FPS says nothing about DMA, glass scanout or current.

## What belongs on the board

Use the [Waveshare 1.75 documentation](https://docs.waveshare.com/ESP32-S3-Touch-AMOLED-1.75), [schematic](https://files.waveshare.com/wiki/ESP32-S3-Touch-AMOLED-1.75/ESP32-S3-Touch-AMOLED-1.75.pdf) and [pin and audio reference](https://github.com/waveshareteam/ESP32-S3-Touch-AMOLED-1.75/blob/54816190c194c3a9cf612f85063899c89b18a776/HARDWARE_REFERENCE.md) for the standard board. Check the PCB marking before flashing. The separately documented 1.75C needs its own validation.

| Hardware | Consequence |
| --- | --- |
| ESP32-S3R8, two LX7 cores up to 240 MHz, 512 KB SRAM, 8 MB PSRAM and 16 MB external flash | Suitable for a small 2D compositor and audio capture. Leave inference and transcript history on the computer. Internal memory is shared with the system and radio. |
| CO5300 over QSPI, 466 × 466 round AMOLED, CST9217 two-point touch over I²C | Use RGB565 transfers, even-aligned dirty windows and touch interrupts. The controller can show more colors than this transfer format. Preview the flat colors in RGB565. Verify the BSP's horizontal offset of 6 and TE synchronization on GPIO13. |
| Two front mics into ES7210, ES8311 playback, amplifier and speaker connection | No extra mic required. Start with one clean channel. The vendor profile is 24 kHz, 16-bit, four-slot TDM receive. Slots are mic 1, playback reference, mic 2, unused. Use the masks. Blind stereo averaging would mix in the reference. Keep playback off. |
| BOOT on GPIO0, PWR through the power circuitry and EXIO4 | Use BOOT for talk after startup. Require a release after reset before arming. Holding it through reset can enter download mode. Leave power to PWR. Try an external momentary key on exposed GPIO16 if the grip or wake behavior warrants it. |
| QMI8658 IMU, PCF85063 RTC, TCA9554 expander, shared I²C on GPIO14/15 | Schedule slow telemetry away from touch and audio configuration. Test lift-to-wake on the direct IMU interrupt. Avoid continuously polling orientation. No gesture should approve or send. |
| 2.4 GHz Wi-Fi, Bluetooth LE, USB-C, microSD and expansion header | USB for flashing and pairing. Wi-Fi for the local link. Skip SD, GPS and BLE in the first build. Keep the antenna and microphone openings clear of the case and palm. |
| AXP2101 power management, 3.7 V MX1.25 battery port | Read battery presence, charging state and gauge. Verify the gauge with this pack before showing percentages. Use a coarse icon at a glance. |

You reported successful USB charging with your **3.7 V, 310 mAh 502030** cell. Use it for the first trial. No additional electronics are required for the basic demo. A data cable, angled non-slip cradle and a case with a tactile key are useful. A current profiler, logic analyzer and high-speed camera are test equipment. Check the [mechanical drawings](https://docs.waveshare.com/ESP32-S3-Touch-AMOLED-1.75/Resources-And-Documents) and measure your assembly before committing to a shell.

For builders, document pack polarity and manufacturer charge limits per supported pack. The [Waveshare power example](https://github.com/waveshareteam/ESP32-S3-Touch-AMOLED-1.75/blob/54816190c194c3a9cf612f85063899c89b18a776/examples/esp-idf/01_AXP2101/main/port_axp2101.cpp#L119-L128) explicitly programs 400 mA and 4.2 V. The [AXP2101 manual, section 6.7](https://files.waveshare.com/wiki/common/X-power-AXP2101_SWcharge_V1.0.pdf) describes programmable limits. Neither describes a measured setting on your unit. Keep charger changes out of the first demo.

## System design

The ESP32 owns every immediate reaction. A per-user host owns every decision that can affect an agent. Start on macOS, then validate the same protocol on Linux. Test Windows separately because transport and launch behavior differ. Support one computer per device first.

| Choice | Recommendation and tradeoff |
| --- | --- |
| Host | A small Go executable for discovery, connection state, policy and local IPC. Use a reviewed WebSocket implementation supporting Unix sockets and TLS. This needs dependency review. Go avoids shipping a separate runtime. TypeScript would make generated Codex bindings easier to use but adds runtime packaging. Validate against schemas emitted by the exact local CLI in either case. |
| Firmware | ESP-IDF 5.5.5 as the initial reproducible baseline from the [vendor build matrix](https://github.com/waveshareteam/ESP32-S3-Touch-AMOLED-1.75#-supported-toolchains). Start with the board support package, esp_lcd, FreeRTOS and small pre-rendered layers. Compare the vendor LVGL 9 partial-refresh example with the same workload before adopting its UI framework. |
| Speech | A local [whisper.cpp](https://github.com/ggml-org/whisper.cpp#memory-usage) worker, initially base.en for English. Its documented base footprint is about 388 MB of host memory and 142 MiB on disk. Compare tiny.en on slower machines using the same recordings. Load on demand or keep warm while the device is awake. Report cold start separately. |
| Transport | One outbound, mutually authenticated WebSocket from the device to the host on the LAN. Bidirectional control and a small stream of PCM share ordering and reconnect logic. BLE is attractive for alerts and pairing, but adds platform handling and audio throughput tests. USB-only loses mobility. Direct cloud integration loses local session ownership. |
| Extension | Let adapters return a normalized event plus available actions. The device draws the actions it understands. Keep thread and provider details on the host. Use ordinary asset files and named poses. Defer a plugin system, theme editor and multi-board abstraction until a second implementation needs them. |

### Trace a reply

1. **Discover.** Read `codex app-server daemon version` and verify the socket is private to the signed-in user. Reach that server using [WebSocket over the Unix socket](https://github.com/openai/codex/blob/rust-v0.178.0/codex-rs/app-server-transport/src/transport/unix_socket.rs). The [proxy](https://github.com/openai/codex/blob/rust-v0.178.0/codex-rs/cli/src/app_server_proxy.rs) forwards bytes. A plain newline JSON probe timed out. Starting a separate stdio server would change ownership. Negotiate `initialize` and `initialized`. Page `thread/loaded/list`, match `thread/list` metadata in batches of at most 100 IDs on this version, and exclude empty drafts, subagents and disallowed roots. Show unavailable if a [launch mode](https://github.com/openai/codex/blob/rust-v0.178.0/codex-rs/tui/src/daemon_startup.rs) has no reachable owner.
2. **Subscribe narrowly.** Read metadata with `thread/read`. Join only the selected, verified loaded ID via `thread/resume` with `excludeTurns: true`, with no setting overrides. Recheck ID, directory and permissions. This is a stateful operation. Test the race where the runtime unloads before resume. Unsubscribe when selection changes so the host cannot keep every thread alive. Use bounded rescans to reconcile the rest. Don't infer presence of a TUI from "loaded."
3. **Project state.** Map active without a tool to thinking, current tool work to working, `waitingOnUserInput` or `waitingOnApproval` to distinct pending kinds and `systemError` to error. Observe `turn/completed` and its actual status before celebrating. Interrupted means stopped. Never infer a structured question by punctuation. An ordinary final message can be inspected and answered as a follow-up.
4. **Pin.** Send the device opaque session handles, short labels, a connection generation, monotonic revision, state and permitted actions. The selected view maps to the host, provider, server instance, thread UUID, canonical working root and current turn or request ID. At press, bind a random utterance ID to that snapshot and the current delivery preference. Capture locally into a bounded buffer immediately and transmit only after authorization. A mismatched revision affecting the target, expired session or second writer resolving the question invalidates the action.
5. **Capture.** Send versioned JSON control frames and tagged binary frames with sequence numbers. At 24 kHz mono signed 16-bit PCM, a 20 ms frame is 960 bytes, or 48,000 bytes per second before framing. Extract one channel before transmission. Resample with filtering to 16 kHz on the host. Compute voice energy locally with a noise floor and a short attack. Give control frames priority and cap the backlog. Drop an incomplete utterance with visible feedback. Never splice partial audio or replay a recording after reconnect.
6. **Submit.** Release stops sampling. The host verifies frame continuity, transcribes in memory and checks the target again. For a working session, reject changed, review or compaction turns. Steer uses `turn/steer` with `expectedTurnId`. Queue requires the verified native queue path and its own receipt. For an idle follow-up use `turn/start` only after checking it is still idle. No working-directory, model, sandbox or approval overrides. Structured questions need the matching typed response with valid option IDs. Ordinary permission requests never take this path.
7. **Observe the result.** A native accepted turn ID, tool start and successful completion are separate events. Keep an idempotency record with the device and utterance IDs, destination, dispatch state and native receipt. Commit "dispatching" before the call. On duplicate release return the existing result. On uncertain acceptance show "Check terminal" and reconcile. Don't retry a write blindly. A [native queue row receives its own UUID](https://github.com/openai/codex/blob/rust-v0.178.0/codex-rs/state/src/runtime/queued_items.rs#L79-L106). A client message ID alone is insufficient proof of deduplication.

**A race worth fixing before release.** Codex 0.178.0 [can steer in turn/start](https://github.com/openai/codex/blob/rust-v0.178.0/codex-rs/app-server/src/request_processors/turn_processor.rs#L810-L855). The idle check and the call are separate. A terminal user could start a turn between them. Serialize Prompty writes and invalidate on intervening events, but don't claim this prevents external writers. Race two clients in a disposable fixture. If there is no atomic idle-only guard, restrict unattended replies requiring that guarantee to versioned request responses and guarded steering. Make a general idle follow-up an explicit thread-level action or keep it on the computer until the race is resolved.

**Connection loss.** Use heartbeats, bounded exponential reconnect with jitter and a full state snapshot after a new handshake. Drop old generations. Restore the previous selection only if identity still matches. If the host sleeps or the LAN disappears, show offline. Leaving the LAN is out of scope. Discard unsent audio and invalidate outstanding action tokens. A lost receipt remains unknown until reconciled.

### Privacy and permission boundaries

Pair by USB during first flash. Exchange host trust material and a device-generated public key, compare a short fingerprint on both screens and confirm physically. Issue a unique revocable device certificate. Discover by mDNS with a manual address fallback. Treat discovered addresses as untrusted. Verify the host certificate and require the device certificate on every connection. The [ESP WebSocket client](https://docs.espressif.com/projects/esp-protocols/esp_websocket_client/docs/latest/index.html#tls) needs explicit verification configuration. Never forward the Codex socket, provider credentials or arbitrary RPC methods over Wi-Fi.

Run as the current user. Default to no shared projects until selected. Gate each message by pairing, schema, length, sequence, target and capability. Suppress sensitive previews on lock, disable writes while locked by default and show why. This matters if the laptop auto-locks while you walk away. Offer a deliberate, timed paired-device session before stepping away only after reviewing the risk of a lost device. Provide unpair on either end. Follow [Espressif's storage and firmware security guidance](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/security/security.html) for a release profile with protected keys and signed updates. Keep irreversible provisioning separate from developer flashing.

No wake word or pre-press audio. Disable capture on release, cancel, link failure and timeout. Keep raw audio, transcripts and request bodies out of logs and persistent queues. Purge temporary buffers on every exit. Submitted text still enters the selected provider's normal session and may leave the computer under that provider's settings. Local speech recognition only keeps the microphone audio local.

For later approval support, treat even `item/tool/requestUserInput` as potentially permission-bearing. Bind a single-use response to the native connection, request, turn and full action. Destroy it on [serverRequest/resolved](https://learn.chatgpt.com/docs/app-server), disconnect, interruption or expiry. Only consider a deliberate on-screen decision for a complete, attributable, low-risk action. If anything is truncated or the native client already answered, defer. Never grant persistent policy changes from this device.

## Frame, memory and energy budgets

These are calculations and proposed targets. There are no board measurements yet.

### Draw the smallest change

The [board display header](https://github.com/waveshareteam/ESP32-S3-Touch-AMOLED-1.75/blob/54816190c194c3a9cf612f85063899c89b18a776/firmware/brookesia/components/waveshare__esp32_s3_touch_amoled_1_75/include/bsp/display.h) specifies 16 bits per pixel. The [BSP](https://github.com/waveshareteam/ESP32-S3-Touch-AMOLED-1.75/blob/54816190c194c3a9cf612f85063899c89b18a776/firmware/brookesia/components/waveshare__esp32_s3_touch_amoled_1_75/esp32_s3_touch_amoled_1_75.c#L657-L701) uses the [CO5300 QSPI macro](https://github.com/espressif/esp-iot-solution/blob/master/components/display/lcd/esp_lcd_co5300/include/esp_lcd_co5300.h#L123-L138). The upstream default I found is 40 MHz. Check the resolved component, actual bus clock and panel refresh before relying on it.

| RGB565 transfer | Payload | Ideal cost at 40 MHz × 4 bits |
| --- | ---: | ---: |
| Full 466 × 466 rectangle | 434,312 B | 21.72 ms, at most 46.05 frames/s |
| Full rectangle at 60 FPS | 26.06 MB/s | Exceeds the 20 MB/s raw ceiling |
| 320 × 260 moving body | 166,400 B | 8.32 ms |
| 200 × 100 eye region | 40,000 B | 2.00 ms |
| 208 × 60 level meter | 24,960 B | 1.25 ms |

Black corners save AMOLED emission. They still cost bytes in a rectangular flush. At 60 FPS there are 16.67 ms for all work. Bus commands, alignment, contention, composition and scanout reduce the usable budget. Aim for **60 FPS for listening and eye motion**, **30 FPS for large transitions** and **12 to 20 FPS while drifting**, with no flush for still frames. Prefer stable 30 over irregular 60. Use the panel TE line for synchronization and measure its actual refresh rate.

Cache the flat shell and visor in small RGB565 layers with masks. Draw the eyes, mouth and sprout procedurally. Keep the body still during most blinks and level changes. Invalidate the old and new bounds, merge only nearby windows, round for the panel, then overlap composition with the previous strip's DMA transfer. Only reuse a strip after completion. Skip obsolete poses on missed deadlines. Render from elapsed time so a dropped frame never slows the character. The control and audio tasks must never wait on a display flush.

| Working allocation | Initial budget | Where |
| --- | ---: | --- |
| Two full-width 24-line transfer strips | 44,736 B total | Internal DMA-capable RAM |
| Four 10 ms raw TDM receive buffers | 7,680 B plus descriptors | Internal DMA-capable RAM |
| Half-second mono backlog | 24,000 B | PSRAM, bounded |
| Optional RGB565 compositing surface | 424.1 KiB | PSRAM |
| Masks, pose assets and glyph cache | Up to 1.5 MiB initially | Flash assets, active subset in PSRAM |
| Wi-Fi, TLS, RTOS, queues and stacks | Measure at connection and reconnect peaks | Reserve internal RAM before expanding caches |

Start with a target of at least 64 KiB internal free at worst load and a largest free block of at least 32 KiB. Measure both. Neither the 512 KB headline nor [external RAM](https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/api-guides/external-ram.html) substitutes for suitable DMA memory. Track the linker map, stack high-water marks, flash partition fit and minimum heap. Budget two firmware slots for recoverable updates before adding more art.

### Battery and latency

Your nominal energy is **1.15 Wh** from 3.7 V × 0.310 Ah. Eight hours requires under 38.75 mA average at the battery even before allowing for unusable capacity. At hypothetical battery-side averages of 40, 80 and 160 mA, ideal runtimes are 7.75, 3.88 and 1.94 hours. These show sensitivity to load. No runtime claim follows from them.

On USB, allow longer visible idle periods. On battery dim early, blank the panel when quiet and retain a connected standby mode using [Wi-Fi modem sleep and automatic light sleep](https://docs.espressif.com/projects/esp-idf/en/v5.5.5/esp32s3/api-reference/system/sleep_modes.html). Test whether the board's surrounding components actually sleep. Deep sleep loses live alerts. Reserve it for an explicit away mode or low battery and show that consequence. Reconnect and resync on wake.

| Trial | Evidence and proposed pass condition |
| --- | --- |
| Frame pacing under contention | Log monotonic render, enqueue, DMA completion and TE times during 10 minutes of animation with Wi-Fi, mic, touch and periodic reconnects. Report median, p95, p99 and missed frames by state. Film the glass for tearing. Aim for p95 displayed intervals under 20 ms in small-motion scenes or 36 ms in the 30 FPS fallback. |
| Press and speech | Film the button and first visible change at 240 FPS against a GPIO trace. Try at least 50 presses including wake. Target p95 under 50 ms awake and level response under 80 ms. Record a known spoken onset with both mics and verify no lost initial consonants or DMA overruns. Measure wake separately. |
| End of speech | Replay the same 30 short coding prompts with filenames, negation and background typing. Measure endpoint, transcription, dispatch and native acknowledgment separately. Target p95 under 1.5 s for a warm five-second clip on the reference Mac. Report cold start, misrecognized identifiers, retries and false submissions on silence. |
| Power | Measure at the battery path with the charger out of the measurement. Log off, connected dark, idle, alert, recording, radio retries and wake spikes at fixed brightness and signal strength. Weight measured currents by time, then run three actual discharge cycles with the same schedule. Report spread, usable capacity, temperature, brownouts and missed alerts. |
| Readability | Show shuffled, unlabeled 44.45 mm faces at normal desk distance. Record which of the nine expressions people confuse, especially working versus thinking and waiting versus offline. Repeat while held with either hand. Reduce movement or enlarge the cue before adding text. |

## What to borrow

[Codex Micro](https://learn.chatgpt.com/docs/features/codex-micro) demonstrates how valuable direct access to a specific chat and physical talk controls can be. [Agent Buddy](https://github.com/DanWahlin/agent-buddy) already supports the Waveshare family and hook-driven presence. Borrow its habit of testing art away from the board. [Claudeq](https://github.com/Positronico/claudeq) explores local transcription and review on a larger screen. [Claude Desktop Buddy](https://github.com/anthropics/claude-desktop-buddy) shows the appeal of a tiny permission device. Prompty's best reason to exist is a dependable reply to a precise live conversation, even when two agents share a project. That argues for spending pixels on identity and feedback, and leaving complex decisions at the desk.

## Milestones and release gates

| Order | Deliverable | How to decide it works |
| --- | --- | --- |
| 1 | **Plain Codex CLI and animated Pip in the browser.** Build the minimal host using the verified path. Use typed input as a temporary stand-in for speech. | Start two terminal sessions in one folder with identical titles. Select one. Observe its real status, submit exactly once and see it in the right terminal with the same history and cwd. Exercise changed turn, simultaneous start, embedded mode, owner exit and daemon restart. No wrong-thread writes. |
| 2 | **One device on the desk.** Pin ESP-IDF, BSP and component locks. Bring up display, button, touch, microphone and power telemetry separately, then pair over USB and mirror live events over Wi-Fi. | Show a real blocked turn, its resolution in the terminal, an error and a successful completion. Verify frame pacing, power, wake, press latency and reconnect under contention. Reject unknown clients, invalid frames and revoked devices. |
| 3 | **Walk-away voice loop.** Add local speech recognition and the captured-turn guard. Alert on approvals and support only verified text questions. | Repeat the first demo with spoken input. Try silence, cancellation, a turn changing during transcription, a permission becoming pending, local resolution, locked computer and a lost receipt. Check host logs and disk for raw audio. No late send, duplicate or permission grant. |
| 4 | **Optional queue and Claude Code.** Prove native queue listing and cancellation independently. Add Claude discovery and opt-in channels only where supported. | Distinguish pending from applied and handle losing a cancel race. Test blocked plugin, no ID, stopped job and multiple events while busy. Unavailable writes stay visibly disabled. |
| 5 | **Desktop checks, then public builder preview.** Probe Codex desktop first and Claude desktop second. Publish a capability table with actual versions. | A clean machine can reproduce a build, pair, run a sample session, revoke and uninstall. Verify each supported desktop path with a disposable conversation. Document negative results and keep unproven controls off. |

For the public build, provide a checksummed host binary and firmware per supported board, pinned source build commands, a local model download with size and checksum, and a USB recovery path. Keep optional hooks opt-in, show the exact edits and remove only entries Prompty owns. Test macOS first, Linux next, Windows once the local transport is proven. Include license and redistribution checks for art, fonts, models and firmware components. A builder should be able to try the offline face before buying hardware.

### Verification record

The workspace began with the brief alone. It has no project build, test, typecheck or lint commands. I ran `codex --version`, `codex app-server daemon version`, `codex app-server generate-json-schema --out <temp>` with and without `--experimental`, `codex queue --help`, `claude --version`, `claude agents --help` and `claude agents --json`. The protocol tests above used temporary local clients and a scripted loopback provider. The private daemon and test processes were stopped.

Chromium checks used the existing Playwright installation against the local HTML file. They covered both companions, nine expressions, twelve screen studies, circular canvas dimensions, switching by touch-style gestures, voice hold and release, stale input, saved Steer and Queue preferences, simulated queue cancellation, permission lockout, read-only Claude, mic refusal, synthetic mic input and reflow at six widths between 320 and 1440 px. No physical mic, real transcription, desktop application control, live model result or board was tested. The design prototype has no network connection to an agent.

All 18 paused poses stayed still in Chromium. Switching between Pip and Tuck preserved the session and state on all twelve screens. A browser clock test checked that Pip's eyes led his visor and that each character showed the listening meter before the next animation frame. A separate visual review with the captions and punctuation hidden found that a raised hand could also mean hello. Keep the question mark until we test at desk distance.
