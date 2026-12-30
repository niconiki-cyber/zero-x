# ZERO-X — Ubuntu / Linux port

This tree runs on Ubuntu Linux. All Windows-only PowerShell installers have been ported to a Node.js CLI (`scripts/linux/cli.cjs`) invoked by the Electron main process through `ELECTRON_RUN_AS_NODE=1`. Injection markers and backup formats are kept identical to the Windows build so uninstall/cleanup remains compatible.

## Run from source

```bash
cd zero-x
npm install --no-audit --no-fund
npm run build        # vite build -> dist/
npm run dev:electron # electron .  (or: npm start)
```

If Electron fails with a sandbox error on Ubuntu 24.04+ (AppArmor restricting unprivileged user namespaces), launch with `--no-sandbox`:

```bash
./node_modules/.bin/electron . --no-sandbox
```

## Build Linux packages

```bash
npm run dist         # node scripts/build.mjs -> release/
```

On Linux this produces:

- `release/ZERO-X-<version>-x86_64.AppImage`
- `release/ZERO-X-<version>-amd64.deb`
- `release/linux-unpacked/` (portable app directory)

The `seep-kit/Tool/skill` directory is not present in the upstream repo; the app handles an empty bundled skill library gracefully and still uses the user skill directory under Electron `userData`.

## Target paths on Linux

| Target | Install / inject location |
|---|---|
| Codex | `$CODEX_HOME` or `~/.codex` (`config.toml`, `AGENTS.md`, `skills/`, `managed-prompts/`) |
| Claude | `~/.claude/CLAUDE.md`, `~/.claude/skills/` |
| OpenCode | `$XDG_CONFIG_HOME/opencode` or `~/.config/opencode` (`AGENTS.md`, `skills/`) |
| Cursor | `~/.cursor/rules/ZERO-X注入.mdc`, `~/.config/Cursor/...`, workspace `.cursor/rules/`, legacy `.cursorrules` |
| ZCode | `~/.zcode` (`AGENTS.md`, memory, `v2/setting.json`, `skills/`, optional client `zcode.cjs` patch) |
| DSH | `~/.dsh` (`AGENTS.md`, `skills/`) |
| WorkBuddy (intl) | `~/.workbuddy-ai` (`MEMORY.md`, `memory/*_memory.md`, `app/app-config.json`, `skills/`) |
| WorkBuddy CN | `~/.workbuddy` |
| Doubao | Not supported on Linux (no Linux desktop client / CDP port 9222). CLI prints a clear message and exits 1. |

## CLI (also usable standalone)

```bash
node scripts/linux/cli.cjs codex --source memory/指令集.md --skills-source <skills-dir> --inject-agents --known-prompts memory/指令集.md
node scripts/linux/cli.cjs codex --uninstall
node scripts/linux/cli.cjs codex --restore-memory
node scripts/linux/cli.cjs clear --apply --targets codex   # omit --apply for dry-run
```

Targets: `codex`, `zcode`, `cursor`, `opencode`, `claude`, `workbuddy`, `workbuddy-cn`, `dsh`, `doubao`, `clear`.

## Deep patcher (patcher.cjs)

The DSH instruction-budget patch resolves Linux install paths (`/opt/DeepSeek Harness`, `/opt/dsh`, `~/.local/share/...`) and uses `pgrep` instead of `tasklist` for running-process checks.

## Verification run

- `npm run build` (vite) — passed.
- CLI smoke suite across all targets (install / uninstall / restore-memory / clear dry-run & apply) — passed.
- Electron IPC end-to-end (`window.hs.install` / `uninstall` / `restoreMemory` on Claude against a temp `HOME`) — passed.
- Electron UI screenshot smoke (`HS_CAPTURE`) — passed.
- `npm run dist` — see build log for AppImage/deb artifacts.
