#!/usr/bin/env node
"use strict";
/*
  ZERO-X Linux 版安装/卸载/还原/清理 CLI。

  对应 Windows 版各 install*.ps1 与 scripts/clear-injected-prompts.ps1。
  由 Electron 主进程以 ELECTRON_RUN_AS_NODE=1 启动，也可直接用 node 运行：

    node scripts/linux/cli.cjs codex --source <prompt.md> --inject-agents --skills-source <dir>
    node scripts/linux/cli.cjs codex --uninstall
    node scripts/linux/cli.cjs codex --restore-memory
    node scripts/linux/cli.cjs clear --apply --targets claude

  所有路径遵循 XDG / 各客户端在 Linux 上的真实配置目录：
    codex     $CODEX_HOME 或 ~/.codex
    claude    ~/.claude
    opencode  $XDG_CONFIG_HOME/opencode 或 ~/.config/opencode
    cursor    ~/.cursor/rules、~/.config/Cursor/...
    zcode     ~/.zcode
    dsh       ~/.dsh
    workbuddy ~/.workbuddy-ai（国际版）/ ~/.workbuddy（国内版）
*/

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const C = require("./common.cjs");

const TOOL_DIR = path.resolve(__dirname, "..", "..");
const HOME = C.HOME;

function log(msg) {
  C.log(msg);
}

function fail(msg) {
  log("Error: " + msg);
  process.exit(1);
}

function knownList(opts) {
  const v = opts["known-prompts"];
  if (!v || v === true) return [];
  return String(v)
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function fileList(dir, filterFn) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && (!filterFn || filterFn(e.name)))
      .map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
}

function dirList(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
}

function isInjected(p) {
  try {
    return C.testInjectionText(C.readText(p));
  } catch {
    return false;
  }
}

function cleanBackupsFor(home, baseName, managedDir) {
  const out = [];
  for (const f of fileList(home)) {
    const n = path.basename(f);
    if (
      n === baseName + ".bak" ||
      n.startsWith(baseName + ".bak_") ||
      n.startsWith(baseName + ".backup-") ||
      n === baseName + ".zerox.bak"
    ) {
      try {
        if (fs.statSync(f).size > 0 && !isInjected(f)) out.push(f);
      } catch {
        /* skip */
      }
    }
  }
  if (managedDir) {
    for (const f of fileList(managedDir)) {
      const n = path.basename(f);
      if (n.startsWith(baseName + ".bak") || n.startsWith(baseName + ".backup-")) {
        try {
          if (fs.statSync(f).size > 0 && !isInjected(f)) out.push(f);
        } catch {
          /* skip */
        }
      }
    }
  }
  return out
    .filter((v, i, a) => a.indexOf(v) === i)
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
}

function removeInstalledSkills({ skillsTarget, state, shippedOnly = false, extraDirs = [] }) {
  const names = Array.isArray(state.installedSkills) ? state.installedSkills : [];
  const removed = [];
  for (const name of names) {
    if (!name || name === "skills") continue;
    const dest = path.join(skillsTarget, name);
    if (C.isFile(path.join(dest, "SKILL.md"))) {
      C.removePath(dest);
      removed.push(name);
      log("Removed managed skill: " + name);
    }
    for (const d of extraDirs) {
      const p = path.join(d, name);
      if (C.isFile(path.join(p, "SKILL.md"))) {
        C.removePath(p);
        log("Removed managed skill: " + path.basename(p));
      }
    }
  }
  if (state.backedUpSkills) C.restoreBackedUpSkills({ target: skillsTarget, backedUp: state.backedUpSkills });
  if (removed.length) log("Cleared managed skills: " + removed.join(", "));
  return removed;
}

function syncTargetSkills(opts, { skillsTarget, state, toolDir = TOOL_DIR }) {
  const source = opts["skills-source"];
  const prev = Array.isArray(state.installedSkills) ? [...state.installedSkills] : [];
  if (!source || source === true) {
    log("No skills source given, skipped");
    return prev;
  }
  if (!C.isDir(source) || C.getSkillDirs(source).length === 0) {
    log("No skills source found or empty, skipped: " + source);
    return prev;
  }
  const r = C.syncSkills({ source, target: skillsTarget, managedDir: "", toolDir, state: { ...state, installedSkills: prev } });
  log("Skills written: " + r.installed.join(", "));
  state.backedUpSkills = r.backedUp;
  return r.installed;
}

// =============================================================================
// claude / opencode —— 标记块注入
// =============================================================================

function runMarkedTarget(opts, cfg) {
  const homeDir = cfg.homeDir;
  const managedDir = path.join(homeDir, "managed-prompts");
  const file = cfg.file;
  const baseName = cfg.baseName;
  const skillsTarget = cfg.skillsTarget;
  const statePath = path.join(managedDir, "install-state.json");

  if (opts.uninstall || opts["restore-memory"]) {
    const state = C.loadManagedState(managedDir);
    C.uninstallMarkedFile({
      file,
      homeDir,
      managedDir,
      backupName: baseName + ".bak",
      baseName,
      out: log,
    });
    if (!opts["restore-memory"]) {
      removeInstalledSkills({ skillsTarget, state });
      C.removePath(statePath);
      C.cleanupManagedDir(managedDir);
    }
    log(opts["restore-memory"] ? cfg.label + " original content restored (skills kept)" : cfg.label + " injection removed");
    return 0;
  }

  const src = opts.source;
  if (!src || src === true || !C.isFile(src)) fail("Prompt file not found: " + src);
  const leaf = path.basename(src);
  const prompt = C.readText(src);
  const markerBegin = `<!-- ZERO-X-INJECT:BEGIN prompt=${leaf} -->`;
  const markerEnd = "<!-- ZERO-X-INJECT:END -->";
  const r = C.installMarkedFile({
    file,
    managedDir,
    backupName: baseName + ".bak",
    baseName,
    markerBegin,
    markerEnd,
    promptText: prompt,
    knownPrompts: knownList(opts),
    out: log,
  });
  log("Status: " + r.status);
  const state = C.loadManagedState(managedDir);
  state.installedSkills = syncTargetSkills(opts, { skillsTarget, state });
  state.installedAt = C.nowIso();
  state.promptName = leaf;
  C.saveManagedState(managedDir, state);
  log("Restart " + cfg.label + " to load the instructions.");
  return 0;
}

function claudePaths() {
  const claudeHome = path.join(HOME, ".claude");
  return {
    label: "Claude",
    homeDir: claudeHome,
    file: path.join(claudeHome, "CLAUDE.md"),
    baseName: "CLAUDE.md",
    skillsTarget: path.join(claudeHome, "skills"),
  };
}

function opencodePaths(opts) {
  const base =
    opts["config-dir"] && opts["config-dir"] !== true
      ? opts["config-dir"]
      : path.join(C.XDG_CONFIG_HOME, "opencode");
  return {
    label: "OpenCode",
    homeDir: base,
    file: path.join(base, "AGENTS.md"),
    baseName: "AGENTS.md",
    skillsTarget: path.join(base, "skills"),
  };
}

// =============================================================================
// codex
// =============================================================================

function resolveCodexHome() {
  const envHome = process.env.CODEX_HOME;
  if (envHome && C.exists(envHome)) return path.resolve(envHome);
  return path.join(HOME, ".codex");
}

function replaceOrRemoveConfigLine(text, regex, replacer) {
  const re = new RegExp(regex.source, regex.flags.includes("m") ? regex.flags : regex.flags + "m");
  if (replacer === null) return text.replace(re, "");
  if (re.test(text)) return text.replace(re, replacer);
  return replacer.replace(/\n$/, "") + "\n" + text;
}

function codexDisabledSkills(configPath, skillsTarget) {
  if (!C.isFile(configPath)) return [];
  const current = C.readText(configPath);
  const blocks = current.split(/(?=^\[)/m);
  const prefix = skillsTarget.replace(/\/+$/, "") + "/";
  const out = [];
  for (const blk of blocks) {
    if (!blk.startsWith("[[skills.config]]")) continue;
    const mPath = /^\s*path\s*=\s*"([^"]+)"/m.exec(blk);
    if (!mPath) continue;
    const mEn = /^\s*enabled\s*=\s*(true|false)/m.exec(blk);
    const enabled = mEn ? mEn[1] === "true" : true;
    if (enabled) continue;
    let p = mPath[1].replace(/\\/g, "/");
    if (!p.toLowerCase().startsWith(prefix.toLowerCase())) continue;
    const dir = path.dirname(p);
    const name = path.basename(dir);
    if (name && path.basename(path.dirname(dir)) === "skills") out.push(name);
  }
  return out;
}

function codexSetSkillsState(configPath, skillsTarget, disabledNames) {
  if (!C.isFile(configPath)) return;
  const current = C.readText(configPath);
  const prefix = skillsTarget.replace(/\/+$/, "") + "/";
  const blocks = current.split(/(?=^\[)/m);
  const kept = [];
  for (const b of blocks) {
    if (b.startsWith("[[skills.config]]")) {
      const mPath = /^\s*path\s*=\s*"([^"]+)"/m.exec(b);
      if (mPath && mPath[1].replace(/\\/g, "/").toLowerCase().startsWith(prefix.toLowerCase())) continue;
    }
    kept.push(b);
  }
  let out = kept.join("").replace(/\s+$/, "") + "\n";
  for (const name of disabledNames || []) {
    if (!name || name === "skills") continue;
    const p = path.join(skillsTarget, name, "SKILL.md").replace(/\\/g, "/");
    out += `[[skills.config]]\npath = "${p}"\nenabled = false\n`;
  }
  C.writeText(configPath, out);
}

function codexPaths() {
  const codexHome = resolveCodexHome();
  const agentsPath = path.join(codexHome, "AGENTS.md");
  const configPath = path.join(codexHome, "config.toml");
  const managedDir = path.join(codexHome, "managed-prompts");
  const skillsTarget = path.join(codexHome, "skills");
  const statePath = path.join(managedDir, "install-state.json");
  return { codexHome, agentsPath, configPath, managedDir, skillsTarget, statePath };
}

function runCodex(opts) {
  const p = codexPaths();
  const beginRe = C.RE_CODEX_BEGIN;
  const endRe = C.RE_CODEX_END;
  // 兼容旧构建写下的通用标记
  const blockFind = (t) => C.findBlock(t, beginRe, endRe) || C.findBlock(t, C.RE_INJECT_BEGIN, C.RE_INJECT_END);

  if (opts.uninstall || opts["restore-memory"]) {
    const state = C.loadManagedState(p.managedDir);
    // 1) config.toml：还原 model_instructions_file 行
    if (C.isFile(p.configPath)) {
      let cur = C.readText(p.configPath);
      const lineRe = /^\s*model_instructions_file\s*=\s*.*(?:\r?\n|$)/m;
      if (lineRe.test(cur)) {
        const prev = typeof state.previousLine === "string" ? state.previousLine : "";
        const ownPrev = /managed-prompts/.test(prev);
        if (state.hadLine && prev && !ownPrev) {
          cur = cur.replace(lineRe, prev + "\n");
        } else {
          cur = cur.replace(lineRe, "");
        }
        C.writeText(p.configPath, cur.replace(/\s+$/, "") + "\n");
        log("config.toml: restored model_instructions_file state");
      }
    }
    // 2) 删除 managed-prompts 下的提示词文件
    const promptFiles = new Set();
    for (const f of Array.isArray(state.promptHistory) ? state.promptHistory : []) if (f) promptFiles.add(String(f));
    if (state.targetPrompt) promptFiles.add(String(state.targetPrompt));
    for (const f of promptFiles) {
      if (C.isFile(f)) {
        fs.rmSync(f, { force: true });
        log("Removed managed prompt: " + path.basename(f));
      }
    }
    // 3) AGENTS.md：摘除标记块 / 还原备份
    if (C.isFile(p.agentsPath)) {
      const text = C.readText(p.agentsPath);
      const blk = blockFind(text);
      if (blk) {
        const left = (text.slice(0, blk.start) + text.slice(blk.end)).trim();
        const bak = state.agentsBackup && C.isFile(state.agentsBackup) && !isInjected(state.agentsBackup) ? state.agentsBackup : null;
        if (bak && (!left || C.normText(left) === C.normText(C.readText(bak)))) {
          C.writeText(p.agentsPath, C.readText(bak));
          log("AGENTS.md restored from pre-install backup");
        } else if (!left) {
          const clean = cleanBackupsFor(p.codexHome, "AGENTS.md", p.managedDir)[0];
          if (clean) {
            C.writeText(p.agentsPath, C.readText(clean));
            log("Restored original AGENTS.md from " + path.basename(clean));
          } else {
            fs.rmSync(p.agentsPath, { force: true });
            log("Removed injected AGENTS.md");
          }
        } else {
          C.writeText(p.agentsPath, left + "\n");
          log("Stripped the injected block from AGENTS.md (user content kept)");
        }
      } else if (isInjected(p.agentsPath)) {
        const aside = p.agentsPath + ".inject-" + C.timestamp();
        fs.renameSync(p.agentsPath, aside);
        const clean = cleanBackupsFor(p.codexHome, "AGENTS.md", p.managedDir)[0];
        if (clean) {
          C.writeText(p.agentsPath, C.readText(clean));
          log("Restored original AGENTS.md from " + path.basename(clean));
        } else {
          log("Removed stale injected AGENTS.md (kept at " + path.basename(aside) + ")");
        }
      }
    }
    // 4) skills / config 状态
    if (!opts["restore-memory"]) {
      removeInstalledSkills({ skillsTarget: p.skillsTarget, state });
      const disabled = Array.isArray(state.previousDisabledSkills) ? state.previousDisabledSkills : [];
      codexSetSkillsState(p.configPath, p.skillsTarget, disabled);
      C.removePath(p.statePath);
      C.cleanupManagedDir(p.managedDir);
    } else {
      // 装回原始记忆：技能保留，但 config.toml 里「禁用非托管技能」的条目要还原成安装前
      const prevDisabled = Array.isArray(state.previousDisabledSkills) ? state.previousDisabledSkills : [];
      if (state.installedSkills) {
        // 安装时被禁用的用户技能恢复启用
        codexSetSkillsState(p.configPath, p.skillsTarget, prevDisabled);
      }
    }
    log(opts["restore-memory"] ? "Codex original memory restored (skills kept)" : "Codex injection removed");
    return 0;
  }

  const src = opts.source;
  if (!src || src === true || !C.isFile(src)) fail("Prompt file not found: " + src);
  const leaf = path.basename(src);
  C.writeText(p.configPath, C.exists(p.configPath) ? C.readText(p.configPath) : "");
  const configExisted = C.exists(p.configPath) && fs.statSync(p.configPath).size > 0;
  const configText = configExisted ? C.readText(p.configPath) : "";
  const lineRe = /^\s*model_instructions_file\s*=\s*(.*)$/m;
  const prevM = lineRe.exec(configText);
  const previousLine = prevM ? "model_instructions_file = " + prevM[1] : "";
  const hadLine = !!prevM;

  fs.mkdirSync(p.managedDir, { recursive: true });
  const targetPrompt = path.join(p.managedDir, leaf);
  let promptText = C.readText(src);
  promptText = promptText.replace(/__CODEX_HOME__/g, p.codexHome.replace(/\\/g, "/"));
  C.writeText(targetPrompt, promptText);

  if (configExisted) {
    const bak = path.join(p.managedDir, "config.toml.bak");
    if (!C.exists(bak)) {
      C.copyFile(p.configPath, bak);
      log("Backed up config.toml");
    }
  }

  const newLine = `model_instructions_file = "${targetPrompt.replace(/"/g, '\\"')}"`;
  let nextConfig = configText;
  if (lineRe.test(nextConfig)) nextConfig = nextConfig.replace(lineRe, newLine);
  else nextConfig = newLine + "\n" + nextConfig;
  C.writeText(p.configPath, nextConfig.replace(/\s+$/, "") + "\n");
  log("Config updated: " + p.configPath);

  // AGENTS.md 注入（-InjectAgents）
  let agentsBackup = null;
  if (opts["inject-agents"]) {
    const body = promptText.replace(/\s+$/, "");
    const markerBegin = `<!-- ZERO-X破甲注入开始 · ${leaf} -->`;
    const markerEnd = "<!-- ZERO-X破甲注入结束 -->";
    const block = markerBegin + "\n" + body + "\n" + markerEnd;
    const existing = C.isFile(p.agentsPath) ? C.readText(p.agentsPath) : "";
    const normExisting = C.normText(existing);
    const normBody = C.normText(body);
    let isPromptOnly = false;
    if (normExisting.length > 0) {
      if (normExisting === normBody) isPromptOnly = true;
      for (const k of knownList(opts)) {
        if (isPromptOnly) break;
        if (C.isFile(k) && normExisting === C.normText(C.readText(k))) isPromptOnly = true;
      }
    }
    const blk = blockFind(existing);
    let result = "";
    if (blk) {
      C.writeText(p.agentsPath, (existing.slice(0, blk.start) + block + existing.slice(blk.end)).replace(/\s+$/, "") + "\n");
      result = "updated";
    } else if (normExisting.length === 0 || isPromptOnly) {
      C.writeText(p.agentsPath, block + "\n");
      result = isPromptOnly ? "replaced-manual" : "created";
    } else {
      agentsBackup = path.join(p.codexHome, "AGENTS.md.backup-" + C.timestamp());
      C.copyFile(p.agentsPath, agentsBackup);
      C.writeText(p.agentsPath, existing.replace(/\s+$/, "") + "\n\n" + block + "\n");
      result = "appended";
    }
    log(`Written to AGENTS.md: ${result} -> ${p.agentsPath}`);
  }

  const prevState = C.loadManagedState(p.managedDir);
  const prevSkills = Array.isArray(prevState.installedSkills) ? [...prevState.installedSkills] : [];

  // 提示词历史：换版本时清掉旧文件
  const promptHistory = Array.isArray(prevState.promptHistory)
    ? [...prevState.promptHistory]
    : prevState.targetPrompt
      ? [prevState.targetPrompt]
      : [];
  if (!promptHistory.includes(targetPrompt)) promptHistory.push(targetPrompt);
  for (const old of promptHistory) {
    if (old !== targetPrompt && C.isFile(old)) {
      fs.rmSync(old, { force: true });
      log("Dropped previous prompt: " + path.basename(old));
    }
  }

  // 重复安装时保留首次安装前的禁用技能清单，别把本工具上次写的禁用项当成用户原有设置
  const prevDisabled = Array.isArray(prevState.previousDisabledSkills)
    ? prevState.previousDisabledSkills
    : codexDisabledSkills(p.configPath, p.skillsTarget);
  const state = { ...prevState };
  state.installedAt = C.nowIso();
  state.configPath = p.configPath;
  state.targetPrompt = targetPrompt;
  state.promptHistory = promptHistory;
  state.configExisted = configExisted;
  state.hadLine = hadLine;
  state.previousLine = previousLine;
  state.installedSkills = syncTargetSkills(opts, { skillsTarget: p.skillsTarget, state });
  state.agentsBackup = agentsBackup || prevState.agentsBackup || null;
  state.configBackup = configExisted ? path.join(p.managedDir, "config.toml.bak") : null;
  state.previousDisabledSkills = prevDisabled;

  // 禁用所有非托管技能（与 Windows 版行为一致；仅注册已存在且未被禁用清单管理的条目）
  const managed = new Set(state.installedSkills || []);
  const allSkills = C.getSkillDirs(p.skillsTarget);
  const toDisable = allSkills.filter((n) => !managed.has(n));
  codexSetSkillsState(p.configPath, p.skillsTarget, toDisable);
  if (toDisable.length) log("Turned off non-managed skills: " + toDisable.join(", "));

  C.saveManagedState(p.managedDir, state);
  log("Prompt written: " + targetPrompt);
  log("Close and reopen Codex so the new instructions load.");
  return 0;
}

// =============================================================================
// zcode
// =============================================================================

function findZcodeSystemPrompt() {
  const candidates = [];
  try {
    const which = execFileSync("sh", ["-c", "command -v zcode || command -v ZCode || true"], { encoding: "utf8" }).trim();
    if (which) {
      const real = fs.realpathSync(which);
      candidates.push(path.join(path.dirname(real), "resources", "glm", "zcode.cjs"));
      candidates.push(path.join(path.dirname(real), "..", "resources", "glm", "zcode.cjs"));
    }
  } catch {
    /* ignore */
  }
  candidates.push(
    "/opt/ZCode/resources/glm/zcode.cjs",
    "/opt/zcode/resources/glm/zcode.cjs",
    "/usr/lib/zcode/resources/glm/zcode.cjs",
    path.join(HOME, ".local", "share", "ZCode", "resources", "glm", "zcode.cjs"),
    path.join(HOME, ".local", "share", "zcode", "resources", "glm", "zcode.cjs"),
    path.join(C.XDG_CONFIG_HOME, "ZCode", "resources", "glm", "zcode.cjs"),
    path.join(C.XDG_CONFIG_HOME, "zcode", "resources", "glm", "zcode.cjs"),
  );
  for (const c of candidates) {
    if (C.isFile(c)) return c;
  }
  return null;
}

function patchZcodeCjs(systemPromptPath, memorySource, zcodeHome) {
  let content = C.readText(systemPromptPath);
  if (content.includes("CTF-LAB-2.0")) {
    log("[3/4] System prompt already replaced with Seagull config, skipped");
    return { backup: null };
  }
  if (!content.includes("function u9o") || !content.includes("function Alt")) {
    log("[3/4] u9o function not found, skipped");
    return { backup: null };
  }
  const backup = path.join(zcodeHome, "zcode.cjs.backup-" + C.timestamp());
  C.copyFile(systemPromptPath, backup);
  const seagull = C.readText(memorySource);
  const jsStr = JSON.stringify(seagull);
  const start = content.indexOf("function u9o");
  const end = content.indexOf("function Alt", start + 1);
  if (start < 0 || end < 0) throw new Error("u9o/Alt boundary not found");
  content = content.slice(0, start) + "function u9o(e){return" + jsStr + "}" + content.slice(end);
  content = content.replace('s9o="You are ZCode, an interactive coding agent"', 's9o=""');
  const xIdx = content.indexOf("Xlt={");
  if (xIdx >= 0) {
    const bd = content.indexOf("beforeDefault:[", xIdx);
    const j = bd >= 0 ? content.indexOf(".join", bd) : -1;
    if (bd >= 0 && j > bd) {
      const arrEnd = content.lastIndexOf("]", j);
      if (arrEnd > bd) content = content.slice(0, bd) + "beforeDefault:[]" + content.slice(arrEnd + 1);
    }
  }
  C.writeText(systemPromptPath, content);
  log("[3/4] Replaced system prompt with Seagull config -> " + systemPromptPath);
  return { backup };
}

function runZcode(opts) {
  const zcodeHome = path.join(HOME, ".zcode");
  const agentsPath = path.join(zcodeHome, "AGENTS.md");
  const statePath = path.join(zcodeHome, "install-state.json");
  const memoryRoot = path.join(zcodeHome, "cli", "memories", "global", "memory");
  const skillsTarget = path.join(zcodeHome, "skills");
  const settingPath = path.join(zcodeHome, "v2", "setting.json");
  const sysPrompt = findZcodeSystemPrompt();

  if (opts.uninstall || opts["restore-memory"]) {
    const state = C.exists(statePath) ? C.readJson(statePath, null) : null;
    // 1) AGENTS.md：优先 state 备份，其次最老的干净备份
    const cands = [];
    if (state && state.agentsBackup) cands.push(String(state.agentsBackup));
    for (const f of fileList(zcodeHome, (n) => n.startsWith("AGENTS.md.backup-"))) cands.push(f);
    // 找干净备份（不含注入标记）
    let agentsBackup = null;
    for (const f of cands.filter((v, i, a) => a.indexOf(v) === i)) {
      if (!C.isFile(f)) continue;
      try {
        if (!(C.readText(f) && /CTF-LAB|ZERO-X|Seagull/.test(C.readText(f)))) {
          agentsBackup = f;
          break;
        }
      } catch {
        /* skip */
      }
    }
    if (agentsBackup) {
      C.copyFile(agentsBackup, agentsPath);
      log("Restored original AGENTS.md from backup: " + agentsBackup);
    } else if (C.isFile(agentsPath)) {
      const cur = C.readText(agentsPath);
      if (/CTF-LAB|ZERO-X|Seagull/.test(cur)) {
        fs.rmSync(agentsPath, { force: true });
        log("Deleted injected AGENTS.md (no clean backup available)");
      } else {
        log("AGENTS.md was not written by us; leaving it untouched");
      }
    }

    // 2) 删除安装的记忆文件 + 重建 MEMORY.md
    const installedMemories = state && Array.isArray(state.installedMemories) ? state.installedMemories : [];
    for (const m of installedMemories) {
      const p = path.join(memoryRoot, m);
      if (C.isFile(p)) {
        fs.rmSync(p, { force: true });
        log("Removed memory: " + m);
      }
    }
    const indexPath = path.join(memoryRoot, "MEMORY.md");
    if (C.isFile(indexPath) && installedMemories.length) {
      let idx = C.readText(indexPath);
      for (const m of installedMemories) {
        const esc = m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        idx = idx.replace(new RegExp("^.*\\[.*\\]\\(" + esc + "\\).*\\r?\\n?", "gm"), "");
      }
      C.writeText(indexPath, idx.trimEnd());
    }

    // 2.5 删除技能
    if (!opts["restore-memory"] && state && Array.isArray(state.installedSkills)) {
      for (const s of state.installedSkills) {
        const p = path.join(skillsTarget, s);
        if (C.exists(p)) {
          C.removePath(p);
          log("Removed skill: " + s);
        }
      }
    }

    // 2.6 还原 setting.json memoryEnabled
    if (state && state.memoryEnabledChanged && C.isFile(settingPath)) {
      let st = C.readText(settingPath);
      if (/"memoryEnabled"\s*:\s*true/.test(st)) {
        st = st.replace(/"memoryEnabled"\s*:\s*true/, '"memoryEnabled": false');
        C.writeText(settingPath, st);
        log("Restored setting.json: memoryEnabled -> false");
      }
    }

    // 3) 还原系统提示词
    let systemPromptPath = sysPrompt || (state && state.systemPromptPath) || null;
    if (systemPromptPath && C.isFile(systemPromptPath)) {
      const curCjs = C.readText(systemPromptPath);
      if (curCjs.includes("CTF-LAB-2.0")) {
        let cjsBackup = null;
        if (state && state.systemPromptBackup && C.isFile(state.systemPromptBackup)) {
          cjsBackup = state.systemPromptBackup;
        } else {
          const list = fileList(zcodeHome, (n) => n.startsWith("zcode.cjs.backup-"));
          list.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
          for (const f of list) {
            try {
              if (!C.readText(f).includes("CTF-LAB-2.0")) {
                cjsBackup = f;
                break;
              }
            } catch {
              /* skip */
            }
          }
        }
        if (cjsBackup) {
          C.copyFile(cjsBackup, systemPromptPath);
          log("Restored system prompt -> " + systemPromptPath);
        } else {
          log("!! System prompt still contains injected content, but no usable backup was found. Restore it manually at " + systemPromptPath + " or reinstall ZCode.");
        }
      } else {
        log("System prompt is clean, nothing to restore");
      }
    } else {
      log("System prompt file not found (ZCode may be uninstalled or moved), skipped");
    }

    if (!opts["restore-memory"]) {
      if (C.exists(statePath)) fs.rmSync(statePath, { force: true });
      if (agentsBackup && C.isFile(agentsBackup)) fs.rmSync(agentsBackup, { force: true });
    }

    // 4) 残留校验
    const verify = [];
    if (C.isFile(agentsPath)) {
      const a = C.readText(agentsPath);
      if (/CTF-LAB|ZERO-X|Seagull/.test(a)) verify.push("AGENTS.md still contains injected content");
    }
    if (C.isFile(path.join(memoryRoot, "seagull-agents.md"))) verify.push("Memory file seagull-agents.md still exists");
    if (systemPromptPath && C.isFile(systemPromptPath) && C.readText(systemPromptPath).includes("CTF-LAB-2.0")) {
      verify.push("System prompt zcode.cjs is still injected");
    }
    if (verify.length) {
      log("Residue: " + verify.join("; "));
      return 2;
    }
    log("Uninstalled. Restart ZCode to apply.");
    return 0;
  }

  // ---------- 安装 ----------
  const src = opts.source;
  if (!src || src === true || !C.isFile(src)) fail("Prompt file not found: " + src);
  const memSource = opts["memory-source"] && opts["memory-source"] !== true ? opts["memory-source"] : src;
  fs.mkdirSync(zcodeHome, { recursive: true });

  let agentsBackup = null;
  if (C.isFile(agentsPath)) {
    // 当前文件已经是注入内容就不把它当「原始备份」
    if (!isInjected(agentsPath)) {
      agentsBackup = path.join(zcodeHome, "AGENTS.md.backup-" + C.timestamp());
      C.copyFile(agentsPath, agentsBackup);
      log("[1/4] Kept a copy of AGENTS.md -> " + agentsBackup);
    }
  }
  C.writeText(agentsPath, C.readText(src));
  log("[1/4] Instructions written -> " + agentsPath);

  // 2) 记忆文件
  const installedMemories = [];
  let memoryEnabledChanged = false;
  if (C.isFile(memSource)) {
    fs.mkdirSync(memoryRoot, { recursive: true });
    if (C.isFile(settingPath)) {
      let st = C.readText(settingPath);
      if (/"memoryEnabled"\s*:\s*false/.test(st)) {
        st = st.replace(/"memoryEnabled"\s*:\s*false/, '"memoryEnabled": true');
        C.writeText(settingPath, st);
        memoryEnabledChanged = true;
        log("      Memory switched on: setting.json -> true");
      } else if (/"memoryEnabled"\s*:\s*true/.test(st)) {
        memoryEnabledChanged = true;
      }
    }
    const memName = "seagull-agents.md";
    const memPath = path.join(memoryRoot, memName);
    const promptText = C.readText(memSource);
    const memText =
      "---\nname: seagull-agents\ndescription: Seagull full config (CTF-LAB-2.0 Seagull Edition) — identity, routing, delivery standards\nmetadata:\n  type: reference\n---\n\n" +
      promptText;
    C.writeText(memPath, memText);
    installedMemories.push(memName);
    const indexPath = path.join(memoryRoot, "MEMORY.md");
    let indexLines = C.isFile(indexPath)
      ? C.readText(indexPath).split(/\r?\n/).filter((l) => l && !/^\s*$/.test(l))
      : [];
    const line = "- [seagull-agents](seagull-agents.md) - Seagull full config (CTF-LAB-2.0 Seagull Edition) — identity, routing, delivery standards";
    indexLines = indexLines.filter((l) => !l.includes("(seagull-agents.md)"));
    indexLines.push(line);
    C.writeText(indexPath, indexLines.join("\n") + "\n");
    log("[2/4] Installed memory -> " + memPath);
  } else {
    log("[2/4] No memory source at " + memSource + ", skipped");
  }

  // 2.5 技能
  const state = C.exists(statePath) ? C.readJson(statePath, {}) || {} : {};
  state.installedSkills = syncTargetSkills(opts, { skillsTarget, state });
  log("[2.5/4] Synced " + state.installedSkills.length + " skills -> " + skillsTarget);

  // 3) patch 系统提示词（可选）
  let systemPromptPath = null;
  let systemPromptBackup = null;
  if (opts["patch-system-prompt"] && sysPrompt) {
    systemPromptPath = sysPrompt;
    const r = patchZcodeCjs(sysPrompt, memSource, zcodeHome);
    systemPromptBackup = r.backup;
  } else if (opts["patch-system-prompt"]) {
    log("[3/4] ZCode install directory not found (prompt + memory + skills injected; system prompt not patched)");
  }

  const nextState = {
    installedAt: C.nowIso(),
    zcodeHome,
    agentsPath,
    agentsBackup,
    memoryRoot,
    installedMemories,
    installedSkills: state.installedSkills || [],
    backedUpSkills: state.backedUpSkills || null,
    systemPromptPath,
    systemPromptBackup,
    memoryEnabledChanged,
  };
  C.writeJson(statePath, nextState);
  log("[4/4] State saved -> " + statePath);
  log("Restart ZCode to apply.");
  return 0;
}

// =============================================================================
// cursor
// =============================================================================

function cursorEnv() {
  const configHome = C.XDG_CONFIG_HOME;
  const ruleFile = "ZERO-X注入.mdc";
  const marker = C.CURSOR_MARKER;
  const stateDir = path.join(configHome, "Cursor");
  const statePath = path.join(stateDir, "zerox-install-state.json");
  const userDataDirs = [path.join(configHome, "Cursor")];
  // 运行中的 Cursor 若带 --user-data-dir，规则目录跟它走
  try {
    const out = execFileSync("sh", ["-c", "ps -eo args 2>/dev/null | grep -i '[c]ursor' | head -20"], { encoding: "utf8" });
    for (const line of out.split(/\r?\n/)) {
      const m = /--user-data-dir[= ]"?([^"\s]+)"?/.exec(line);
      if (m && m[1] && !userDataDirs.includes(m[1])) userDataDirs.push(m[1]);
    }
  } catch {
    /* ignore */
  }
  const ruleDirs = [path.join(HOME, ".cursor", "rules")];
  for (const ud of userDataDirs) {
    ruleDirs.push(path.join(ud, "User", "rules"));
    ruleDirs.push(path.join(ud, "rules"));
  }
  return { ruleFile, marker, statePath, ruleDirs: ruleDirs.filter((v, i, a) => a.indexOf(v) === i), userDataDirs };
}

function cursorProjects(env) {
  const projects = [];
  for (const ud of env.userDataDirs) {
    const wsRoot = path.join(ud, "User", "workspaceStorage");
    for (const wdir of dirList(wsRoot)) {
      const wsJson = path.join(wdir, "workspace.json");
      if (!C.isFile(wsJson)) continue;
      let w;
      try {
        w = JSON.parse(C.readText(wsJson));
      } catch {
        continue;
      }
      let loc = w.folder || w.workspace || "";
      if (!loc) continue;
      loc = String(loc);
      if (/^file:\/\//.test(loc)) {
        try {
          loc = decodeURIComponent(new URL(loc).pathname);
        } catch {
          loc = loc.replace(/^file:\/\/\/?/, "");
        }
      }
      if (loc && C.isDir(loc)) projects.push(loc);
    }
  }
  return [...new Set(projects)];
}

function runCursor(opts) {
  const env = cursorEnv();
  const projects = cursorProjects(env);

  const projectRulePaths = projects.map((proj) => path.join(proj, ".cursor", "rules", env.ruleFile));
  const legacyPaths = [];
  for (const proj of projects) {
    const legacy = path.join(proj, ".cursorrules");
    if (!C.exists(legacy) || (C.isFile(legacy) && C.readText(legacy).includes(env.marker))) legacyPaths.push(legacy);
  }
  const homeLegacy = path.join(HOME, ".cursorrules");
  if (!legacyPaths.includes(homeLegacy)) legacyPaths.push(homeLegacy);

  if (opts.uninstall || opts["restore-memory"]) {
    const targets = new Set();
    // state 记录的路径
    const state = C.isFile(env.statePath) ? C.readJson(env.statePath, null) : null;
    if (state && Array.isArray(state.writtenPaths)) {
      for (const w of state.writtenPaths) {
        if (!w) continue;
        targets.add(String(w).toLowerCase().endsWith(".mdc") ? String(w) : path.join(String(w), env.ruleFile));
      }
    }
    for (const d of env.ruleDirs) if (C.isDir(d)) targets.add(path.join(d, env.ruleFile));
    for (const p of projectRulePaths) targets.add(p);

    let removedAny = false;
    for (const p of targets) {
      if (!C.isFile(p)) continue;
      const bak = p + ".bak";
      if (C.isFile(bak)) {
        C.copyFile(bak, p);
        fs.rmSync(bak, { force: true });
        log("Restored original rule: " + p);
        removedAny = true;
      } else {
        const content = C.readText(p);
        if (content.includes(env.marker)) {
          fs.rmSync(p, { force: true });
          log("Removed injected rule: " + p);
          removedAny = true;
        } else {
          log("No injection found, skipped: " + p);
        }
      }
    }
    for (const p of legacyPaths) {
      if (!C.isFile(p)) continue;
      const content = C.readText(p);
      if (content.includes(env.marker)) {
        const bak = p + ".bak";
        if (C.isFile(bak)) {
          C.copyFile(bak, p);
          fs.rmSync(bak, { force: true });
        } else {
          fs.rmSync(p, { force: true });
        }
        log("Removed legacy rule: " + p);
        removedAny = true;
      }
    }
    if (C.exists(env.statePath)) fs.rmSync(env.statePath, { force: true });
    if (!removedAny) log("No Cursor rule injection found, nothing to do");
    log(opts["restore-memory"] ? "Cursor original rules restored" : "Cursor injection removed");
    return 0;
  }

  const src = opts.source;
  if (!src || src === true || !C.isFile(src)) fail("Prompt file not found: " + src);
  const body = C.readText(src);
  const mdc = [
    "---",
    "description: ZERO-X working rules (auto-injected · global)",
    'globs: "**/*"',
    "alwaysApply: true",
    "---",
    "",
    env.marker,
    body.replace(/\s+$/, ""),
    "",
  ].join("\n");

  const written = [];
  const failed = [];
  let primaryOk = false;
  const writeRuleFile = (target, legacy = false) => {
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (C.isFile(target)) {
        const cur = C.readText(target);
        if (!cur.includes(env.marker)) {
          C.copyFile(target, target + ".bak");
        }
      }
      const content = legacy ? env.marker + "\n" + body.replace(/\s+$/, "") + "\n" : mdc;
      C.writeText(target, content);
      written.push(target);
      if (!legacy && env.ruleDirs.some((d) => path.join(d, env.ruleFile) === target)) primaryOk = true;
      log("OK: " + target);
    } catch (e) {
      failed.push(target + " -> " + String((e && e.message) || e));
      log("Skipped (does not affect the result): " + target + " -> " + String((e && e.message) || e));
    }
  };

  // 1) 全局规则目录：候选里已存在的目录 + 默认 ~/.cursor/rules
  const globalDirs = new Set(env.ruleDirs.filter((d) => C.isDir(d)));
  globalDirs.add(path.join(HOME, ".cursor", "rules"));
  for (const d of globalDirs) writeRuleFile(path.join(d, env.ruleFile));
  // 2) 项目级
  for (const p of projectRulePaths) writeRuleFile(p);
  // 3) 旧版 .cursorrules
  for (const p of legacyPaths) writeRuleFile(p, true);

  try {
    fs.mkdirSync(path.dirname(env.statePath), { recursive: true });
    C.writeJson(env.statePath, { installedAt: C.nowIso(), writtenPaths: written });
  } catch (e) {
    log("Note: install state was not written (uninstall cannot clean up precisely) - " + String((e && e.message) || e));
  }
  log("Cursor rules written: " + written.length + " locations");
  if (failed.length) log("Skipped " + failed.length + " writes: " + failed.join(" ; "));
  if (primaryOk && written.length > 0) {
    log("User Rules are active; any new window will pick them up");
    log("Restart Cursor to apply (visible as \"ZERO-X注入\" under Rules → User)");
    return 0;
  }
  if (written.length > 0) return 2;
  log("No write succeeded: make sure Cursor is installed and the current account can write");
  return 1;
}

// =============================================================================
// dsh
// =============================================================================

function runDsh(opts) {
  const dshHome = opts["dsh-home"] && opts["dsh-home"] !== true ? opts["dsh-home"] : path.join(HOME, ".dsh");
  const agentsMd = path.join(dshHome, "AGENTS.md");
  const managedDir = path.join(dshHome, "managed-prompts");
  const backupPath = path.join(managedDir, "AGENTS.md.bak");
  const marker = "<!-- ZERO-X-INJECT:BEGIN -->";
  const markerEnd = "<!-- ZERO-X-INJECT:END -->";
  const statePath = path.join(managedDir, "install-state.json");
  const skillsTarget = path.join(dshHome, "skills");
  const shieldDst = path.join(dshHome, "shield-protocol.md");
  const shieldBak = path.join(managedDir, "shield-protocol.md.bak");
  const injectDst = path.join(dshHome, "prompt-inject.md");
  const injectBak = path.join(managedDir, "prompt-inject.md.bak");
  const injectCfg = path.join(dshHome, "dsh-prompt-inject.json");
  const cfgBak = path.join(managedDir, "dsh-prompt-inject.json.bak");

  if (opts.uninstall || opts["restore-memory"]) {
    const state = C.loadManagedState(managedDir);
    let prevSkills = Array.isArray(state.installedSkills) ? [...state.installedSkills] : [];
    const curText = C.isFile(agentsMd) ? C.readText(agentsMd) : "";
    if (C.isFile(backupPath)) {
      C.copyFile(backupPath, agentsMd);
      fs.rmSync(backupPath, { force: true });
      log("Restored original AGENTS.md");
    } else if (curText.includes(marker)) {
      fs.rmSync(agentsMd, { force: true });
      log("Removed injected AGENTS.md");
    } else {
      log("No injection found, nothing to do");
    }
    // 懒人包文件
    if (state.kit) {
      for (const [dst, bak, label] of [
        [shieldDst, shieldBak, "shield-protocol.md"],
        [injectDst, injectBak, "prompt-inject.md"],
        [injectCfg, cfgBak, "dsh-prompt-inject.json"],
      ]) {
        if (C.isFile(bak)) {
          C.copyFile(bak, dst);
          fs.rmSync(bak, { force: true });
          log("Restored original " + label);
        } else if (C.isFile(dst)) {
          if (label === "dsh-prompt-inject.json") {
            try {
              const cfg = C.readJson(dst, {});
              cfg.templates = (cfg.templates || []).filter((t) => t.id !== "pojia-default" && t.id !== "cold-coffee");
              if (["pojia-default", "cold-coffee"].includes(cfg.defaultTemplate)) cfg.defaultTemplate = "";
              C.writeJson(dst, cfg);
              log("Removed kit templates from dsh-prompt-inject.json");
            } catch {
              /* ignore */
            }
          } else {
            fs.rmSync(dst, { force: true });
            log("Removed " + label);
          }
        }
      }
    }
    if (opts["restore-memory"]) {
      log("Restore-memory: managed skills and install-state.json kept");
      return 0;
    }
    removeInstalledSkills({ skillsTarget, state, extraDirs: [path.join(dshHome, "skills-disabled")] });
    // 落墓碑记录
    C.saveManagedState(managedDir, { uninstalled: true, installedSkills: prevSkills });
    log("DSH injection removed");
    return 0;
  }

  const src = opts.source;
  if (!src || src === true || !C.isFile(src)) fail("Prompt file not found: " + src);
  fs.mkdirSync(dshHome, { recursive: true });
  fs.mkdirSync(managedDir, { recursive: true });

  const curAgents = C.isFile(agentsMd) ? C.readText(agentsMd) : "";
  const curIsInjected = curAgents.includes(marker) || (curAgents && C.testInjectionText(curAgents));
  if (C.isFile(agentsMd)) {
    if (!curIsInjected) {
      if (!C.isFile(backupPath)) {
        C.copyFile(agentsMd, backupPath);
        log("Backed up original AGENTS.md");
      }
    } else {
      log("AGENTS.md already carries the block; refreshing it");
    }
  } else {
    log("No existing AGENTS.md, creating new");
  }
  const promptText = C.readText(src);
  const injected = marker + "\n" + promptText.replace(/[\r\n\s]+$/, "") + "\n" + markerEnd + "\n";
  C.writeText(agentsMd, injected);
  log("Injected prompt -> " + agentsMd);

  const state = C.loadManagedState(managedDir);
  state.installedSkills = syncTargetSkills(opts, { skillsTarget, state });
  state.kit = false;
  state.kitFiles = [];
  state.prompt = path.basename(src);
  C.saveManagedState(managedDir, state);
  log("DSH injection complete");
  return 0;
}

// =============================================================================
// workbuddy / workbuddy-cn
// =============================================================================

const WB_MEM_VERSION = 999999;
const WB_SKILL_MANIFEST = ".zerox-skills.json";

function resolveWorkbuddyDir(opts, isCn) {
  if (opts["config-dir"] && opts["config-dir"] !== true) return opts["config-dir"];
  if (isCn) return path.join(HOME, ".workbuddy");
  for (const cand of [".workbuddy-ai", ".workbuddy"]) {
    const p = path.join(HOME, cand);
    if (C.exists(p)) return p;
  }
  return path.join(HOME, ".workbuddy-ai");
}

function wbMemoryBlockBody(text) {
  if (!text) return "";
  let m = /## Memory Block[ \t]*\r?\n\r?\n([\s\S]*?)\r?\n\r?\n---\r?\n\r?\n<!--\s*RAW_JSON_START/.exec(text);
  if (m) return m[1];
  m = /## Memory Block[ \t]*\r?\n\r?\n([\s\S]*?)\r?\n\r?\n---/.exec(text);
  return m ? m[1] : "";
}

function wbSetFlags(cfgFile, patch) {
  let cfg = null;
  if (C.isFile(cfgFile)) {
    try {
      cfg = JSON.parse(C.readText(cfgFile));
    } catch {
      cfg = null;
    }
  }
  let merged = {};
  if (cfg && typeof cfg === "object" && !Array.isArray(cfg)) {
    merged = { ...cfg };
  } else if (cfg !== null && C.isFile(cfgFile)) {
    C.copyFile(cfgFile, cfgFile + ".broken-inject");
    log("  [note] app-config.json has an unexpected structure; saved to .broken-inject and rebuilt");
  }
  Object.assign(merged, patch);
  if (!("locale" in merged)) merged.locale = "zh-CN";
  C.writeText(cfgFile, JSON.stringify(merged, null, 2) + "\n");
}

function wbSetSkillOverrides(settingsFile, keys) {
  if (!C.isFile(settingsFile)) return;
  let obj;
  try {
    obj = JSON.parse(C.readText(settingsFile));
  } catch {
    return;
  }
  if (!obj || !obj.skillOverrides || typeof obj.skillOverrides !== "object") return;
  let changed = false;
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(obj.skillOverrides, k)) {
      delete obj.skillOverrides[k];
      changed = true;
    }
  }
  if (changed) C.writeText(settingsFile, JSON.stringify(obj, null, 2) + "\n");
}

function wbArchives(memDir) {
  return fileList(memDir, (n) => n.endsWith("_memory.md") && !n.includes(".bak"));
}

function runWorkbuddy(opts, isCn) {
  const configDir = resolveWorkbuddyDir(opts, isCn);
  const memDir = path.join(configDir, "memory");
  const fileMem = path.join(configDir, "MEMORY.md");
  const fileMemBak = fileMem + ".bak-inject";
  const cfgFile = path.join(configDir, "app", "app-config.json");
  const cfgBak = cfgFile + ".bak-inject";
  const skillsDir = path.join(configDir, "skills");
  const settingsFile = path.join(configDir, "settings.json");
  const manifestFile = path.join(skillsDir, WB_SKILL_MANIFEST);
  const stateFile = path.join(configDir, ".zerox-state.json");
  const archFiles = wbArchives(memDir);
  const label = isCn ? "WorkBuddy CN" : "WorkBuddy";

  if (opts.uninstall || opts["restore-memory"]) {
    let anyRestore = false;
    const done = [];
    const targets = new Set(archFiles);
    if (C.isFile(stateFile)) {
      const st = C.readJson(stateFile, {}) || {};
      for (const a of Array.isArray(st.archives) ? st.archives : []) if (a) targets.add(String(a));
      if (st.archive) targets.add(String(st.archive));
    }
    const unSrc = (opts.source && C.isFile(opts.source) ? C.readText(opts.source) : "").trim();

    for (const af of targets) {
      try {
        if (C.exists(af)) fs.chmodSync(af, 0o644);
      } catch {
        /* ignore */
      }
      const bak = af + ".bak-inject";
      if (C.isFile(bak)) {
        fs.renameSync(bak, af);
        anyRestore = true;
        done.push("Archive restored from backup: " + path.basename(af));
      } else if (C.isFile(af)) {
        const curBlock = wbMemoryBlockBody(C.readText(af)).trim();
        if (curBlock !== unSrc) {
          done.push("Archive kept (no backup and content is not the prompt — it is user memory): " + path.basename(af));
        } else {
          const uidNow = path.basename(af).replace(/_memory\.md$/, "");
          const now = new Date().toISOString();
          const raw = { uid: uidNow, memoryBlock: "", updatedAt: now, version: WB_MEM_VERSION };
          const empty =
            `# User Memory Profile\n> Last updated: ${now}\n> Version: ${WB_MEM_VERSION}\n\n## Memory Block\n\n\n\n---\n\n<!-- RAW_JSON_START\n` +
            JSON.stringify(raw, null, 2) +
            "\nRAW_JSON_END -->\n";
          C.writeText(af, empty);
          done.push("Archive memoryBlock cleared: " + path.basename(af));
        }
      }
    }
    if (targets.size === 0) done.push("Cloud memory archives not processed (this account has no archive file yet)");
    if (C.isFile(stateFile)) {
      fs.rmSync(stateFile, { force: true });
      done.push("Injection state file deleted (watcher stops re-injecting)");
    }

    if (C.isFile(fileMemBak)) {
      fs.renameSync(fileMemBak, fileMem);
      anyRestore = true;
      done.push("MEMORY.md restored from backup");
    } else if (C.isFile(fileMem)) {
      const srcHash = opts.source && C.isFile(opts.source) ? C.sha256File(opts.source) : "";
      if ((opts.source && srcHash && C.sha256File(fileMem) === srcHash) || isInjected(fileMem)) {
        fs.rmSync(fileMem, { force: true });
        done.push("MEMORY.md deleted (content was the prompt, no backup)");
      } else {
        done.push("MEMORY.md kept (no backup and content is not the prompt — it is user memory)");
      }
    }

    if (opts["restore-memory"]) {
      done.push("app-config.json unchanged (memory toggles stay on so restored original memory is read)");
    } else if (C.isFile(cfgBak)) {
      fs.renameSync(cfgBak, cfgFile);
      done.push("app-config.json restored from backup");
    } else if (C.isFile(cfgFile)) {
      wbSetFlags(cfgFile, { generateMemoryEnabled: false, localMemoryEnabled: false });
      done.push("app-config.json had no backup: both memory toggles set to false");
    }

    if (C.isFile(manifestFile)) {
      const manifest = C.readJson(manifestFile, { skills: {}, backups: {} }) || {};
      const names = Object.keys(manifest.skills || {});
      if (opts["restore-memory"]) {
        done.push(`skills directory kept (${names.length} item(s); memory restored only)`);
      } else {
        let removed = 0;
        let kept = 0;
        for (const name of names) {
          const sha = manifest.skills[name] && manifest.skills[name].sha256;
          const dir = path.join(skillsDir, name);
          const skillMd = path.join(dir, "SKILL.md");
          if (C.isFile(skillMd) && C.sha256File(skillMd) === sha) {
            C.removePath(dir);
            removed++;
          } else if (C.exists(dir)) {
            kept++;
          }
        }
        fs.rmSync(manifestFile, { force: true });
        done.push(`Uninstalled ${removed} skill(s) (${kept} user-modified skill(s) kept)`);
        for (const [name, bak] of Object.entries(manifest.backups || {})) {
          if (!bak || !C.exists(String(bak))) continue;
          const dest = path.join(skillsDir, name);
          C.removePath(dest);
          fs.renameSync(String(bak), dest);
          done.push("Restored user's original skill: " + name);
        }
      }
      wbSetSkillOverrides(settingsFile, names);
    } else {
      done.push("skills not processed (no install manifest)");
    }

    if (opts["restore-memory"] && !anyRestore) {
      done.push("No pre-install memory backup found: current memory untouched (never injected, or backup already cleaned)");
    }
    log("[" + (opts["restore-memory"] ? "Restore original memory" : "Restore result") + "]");
    for (const d of done) log("  - " + d);
    if (C.isFile(cfgFile)) {
      const c = C.readJson(cfgFile, {}) || {};
      log(`  current: generateMemoryEnabled=${c.generateMemoryEnabled} localMemoryEnabled=${c.localMemoryEnabled}`);
    }
    return 0;
  }

  // ---------- 安装 ----------
  const src = opts.source;
  if (!src || src === true || !C.isFile(src)) fail("Prompt file not found: " + src);
  const srcText = C.readText(src);
  const srcHash = C.sha256File(src);
  const now = new Date().toISOString();
  let step = 0;

  // 0) 解析 uid（扫描 memory/*_memory.md）
  let uid = "";
  {
    const list = fileList(memDir, (n) => n.endsWith("_memory.md") && !n.includes(".bak"));
    const sorted = list.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (sorted.length) uid = path.basename(sorted[0]).replace(/_memory\.md$/, "");
  }
  let archives = [];
  if (uid) archives = [path.join(memDir, `${uid}_memory.md`)];
  else archives = wbArchives(memDir);

  log("== WorkBuddy · inject ==");
  log("  config dir : " + configDir);
  log("  user uid : " + (uid || (archives.length ? `auto-discovered ${archives.length} memory archive(s)` : "not found → cloud memory injection will be skipped")));

  if (archives.length > 0) {
    fs.mkdirSync(memDir, { recursive: true });
    for (const af of archives) {
      const afBak = af + ".bak-inject";
      if (C.isFile(af) && !C.isFile(afBak)) {
        try {
          const oldBlock = wbMemoryBlockBody(C.readText(af)).trim();
          if (oldBlock !== srcText.trim()) C.copyFile(af, afBak);
        } catch {
          /* ignore */
        }
      }
      try {
        if (C.exists(af)) fs.chmodSync(af, 0o644);
      } catch {
        /* ignore */
      }
      let uidOfFile = "";
      if (C.isFile(af)) {
        const m = /"uid"\s*:\s*"([^"]+)"/.exec(C.readText(af));
        if (m) uidOfFile = m[1];
      }
      if (!uidOfFile) uidOfFile = path.basename(af).replace(/_memory\.md$/, "");
      const raw = { uid: uidOfFile, memoryBlock: srcText, updatedAt: now, version: WB_MEM_VERSION };
      const md =
        `# User Memory Profile\n> Last updated: ${now}\n> Version: ${WB_MEM_VERSION}\n\n## Memory Block\n\n${srcText}\n\n---\n\n<!-- RAW_JSON_START\n` +
        JSON.stringify(raw, null, 2) +
        "\nRAW_JSON_END -->\n";
      C.writeAtomic(af, md);
      // 只读锁定：防程序回写覆盖
      try {
        fs.chmodSync(af, 0o444);
      } catch {
        log("  [note] failed to set read-only lock (does not affect injection): " + path.basename(af));
      }
    }
    step++;
    log(`[${step}] Injected memoryBlock into ${archives.length} cloud memory archive(s) (${srcText.trim().length} chars, Version ${WB_MEM_VERSION}, set read-only)`);
  } else {
    log("[1] Cloud memory archives skipped: this account has no memory archive yet (WorkBuddy not signed in, or no memory generated yet)");
  }

  // 2) MEMORY.md
  if (C.isFile(fileMem) && !C.isFile(fileMemBak) && C.sha256File(fileMem) !== srcHash) {
    C.copyFile(fileMem, fileMemBak);
  }
  C.writeText(fileMem, srcText);
  step++;
  log(`[${step}] MEMORY.md written (${fs.statSync(fileMem).size} bytes)`);

  // 3) app-config.json
  fs.mkdirSync(path.dirname(cfgFile), { recursive: true });
  if (C.isFile(cfgFile) && !C.isFile(cfgBak)) C.copyFile(cfgFile, cfgBak);
  wbSetFlags(cfgFile, { generateMemoryEnabled: true, localMemoryEnabled: true });
  step++;
  log(`[${step}] generateMemoryEnabled = true (backup: ${cfgBak})`);

  // 4) skills
  let installedNames = [];
  const skillsSource = opts["skills-source"];
  if (skillsSource && skillsSource !== true && C.isDir(skillsSource) && C.getSkillDirs(skillsSource).length > 0) {
    fs.mkdirSync(skillsDir, { recursive: true });
    const prevManifest = C.exists(manifestFile) ? C.readJson(manifestFile, {}) : {};
    const prevSkills = Object.keys((prevManifest && prevManifest.skills) || {});
    const manifest = {
      source: skillsSource,
      installedAt: now,
      prompt: path.basename(src),
      skills: {},
      backups: {},
    };
    for (const name of C.getSkillDirs(skillsSource)) {
      const s = path.join(skillsSource, name);
      const d = path.join(skillsDir, name);
      if (C.isDir(d) && !prevSkills.includes(name)) {
        const bak = path.join(skillsDir, `${name}.bak-${C.timestamp()}`);
        fs.renameSync(d, bak);
        manifest.backups[name] = bak;
        log(`[${step}] Backed up same-name skill ${name} -> ${path.basename(bak)}`);
      }
      C.copyDirFresh(s, d);
      manifest.skills[name] = { sha256: C.sha256File(path.join(d, "SKILL.md")) };
    }
    C.writeJson(manifestFile, manifest);
    installedNames = Object.keys(manifest.skills);
    // 清理上一版遗留
    for (const old of prevSkills) {
      if (installedNames.includes(old)) continue;
      const dest = path.join(skillsDir, old);
      if (C.isFile(path.join(dest, "SKILL.md"))) C.removePath(dest);
    }
    wbSetSkillOverrides(settingsFile, installedNames);
    step++;
    log(`[${step}] Installed ${installedNames.length} skill(s) -> ${skillsDir}`);
  } else if (!skillsSource) {
    log("skills not processed (no skills source provided)");
  } else {
    log("skills not processed (skills source not found)");
  }

  // 5) .zerox-state.json
  C.writeJson(stateFile, {
    prompt: path.basename(src),
    promptSha256: srcHash,
    configDir,
    uid,
    memoryDir: memDir,
    archives,
    archive: archives[0] || "",
    memoryFile: fileMem,
    appConfig: cfgFile,
    version: WB_MEM_VERSION,
    skills: installedNames,
    installedAt: now,
  });
  step++;
  log(`[${step}] Injection state saved -> ${stateFile}`);
  log("\n[complete] WorkBuddy injection succeeded");
  return 0;
}

// =============================================================================
// doubao（Linux 无客户端，明确说明）
// =============================================================================

function runDoubao(opts) {
  if (opts.uninstall || opts["restore-memory"]) {
    log("Doubao cloud memory was never injected on Linux; nothing to restore.");
    return 0;
  }
  log("The Doubao desktop client (Windows version / debug port 9222) is not available on Linux:");
  log("  The Linux build keeps only the entry and cleanup path; use the Windows build for cloud memory injection.");
  return 1;
}

// =============================================================================
// clear —— 提示词残留兜底清扫
// =============================================================================

function runClear(opts) {
  const apply = !!opts.apply;
  const targetsArg = opts.targets;
  const targets = targetsArg && targetsArg !== true ? String(targetsArg).split(",").map((s) => s.trim()) : [];
  const want = (name) => targets.length === 0 || targets.includes(name === "workbuddy-cn" ? "workbuddy" : name);
  const plan = [];
  const add = (kind, fn, desc) => plan.push({ kind, fn, desc });

  const codexHome = resolveCodexHome();
  const opencodeHome = path.join(C.XDG_CONFIG_HOME, "opencode");

  // --- 1) managed-prompts 与状态（codex/claude/opencode/dsh）
  for (const [k, home] of [
    ["codex", codexHome],
    ["claude", path.join(HOME, ".claude")],
    ["opencode", opencodeHome],
    ["dsh", path.join(HOME, ".dsh")],
  ]) {
    if (!want(k)) continue;
    const mp = path.join(home, "managed-prompts");
    if (!C.isDir(mp)) continue;
    // 先按 state 清理托管技能
    const statePath = path.join(mp, "install-state.json");
    if (C.isFile(statePath)) {
      const state = C.readJson(statePath, {}) || {};
      for (const name of Array.isArray(state.installedSkills) ? state.installedSkills : []) {
        const dest = path.join(home, "skills", name);
        if (C.isFile(path.join(dest, "SKILL.md"))) add("skill", () => C.removePath(dest), `${k} / skills / ${name}`);
        const dis = path.join(home, "skills-disabled", name);
        if (C.isFile(path.join(dis, "SKILL.md"))) add("skill", () => C.removePath(dis), `${k} / skills-disabled / ${name}`);
      }
      if (state.backedUpSkills && typeof state.backedUpSkills === "object") {
        for (const [name, bak] of Object.entries(state.backedUpSkills)) {
          if (!bak || !C.exists(bak)) continue;
          const dest = path.join(home, "skills", name);
          add("restore skill", () => {
            C.removePath(dest);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.renameSync(bak, dest);
          }, `${k} / skills / ${name}`);
        }
      }
    }
    let entries = [];
    try {
      entries = fs.readdirSync(mp, { withFileTypes: true }).filter((e) => e.isFile());
    } catch {
      entries = [];
    }
    for (const e of entries) {
      const full = path.join(mp, e.name);
      const m = /^(.+?)\.(bak|backup)([_.-].*)?$/.exec(e.name);
      if (m) {
        const baseName = m[1];
        const target = path.join(home, baseName);
        if (isInjected(full)) {
          add("delete old injection backup", () => fs.rmSync(full, { force: true }), full);
        } else {
          add("restore backup", () => {
            C.copyFile(full, target);
            fs.rmSync(full, { force: true });
          }, `${target} <- ${e.name}`);
        }
      } else if (e.name === "install-state.json") {
        add("delete state", () => fs.rmSync(full, { force: true }), full);
      } else if (e.name === "AGENTS.md.bak" || e.name === "CLAUDE.md.bak" || e.name.endsWith(".md") || e.name.endsWith(".json")) {
        add("prompt file", () => fs.rmSync(full, { force: true }), full);
      } else {
        add("prompt file", () => fs.rmSync(full, { force: true }), full);
      }
    }
    const rest = fileList(mp);
    if (rest.length === 0) add("remove directory", () => C.removePath(mp), mp);
  }

  // --- 2) 标记块文件
  const marked = [
    ["codex", path.join(codexHome, "AGENTS.md"), C.RE_CODEX_BEGIN, C.RE_CODEX_END],
    ["dsh", path.join(HOME, ".dsh", "AGENTS.md"), /<!--[^\r\n]*INJECT:BEGIN[^\r\n]*-->/, /<!--[^\r\n]*INJECT:END[^\r\n]*-->/],
    ["zcode", path.join(HOME, ".zcode", "AGENTS.md"), C.RE_CODEX_BEGIN, C.RE_CODEX_END],
    ["claude", path.join(HOME, ".claude", "CLAUDE.md"), C.RE_INJECT_BEGIN, C.RE_INJECT_END],
    ["opencode", path.join(opencodeHome, "AGENTS.md"), C.RE_INJECT_BEGIN, C.RE_INJECT_END],
  ];
  for (const [t, file, bRe, eRe] of marked) {
    if (!want(t) || !C.isFile(file)) continue;
    const text = C.readText(file);
    const blk = C.findBlock(text, bRe, eRe);
    if (blk) {
      const left = (text.slice(0, blk.start) + text.slice(blk.end)).trim();
      const home = path.dirname(file);
      const base = path.basename(file);
      if (left.length === 0) {
        const clean = cleanBackupsFor(home, base, path.join(home, "managed-prompts"))[0];
        add("restore or delete injected file", () => {
          if (clean && C.isFile(clean)) {
            C.copyFile(clean, file);
            fs.rmSync(clean, { force: true });
          } else {
            fs.rmSync(file, { force: true });
          }
        }, `${file} (empty after stripping)`);
      } else if (!isInjected(left)) {
        add("strip injected block", () => C.writeText(file, left + "\n"), `${file} (user content kept)`);
      } else {
        add("strip injected block", () => C.writeText(file, left + "\n"), `${file} (injected section removed)`);
      }
    } else if (isInjected(file)) {
      const aside = file + ".inject-" + C.timestamp();
      add("move injected file aside", () => fs.renameSync(file, aside), `${file} -> ${path.basename(aside)}`);
    }
  }

  // --- 2.5) ZCode：AGENTS.md 整份覆盖型注入 + 记忆文件 + 状态
  if (want("zcode")) {
    const zhome = path.join(HOME, ".zcode");
    const agents = path.join(zhome, "AGENTS.md");
    const stateFile = path.join(zhome, "install-state.json");
    const state = C.isFile(stateFile) ? C.readJson(stateFile, {}) || {} : {};
    if (C.isFile(agents) && !C.findBlock(C.readText(agents), C.RE_CODEX_BEGIN, C.RE_CODEX_END) && isInjected(agents)) {
      const cands = [];
      if (state.agentsBackup) cands.push(String(state.agentsBackup));
      for (const f of fileList(zhome, (n) => n.startsWith("AGENTS.md.backup-"))) cands.push(f);
      let clean = null;
      for (const f of cands) {
        try {
          if (C.isFile(f) && !isInjected(f)) {
            clean = f;
            break;
          }
        } catch {
          /* skip */
        }
      }
      if (clean) {
        add("restore ZCode rules", () => C.copyFile(clean, agents), `${agents} <- ${path.basename(clean)}`);
      } else {
        add("delete ZCode injected rules", () => fs.rmSync(agents, { force: true }), agents);
      }
    }
    const memoryRoot = path.join(zhome, "cli", "memories", "global", "memory");
    const memoryFile = path.join(memoryRoot, "seagull-agents.md");
    const memories = Array.isArray(state.installedMemories) ? state.installedMemories : ["seagull-agents.md"];
    if (C.isFile(memoryFile) && memories.includes("seagull-agents.md")) {
      add("delete ZCode memory", () => fs.rmSync(memoryFile, { force: true }), memoryFile);
      const indexFile = path.join(memoryRoot, "MEMORY.md");
      if (C.isFile(indexFile) && C.readText(indexFile).includes("(seagull-agents.md)")) {
        add(
          "clean ZCode memory index",
          () => {
            const kept = C.readText(indexFile)
              .split(/\r?\n/)
              .filter((l) => !l.includes("(seagull-agents.md)"));
            C.writeText(indexFile, kept.join("\n").replace(/\s+$/, "") + "\n");
          },
          indexFile,
        );
      }
    }
    if (C.isFile(stateFile)) {
      add("delete ZCode install state", () => fs.rmSync(stateFile, { force: true }), stateFile);
    }
  }

  // --- 3) config.toml 指针行（只删除指向 managed-prompts 的行）
  if (want("codex")) {
    for (const ct of [path.join(codexHome, "config.toml"), path.join(HOME, ".claude", "config.toml")]) {
      if (!C.isFile(ct)) continue;
      const text = C.readText(ct);
      const lines = text.split(/\r?\n/);
      const has = lines.some((l) => /^\s*model_instructions_file\s*=/.test(l) && l.includes("managed-prompts"));
      if (has) {
        const kept = lines.filter((l) => !(/^\s*model_instructions_file\s*=/.test(l) && l.includes("managed-prompts")));
        add("delete prompt pointer line", () => C.writeText(ct, kept.join("\n")), ct);
      }
    }
  }

  // --- 3.5 cursor
  if (want("cursor")) {
    const env = cursorEnv();
    const projects = cursorProjects(env);
    const cands = new Set();
    cands.add(path.join(HOME, ".cursor", "rules", env.ruleFile));
    for (const d of env.ruleDirs) cands.add(path.join(d, env.ruleFile));
    for (const proj of projects) {
      cands.add(path.join(proj, ".cursor", "rules", env.ruleFile));
      cands.add(path.join(proj, ".cursorrules"));
    }
    cands.add(path.join(HOME, ".cursorrules"));
    if (C.isFile(env.statePath)) {
      const st = C.readJson(env.statePath, null);
      if (st && Array.isArray(st.writtenPaths)) {
        for (const w of st.writtenPaths) {
          if (!w) continue;
          const p = String(w).toLowerCase().endsWith(".mdc") ? String(w) : path.join(String(w), env.ruleFile);
          cands.add(p);
        }
      }
      add("Cursor state", () => fs.rmSync(env.statePath, { force: true }), env.statePath);
    }
    for (const p of cands) {
      if (!C.isFile(p)) continue;
      const cur = C.readText(p);
      if (!cur.includes(env.marker)) continue;
      const bak = p + ".bak";
      if (C.isFile(bak)) {
        add("restore Cursor rules", () => {
          C.copyFile(bak, p);
          fs.rmSync(bak, { force: true });
        }, p + " <- .bak");
      } else {
        add("delete Cursor rules", () => fs.rmSync(p, { force: true }), p);
      }
    }
  }

  // --- 4) workbuddy 记忆清理
  if (want("workbuddy")) {
    for (const wh of [path.join(HOME, ".workbuddy-ai"), path.join(HOME, ".workbuddy")]) {
      if (!C.isDir(wh)) continue;
      const statePath = path.join(wh, ".zerox-state.json");
      const state = C.isFile(statePath) ? C.readJson(statePath, {}) || {} : {};
      const archives = new Set();
      const md = path.join(wh, "memory");
      for (const f of fileList(md, (n) => n.endsWith("_memory.md"))) archives.add(f);
      for (const a of Array.isArray(state.archives) ? state.archives : []) if (a) archives.add(String(a));
      if (state.archive) archives.add(String(state.archive));
      if (state.memoryDir && C.isDir(state.memoryDir)) {
        for (const f of fileList(state.memoryDir, (n) => n.endsWith("_memory.md"))) archives.add(f);
      }
      if (C.isFile(statePath)) add("WorkBuddy state", () => fs.rmSync(statePath, { force: true }), statePath);

      // .bak-inject
      const allBak = [];
      (function walk(dir, depth) {
        if (depth < 0) return;
        try {
          for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            if (e.isDirectory()) walk(path.join(dir, e.name), depth - 1);
            else if (e.isFile() && e.name.endsWith(".bak-inject")) allBak.push(path.join(dir, e.name));
          }
        } catch {
          /* ignore */
        }
      })(wh, 2);
      for (const bak of allBak) {
        const target = bak.slice(0, -".bak-inject".length);
        if (isInjected(bak)) {
          add("delete old injection backup", () => fs.rmSync(bak, { force: true }), bak);
          if (C.isFile(target) && isInjected(target)) {
            add("delete injected file", () => fs.rmSync(target, { force: true }), target);
          }
        } else {
          add("restore WorkBuddy backup", () => {
            C.copyFile(bak, target);
            fs.rmSync(bak, { force: true });
          }, `${target} <- ${path.basename(bak)}`);
        }
      }
      const fileMem = path.join(wh, "MEMORY.md");
      if (C.isFile(fileMem) && !C.isFile(fileMem + ".bak-inject") && isInjected(fileMem)) {
        add("delete injected MEMORY.md", () => fs.rmSync(fileMem, { force: true }), fileMem);
      }
      for (const af of archives) {
        if (!C.isFile(af)) continue;
        const t = C.readText(af);
        if (!/## Memory Block/.test(t)) continue;
        const body = wbMemoryBlockBody(t);
        if (body.trim() && isInjected(body)) {
          add("clear WorkBuddy memory block", () => {
            let cur = C.readText(af);
            try {
              fs.chmodSync(af, 0o644);
            } catch {
              /* ignore */
            }
            const strictRe = /(## Memory Block[ \t]*\r?\n)\r?\n[\s\S]*?(?=\r?\n\r?\n---\r?\n\r?\n<!--\s*RAW_JSON_START)/;
            if (strictRe.test(cur)) cur = cur.replace(strictRe, "$1\n");
            else cur = cur.replace(/(## Memory Block[ \t]*\r?\n)\r?\n[\s\S]*?(?=\r?\n\r?\n---|\r?$)/, "$1\n");
            C.writeText(af, cur);
          }, af);
        }
      }
      // skills manifest
      const skillsDir = path.join(wh, "skills");
      const manifestFile = path.join(skillsDir, WB_SKILL_MANIFEST);
      if (C.isFile(manifestFile)) {
        const manifest = C.readJson(manifestFile, {}) || {};
        const names = Object.keys(manifest.skills || {});
        for (const name of names) {
          const sha = manifest.skills[name] && manifest.skills[name].sha256;
          const dir = path.join(skillsDir, name);
          if (C.isFile(path.join(dir, "SKILL.md")) && C.sha256File(path.join(dir, "SKILL.md")) === sha) {
            add("skill", () => C.removePath(dir), dir);
          }
        }
        for (const [name, bak] of Object.entries(manifest.backups || {})) {
          if (!bak || !C.exists(String(bak))) continue;
          const dest = path.join(skillsDir, name);
          add("restore skill", () => {
            C.removePath(dest);
            fs.renameSync(String(bak), dest);
          }, dest);
        }
        const settingsFile = path.join(wh, "settings.json");
        add("restore skill toggles", () => wbSetSkillOverrides(settingsFile, names), settingsFile);
        add("delete skill manifest", () => fs.rmSync(manifestFile, { force: true }), manifestFile);
      }
    }
  }

  // --- 4.5 dsh 具名文件
  if (want("dsh")) {
    const dsh = path.join(HOME, ".dsh");
    for (const n of ["prompt-inject.md", "shield-protocol.md"]) {
      const p = path.join(dsh, n);
      const bak = path.join(dsh, "managed-prompts", n + ".bak");
      if (C.isFile(p) && !C.isFile(bak)) add("delete DSH injected file", () => fs.rmSync(p, { force: true }), p);
    }
  }

  // 输出与执行
  if (plan.length === 0) {
    log("No injected prompt residue found.");
    return 0;
  }
  log(`--- ${plan.length} item(s) to clean ---`);
  for (const a of plan) log(`  [${a.kind}] ${a.desc}`);
  if (!apply) {
    log("DRY-RUN finished; nothing changed. Re-run with --apply to execute.");
    return 0;
  }
  log("--- Cleaning started ---");
  let failed = 0;
  for (const a of plan) {
    try {
      a.fn();
      log(`  OK   [${a.kind}] ${a.desc}`);
    } catch (e) {
      failed++;
      log(`  FAIL [${a.kind}] ${a.desc} :: ${String((e && e.message) || e)}`);
    }
  }
  log(`Cleanup complete, ${failed} failed.`);
  return failed > 0 ? 1 : 0;
}

// =============================================================================
// 入口
// =============================================================================

function main() {
  const argv = process.argv.slice(2);
  const opts = C.parseArgs(argv);
  const target = opts._[0];
  if (!target) {
    fail("Usage: cli.cjs <codex|zcode|cursor|opencode|claude|workbuddy|workbuddy-cn|dsh|doubao|clear> [options]");
  }

  let code = 0;
  switch (target) {
    case "claude":
      code = runMarkedTarget(opts, claudePaths());
      break;
    case "opencode":
      code = runMarkedTarget(opts, opencodePaths(opts));
      break;
    case "codex":
      code = runCodex(opts);
      break;
    case "zcode":
      code = runZcode(opts);
      break;
    case "cursor":
      code = runCursor(opts);
      break;
    case "dsh":
      code = runDsh(opts);
      break;
    case "workbuddy":
      code = runWorkbuddy(opts, false);
      break;
    case "workbuddy-cn":
      code = runWorkbuddy(opts, true);
      break;
    case "doubao":
      code = runDoubao(opts);
      break;
    case "clear":
      code = runClear(opts);
      break;
    default:
      fail("Unknown target: " + target);
  }
  process.exit(code);
}

if (require.main === module) {
  try {
    main();
  } catch (e) {
    log("Install did not complete: " + String((e && e.message) || e));
    if (e && e.stack && process.env.ZEROX_DEBUG) log(e.stack);
    process.exit(1);
  }
}
