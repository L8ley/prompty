# Local agent connections

Run the host with one or more `--root` directories. Prompty resolves symbolic links before checking project scope. Permission prompts and structured questions stay on the computer. Nothing here installs hooks or changes CLI settings.

## Codex

Start Codex normally. Prompty asks `codex app-server daemon version` for the private local socket and lists loaded conversations. Unreachable or embedded sessions may be absent. Writes require a matching daemon handshake on version 0.178.0 or 0.179.0.

Dictation stays with the selected conversation across turn changes. Prompty cancels if it sees the session close or finds a different project directory before sending. After checking that the same local session still accepts direct input, Prompty sends one text message with `turn/start`. Codex steers an active turn or starts a new one. A pending permission request stays open. Typed drafts in the browser retain their turn checks. Queue is unavailable. Check the terminal before retrying a missing receipt.

## Claude Code

Ordinary sessions are read-only. Prompty polls [agent view JSON](https://code.claude.com/docs/en/agent-view#list-sessions-as-json). Keep using that path unless you are developing the channel locally.

### Optional local channel test

[Custom channels](https://code.claude.com/docs/en/channels-reference#test-during-the-research-preview) require an interactive development flag that bypasses the channel allowlist for the named server. Organization policy still applies. Review the code first. Use only on a trusted machine, under your own account. Other processes running as your user can access your private Unix sockets. Pairing and follow-ups use Claude turns and may incur model charges.

1. Run `node host/agents/channel.mjs` from this repository. It prints a one-session launch command. It does not run Claude or edit your configuration.
2. Run that command once in an allowed project directory. Review Claude's prompts and check that the Prompty channel is enabled. If it is blocked, stop here.
3. Ask Claude to call the Prompty `pair` tool without arguments, then call it again with the code in the Prompty channel event. Review any tool request in your terminal. The server opens its private socket only when the code returns through that MCP connection.
4. Select the session in Prompty. Once idle, send a short test message. Verify the channel event in that same terminal. Exit the Claude session to disconnect. Generate a fresh command for another session.

Only an unambiguous interactive session with a matching process, session UUID and project directory can receive text. A missing ID, a different parent process, a failed pairing exchange or a permission prompt disables input. There is no permission relay. The host checks agent view again before forwarding. Claude can become busy after that check and batch messages. [Claude does not acknowledge notifications](https://code.claude.com/docs/en/channels-reference#notification-format). Forwarded means the channel wrote the notification to its local transport. Check the terminal for actual delivery.

## Verification

Run `node --test host/agents/*.test.mjs` for simulated CLI listings and the real local channel process with a scripted MCP client. The fixture checks the pairing exchange, session isolation, blocked states and one-use forwarding. It does not verify registration with a signed-in Claude account. Claude Code 2.1.290 was available for CLI inspection.

Run `npm run test:codex` after `npm run speech` with a supported Codex binary on PATH. The test uses a disposable home, a real app server and a scripted local model provider. It checks voice delivery over the authenticated local bridge, same-thread follow-ups, guarded steering and a real permission request without accessing personal conversations.
