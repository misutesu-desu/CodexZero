# Desktop profile

CodexZero Desktop reuses the existing `CODEX_HOME`, or `~/.codex` when no override is set. Installation does not copy, replace, or delete this data.

The Windows launcher uses the optimized core when it is bundled. The optimized desktop and CLI keep their own SQLite directories. Builds without the optimized core use the compatible desktop runtime.

## Windows build

The Windows package is pinned to `26.1212.2500.0`. The optimized Windows build adds controls in Settings > CodexZero (Ctrl+Alt+Shift+Z) through the copied app's preload and main process. It updates the copy's archive integrity record and leaves webview.asar and the installed app intact. The usage indicator is hidden by default. Select it under the composer for chat totals, rolling charts and optional per-chat cache refresh. Refresh requests use tokens and cannot guarantee cache retention. Run `Show indicators.cmd` for a separate view. Changing providers requires choosing New Chat explicitly. The previous conversation is not forwarded.

AutoCompact preserves the core defaults until a percentage is selected. New or resumed threads use that percentage of the effective context window for post-turn summarization when supported. Existing model limits still apply. Focused mode adds scoped tools for ordinary threads. Custom providers retain their own tool settings. Output savings measure reductions in tool payloads. Historical records without thread IDs contribute only to overall totals.

Run `scripts/build-windows.ps1 -CheckOnly` to verify the pinned source and apply the Rust patch in a fresh directory. To compile and package the optimized CLI and desktop, run `scripts/build-windows.ps1` from an x64 Visual Studio developer shell. The build requires Git, Node.js, the Windows SDK and the Rust toolchain pinned by the upstream source.

Open `CodexZero.exe` for the desktop or use `codex-zero.cmd run` from a terminal in your project. Use `codex-zero.cmd stock` for the official runtime. The portable CLI stores its mode separately from the installed CLI. `codex-zero.cmd savings` reports measured tool output savings. Automatic cache refresh starts disabled. Use `codex-zero.cmd cache on 15` to allow refresh requests for 15 minutes after activity and `codex-zero.cmd cache off` to disable them. Refresh requests consume tokens.

Use `npm run check:upstream` on Windows to compare the installed app and latest stable CLI against the pins. The check previews additional desktop patches in memory, reports incompatible targets and exits with a nonzero status on drift. The experimental `-EnhancedInterface` build stops when its patches do not match. The weekly workflow checks the Rust patch only. It never installs or publishes an update.

## Shared state

The following paths and behavior were verified in the Windows desktop build `26.1103.4239.0`. The macOS app uses the matching build `26.1103.32239`.

* The core receives the existing home, retaining its account configuration, task rollouts and index, skills, and plugin configuration.
* Desktop stores its global settings in `CODEX_HOME/.codex-global-state.json`, including persisted UI settings, rather than in Chromium's profile.
* Desktop stores its application database at `CODEX_HOME/sqlite/codex.db`.
* Provider routing passes account operations and otherwise unhandled requests through to the embedded core. Thread listing includes all model providers when the caller has not specified a filter.

Chromium uses a separate `LocalAppData/CodexZero/Browser` directory. CodexZero does not copy live cookies, browser extensions, caches, or LevelDB databases. Reusing the core account does not prove that every browser session or remote connection can be restored without authentication. Those flows require integration testing with their respective services.

## Compatibility and concurrency

The source application is unchanged. Both applications can address the same home, so simultaneous desktop processes may write the same global settings and application database. The launcher does not stop the original application or introduce a new concurrency restriction. Releasing an older core against state migrated by a newer original desktop also requires compatibility verification.

`test/desktop-profile.test.mjs` checks home inheritance, preservation of explicit overrides, removal of only the optimized CLI SQLite override, and the Windows launcher environment contract. It does not authenticate external accounts or modify real user profiles.

## Windows Plus

Open Settings > CodexZero or press Ctrl+Alt+Shift+Z. New optimization switches are off initially. Start a fresh chat in the selected folder after changing model-related options.

- Smart Cache defers environment context where supported. For chats with refresh already enabled, it requires a previous cache hit and limits refresh to once per user activity. It never activates refresh on its own.
- Lazy MCP uses the core's existing deferred startup for cached stdio servers and deferred tool state. Both are already enabled by default on the pinned core.
- Smart AutoCompact adds a summary checklist for local compaction. Server-managed summaries may ignore it. Performance mode skips unchanged cache snapshot writes. The usage panel shows up to eight recent usage and tool records. Turn totals include tool context and must not be added to the individual tool figures.
- Choose a folder to keep notes locally. Enable note inclusion to send them as part of the next standard chat input for that exact folder. Notes stay out of custom model requests. Delta Reading suggests the portable command in standard chats. Use `codex-zero.cmd delta file.txt` from the selected folder for UTF-8 files up to 2 MB. The initial read returns the full file. Later reads return a replacement range or full text. Use `--full` to reset the baseline. Ordinary shell reads remain unchanged.
- Before each supported desktop turn in a folder with backups enabled, tracked Git working files are saved under the local project store. Untracked files are excluded. If backup fails the turn stops. Choose the folder again to refresh the checkpoint list. Export to a new directory and copy back the files you choose manually. Copies persist until manually removed.
- Daily checks query the latest stable core release and inspect the locally installed Windows app for supported interface markers. Installation is manual. Run `npm run check:upstream -- --core-only` for patch compatibility and `npm run quality -- work/CodexZero-Plus` for the four offline Windows output comparisons.

The local comparison uses a scripted provider, the official bundled 0.178.0-alpha.5 core and the optimized 0.177.4 core. Tool response sizes in bytes were 113/113 for a short response, 4122/403 for repeated warnings, 1676/1676 for unique lines and 2527/437 for mixed output with a nonzero exit. Reconstructed text matched in all four cases. This does not establish answer quality, total token savings or billing differences.
