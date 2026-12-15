# CodexZero for Windows

This fork of [Retro2512/CodexZero](https://github.com/Retro2512/CodexZero) keeps the standard Codex desktop layout and adds optional usage indicators, project notes and local backups. Its patched core can shorten repetitive terminal output. In our [offline comparison](#tests), 250 repeated warnings and an error marker took 403 bytes instead of 4,122. Short and unique output stayed the same size.

## Download for Windows x64

[Download CodexZero for Windows x64 (ZIP)](https://github.com/misutesu-desu/CodexZero/releases/download/v0.12.0-win.1/CodexZero-Windows-x64-v0.12.0-win.1.zip) · [Release notes and SHA-256 checksum](https://github.com/misutesu-desu/CodexZero/releases/tag/v0.12.0-win.1)

1. Quit any running CodexZero instance from the system tray.
2. Extract the entire ZIP into a new folder.
3. Open the extracted `CodexZero` folder and run `CodexZero.exe`. Keep the other files alongside it.

Press **Ctrl+Alt+Shift+Z** to open CodexZero settings. The portable build includes its own runtime.

## Build from source on Windows x64

Use an x64 Developer PowerShell with Visual Studio 2022 Desktop development with C++, the Windows SDK, Git, Node.js 24 and rustup. Choose an output directory that does not exist yet.

```powershell
git clone https://github.com/misutesu-desu/CodexZero.git
cd CodexZero
rustup toolchain install 1.99.1 --profile minimal
.\scripts\build-windows.ps1 -OutputDirectory "$PWD\work\CodexZero-Plus"
.\work\CodexZero-Plus\CodexZero.exe
```

The script verifies the pinned source, applies the patch, tests the codec and builds a development binary. It downloads the desktop package and runtime companions during assembly. Keep the output folder together. To check the source and patch without compiling, run `.\scripts\build-windows.ps1 -CheckOnly`.

## Use the desktop app

Quit any previous CodexZero instance from the system tray before launching the new build. CodexZero shares your Codex account and chat history through `CODEX_HOME` and keeps a separate desktop index and web profile.

Open **Settings > CodexZero** or press **Ctrl+Alt+Shift+Z**. The usage panel starts hidden.

- **Usage** shows context use, cache hits, estimated cost and recent tool activity. Turn totals already include tool context.
- **Smart AutoCompact** adds a checklist to local summaries. Server-managed summaries may ignore it.
- **Smart Cache** limits background refresh for chats where you enabled it. Keeping a chat warm can consume tokens.
- **Project notes** can be included in standard chats for the selected folder. **Backups** save tracked Git working files before supported turns. Export a checkpoint to a new directory and copy back the files you choose. Untracked files are excluded.

Use `Custom models.cmd` to configure another provider. Start a new chat when switching providers. Previous messages stay in the original chat.

Update checks run daily. Install updates manually. See the [desktop guide](docs/desktop-profile.md) for delta reads and cache settings, and [compatibility notes](docs/compatibility.md) for version details.

## Tests

Windows x64 results from December 15, 2026. The runtime run repeats selected tests with the packaged core available.

| Check | Result |
| --- | --- |
| Node.js suite | 490 passed, 24 skipped, 0 failed |
| Packaged runtime and desktop migration | 13 passed, including provider routing, tool calls, SQLite lock handling and rollback |
| Rust codec | 12 passed |
| Terminal output comparison | Reconstructed text matched in all four cases |

The full Rust core library test build ran out of memory on the test machine. The codec results cover only the codec.

### Terminal output sizes

A scripted local provider ran the same commands through the bundled core (0.178.0-alpha.5) and the patched core (0.177.4). The table measures bytes in each tool response. Timing metadata can vary between runs.

| Command output | Bundled bytes | Patched bytes | Reduction |
| --- | ---: | ---: | ---: |
| Short response | 113 | 113 | 0% |
| 250 repeated warnings and an error marker | 4,122 | 403 | 90.2% |
| 120 unique lines | 1,676 | 1,676 | 0% |
| 150 warnings, Unicode text and exit code 2 | 2,527 | 437 | 82.7% |

These cases check text reconstruction. They do not measure answer quality, account limits, total tokens or billing.

### Reproduce the checks

From the repository root after building, run the following in PowerShell. The comparison uses a local provider and needs no model account.

```powershell
npm test
npm run quality -- work/CodexZero-Plus
node scripts/verify-complete-desktop.mjs work/CodexZero-Plus

$root = "$PWD\work\CodexZero-Plus"
$m = Get-Content "$root\local-build.json" -Raw | ConvertFrom-Json
$env:CODEX_ZERO_TEST_CORE = Join-Path $root $m.core
$env:CODEXZERO_TEST_CORE = $env:CODEX_ZERO_TEST_CORE
$env:CODEX_ZERO_TEST_LAUNCHER = Join-Path $root $m.launcher
& "$root\runtime\node.exe" --test test/provider-runtime.test.mjs test/desktop-state-migration.test.mjs
```

To rerun the codec tests, open the patched source directory printed by the build, enter `codex-rs` and run `cargo +1.99.1 test --locked -p codex-zero-codec`.

## License

[MIT](LICENSE). See the [upstream README](https://github.com/Retro2512/CodexZero/blob/main/README.md) for the original project's releases and benchmarks.
