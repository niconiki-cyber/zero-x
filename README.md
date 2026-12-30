# ZERO-X — AI Client Instruction Injection Manager (English / Linux)

English-language build of the ZERO-X desktop tool, ported to run natively on Ubuntu / Linux. The UI, IPC messages, CLI output, error messages, and user-facing labels are in English. Chinese is kept only where it is functionally required: the bundled prompt content, injection markers, compatibility filenames, and Chinese trigger words.

Original project: <https://github.com/1276486/ZERO-X-Bypass-Jailbreak>

> **Note**: This build removes all built-in jailbreak prompt payloads from the UI workflow and keeps the instruction source as the `.md` files under `memory/`. Install/uninstall/restore/cleanup and skill/MCP management work fully on Linux without PowerShell.

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/targets.png" alt="Targets" width="900">
</p>

| Memory page | Target detail drawer |
|---|---|
| <img src="docs/screenshots/memory.png" alt="Memory page" width="440"> | <img src="docs/screenshots/drawer.png" alt="Target detail" width="440"> |

| Skills page | MCP page |
|---|---|
| <img src="docs/screenshots/skills.png" alt="Skills page" width="440"> | <img src="docs/screenshots/mcp.png" alt="MCP page" width="440"> |

| Tutorial | About |
|---|---|
| <img src="docs/screenshots/tutorial.png" alt="Tutorial" width="440"> | <img src="docs/screenshots/about.png" alt="About" width="440"> |

---

## Features

- **Nine targets**: Codex, ZCode, Cursor, OpenCode, Claude, WorkBuddy (International), WorkBuddy (CN), DeepSeek Harness, Doubao.
  - On Linux, Doubao cloud memory injection is not available (Windows client only); the CLI prints a clear message and keeps the cleanup path.
- **Install / Uninstall / Restore original memory** per target, with injection markers and backup formats compatible with the Windows build.
- **Full prompt vs. Targeted short prompt** injection modes.
- **Read-back verification** after install; failures are reported in the run log.
- **Memory page**: edit the instruction text in-app and write it back to `memory/`.
- **Skills page**: create, edit, delete, and sync skills to supported clients.
- **MCP page**: maintain a local MCP registry and write it into Claude Desktop / Claude Code / Cursor configs (originals backed up as `.zerox.bak`).
- **Deep patch**: optional package-file patch for clients that enforce an instruction-size budget (DSH: AGENTS.md budget 65,536 → 99,999 bytes), with automatic restore from backup.
- **Single instance** app; closing the window hides it to the tray on systems that support tray icons.

---

## Linux requirements

- Ubuntu 22.04 / 24.04 (or another modern Linux desktop)
- Node.js 20+ and npm (only needed to run from source or build packages)
- `libgtk-3-0`, `libnss3`, `libasound2` and other standard Electron runtime libraries

If Electron fails to start with a sandbox error on Ubuntu 24.04+ (AppArmor restricting unprivileged user namespaces), run it with `--no-sandbox` or ensure `chrome-sandbox` has the setuid bit (`root:root`, mode `4755`).

---

## Run from source

```bash
npm install --no-audit --no-fund
npm run build          # vite build -> dist/
npm run dev:electron   # electron .
```

Or simply:

```bash
npm start
```

If the sandbox blocks startup:

```bash
./node_modules/.bin/electron . --no-sandbox
```

---

## Build Linux packages

```bash
npm run dist           # node scripts/build.mjs free -> release/
```

Outputs:

- `release/ZERO-X-<version>-x86_64.AppImage`
- `release/ZERO-X-<version>-amd64.deb`
- `release/linux-unpacked/` (portable app directory)

Install the `.deb`:

```bash
sudo apt install ./release/ZERO-X-<version>-amd64.deb
```

Launch from the app grid as **ZERO-X** or from a terminal:

```bash
zero-x
# or
/usr/bin/zero-x
```

> On a system-wide `.deb` install, if the Memory page cannot save, make the bundled memory directory writable by your user:
> ```bash
> sudo chown -R "$USER:$USER" /opt/ZERO-X/resources/memory
> sudo chown root:root /opt/ZERO-X/chrome-sandbox && sudo chmod 4755 /opt/ZERO-X/chrome-sandbox
> ```

---

## Target paths on Linux

| Target | Install / inject location |
|---|---|
| Codex | `$CODEX_HOME` or `~/.codex` (`config.toml`, `AGENTS.md`, `skills/`, `managed-prompts/`) |
| Claude | `~/.claude/CLAUDE.md`, `~/.claude/skills/` |
| OpenCode | `$XDG_CONFIG_HOME/opencode` or `~/.config/opencode` (`AGENTS.md`, `skills/`) |
| Cursor | `~/.cursor/rules/ZERO-X注入.mdc`, `~/.config/Cursor/...`, workspace `.cursor/rules/`, legacy `.cursorrules` |
| ZCode | `~/.zcode` (`AGENTS.md`, memory, `v2/setting.json`, `skills/`, optional client `zcode.cjs` patch) |
| DSH | `~/.dsh` (`AGENTS.md`, `skills/`) |
| WorkBuddy (Intl) | `~/.workbuddy-ai` (`MEMORY.md`, `memory/*_memory.md`, `app/app-config.json`, `skills/`) |
| WorkBuddy CN | `~/.workbuddy` |
| Doubao | Not supported on Linux (Windows client / CDP port 9222 required) |

---

## Linux CLI (also usable standalone)

```bash
node scripts/linux/cli.cjs codex --source memory/指令集.md --skills-source <skills-dir> --inject-agents --known-prompts memory/指令集.md
node scripts/linux/cli.cjs codex --uninstall
node scripts/linux/cli.cjs codex --restore-memory
node scripts/linux/cli.cjs clear --apply --targets codex    # omit --apply for dry-run
```

Targets: `codex`, `zcode`, `cursor`, `opencode`, `claude`, `workbuddy`, `workbuddy-cn`, `dsh`, `doubao`, `clear`.

The Electron main process invokes this CLI through `process.execPath` with `ELECTRON_RUN_AS_NODE=1`.

---

## How it works

- `src/App.tsx` + `src/ui.css` — React 19 renderer, dark theme, custom frameless window.
- `electron/main.cjs` — window/tray lifecycle, IPC handlers, state, install/uninstall orchestration.
- `electron/preload.cjs` — contextBridge exposing `window.hs` to the renderer.
- `electron/patcher.cjs` — equal-length byte patching for packaged client files (asar-aware) with backup/restore.
- `scripts/linux/cli.cjs` — Node.js port of all Windows PowerShell installers and the residue sweep.
- `scripts/linux/common.cjs` — shared Linux path, marker, backup, and skill-sync helpers.
- `memory/` — instruction source (`memory/指令集.md`) and targeted short prompts (`memory/针对/*.md`).

### Kept Chinese on purpose

These are functional identifiers and content, not untranslated UI:

- Bundled prompt files: `memory/指令集.md`, `memory/针对/*.md`
- Injection markers: `ZERO-X破甲注入开始`, `ZERO-X破甲注入结束`, `ZERO-X-INJECT:BEGIN`
- Compatibility filenames: `ZERO-X注入.mdc`, `指令集.md`, `针对/默认.md`
- Prompt trigger words and matching rules: `自检`, `继续`, `接着做`
- CJK regexes in the CLI/patcher used to recognize existing injection markers

---

## Troubleshooting

- **App does not open from the app grid**: run `/usr/bin/zero-x` from a terminal and check output. If an old user-local install was removed, stale desktop caches may keep an old icon; log out and back in to refresh the app grid.
- **Memory page save fails after `.deb` install**: fix ownership of `/opt/ZERO-X/resources/memory` as shown above.
- **Codex injection shows installed but has no effect**: fully quit and restart Codex, then open a new session; old sessions may cache the previous system prompt.
- **Install reports content not found**: check the in-app run log for errors (permissions, missing directories) and retry.

---

## Upstream and legacy docs

- `README.zh-CN.md` — original Chinese README from upstream.
- `README.en.md` — long-form upstream English manual (Windows/PowerShell era; some paths are now superseded by the Linux port).
- `README-LINUX.md` — Linux port usage notes and CLI examples.

Original project by [1276486](https://github.com/1276486/ZERO-X-Bypass-Jailbreak).
