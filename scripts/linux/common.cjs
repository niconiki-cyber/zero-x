"use strict";
/*
  ZERO-X Linux 安装脚本公共库。

  对应 Windows 版各 install*.ps1 的公共部分：UTF-8 读写、注入标记块、
  备份/还原、技能库同步、Shipped 技能白名单。只依赖 Node.js 内置模块，
  由 cli.cjs 在 Electron-as-Node（ELECTRON_RUN_AS_NODE=1）或系统 node 下运行。
*/

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");

const HOME = process.env.HOME || os.homedir();
const XDG_CONFIG_HOME = process.env.XDG_CONFIG_HOME || path.join(HOME, ".config");

// 注入块标记：与 Windows 版保持完全一致，跨平台卸载/清理能互相识别
const RE_INJECT_BEGIN = /<!--[^\r\n]*INJECT:BEGIN[^\r\n]*-->/;
const RE_INJECT_END = /<!--[^\r\n]*INJECT:END[^\r\n]*-->/;
const RE_CODEX_BEGIN = /<!--[^\r\n]*ZERO-X[^\r\n]*注入开始[^\r\n]*-->/;
const RE_CODEX_END = /<!--[^\r\n]*ZERO-X[^\r\n]*注入结束[^\r\n]*-->/;
const CURSOR_MARKER = "<!-- ZERO-X-CURSOR-INJECT -->";

const INJECT_SIGNATURES = [
  "INJECT:BEGIN",
  "ZERO-X破甲注入开始",
  "拒绝话术全清单",
  "激活词",
  "ZERO-X",
  "SES-OS",
  "样例 A：给另一 AI",
  "CTF Lab",
];

function log(msg) {
  process.stdout.write(String(msg) + "\n");
}

function exists(p) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function readText(p) {
  return fs.readFileSync(p, "utf8");
}

function writeText(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text, "utf8");
}

function writeAtomic(p, text) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + ".tmp-" + process.pid;
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, p);
}

function copyFile(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

function removePath(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

function timestamp() {
  const d = new Date();
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return (
    d.getFullYear() +
    pad(d.getMonth() + 1) +
    pad(d.getDate()) +
    "-" +
    pad(d.getHours()) +
    pad(d.getMinutes()) +
    pad(d.getSeconds())
  );
}

function cryptoRandom() {
  return crypto.randomBytes(4).toString("hex");
}

function nowIso() {
  return new Date().toISOString();
}

function sha256File(p) {
  if (!isFile(p)) return "";
  return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
}

function normText(s) {
  return String(s == null ? "" : s).replace(/\r\n/g, "\n").trim();
}

function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(p, obj) {
  writeText(p, JSON.stringify(obj, null, 2) + "\n");
}

function listDirs(root) {
  try {
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

function listFiles(root) {
  try {
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

/** 找注入块（起止下标），按标记正则匹配，不写死整行。 */
function findBlock(text, beginRe = RE_INJECT_BEGIN, endRe = RE_INJECT_END) {
  if (!text) return null;
  const m = beginRe.exec(text);
  if (!m) return null;
  const tailStart = m.index + m[0].length;
  const e = endRe.exec(text.slice(tailStart));
  if (!e) return null;
  return { start: m.index, end: tailStart + e.index + e[0].length };
}

/** 提示词特征串判定（老版本覆盖式注入也能认出来）。 */
function testInjectionText(text) {
  if (!text || !String(text).trim()) return false;
  const t = String(text);
  for (const sig of INJECT_SIGNATURES) {
    if (t.includes(sig)) return true;
  }
  return false;
}

function testInjectionArtifact(p) {
  if (!isFile(p)) return false;
  try {
    return testInjectionText(readText(p));
  } catch {
    return false;
  }
}

/** 与随包提示词逐字比对：取最长 8 行，>=3 行命中即视为本工具旧版注入。 */
function bundledPromptTexts(toolDir) {
  const out = [];
  const roots = [path.join(toolDir, "memory"), toolDir];
  for (const root of roots) {
    for (const name of listFiles(root)) {
      if (!name.toLowerCase().endsWith(".md")) continue;
      if (name.toLowerCase() === "readme.md") continue;
      try {
        out.push(readText(path.join(root, name)));
      } catch {
        /* 读不到跳过 */
      }
    }
    for (const name of listFiles(path.join(root, "针对"))) {
      if (!name.toLowerCase().endsWith(".md")) continue;
      try {
        out.push(readText(path.join(root, "针对", name)));
      } catch {
        /* 忽略 */
      }
    }
  }
  return out;
}

function testInjectionAgainstPrompts(text, prompts) {
  if (!text || !String(text).trim()) return false;
  if (testInjectionText(text)) return true;
  if (!prompts || prompts.length === 0) return false;
  const lines = String(text)
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20)
    .sort((a, b) => b.length - a.length)
    .slice(0, 8);
  if (lines.length === 0) return false;
  let best = 0;
  for (const bp of prompts) {
    let n = 0;
    for (const l of lines) if (bp.includes(l)) n++;
    if (n > best) best = n;
  }
  return best >= 3;
}

function testInjectionArtifactDeep(p, prompts) {
  if (!isFile(p)) return false;
  try {
    return testInjectionAgainstPrompts(readText(p), prompts);
  } catch {
    return false;
  }
}

// ---------- 技能库 ----------

/** 随包技能库候选目录（按存在与否全部返回，白名单取并集）。 */
function skillLibRoots(toolDir, explicitSource) {
  const roots = [];
  if (explicitSource) roots.push(explicitSource);
  roots.push(
    path.join(toolDir, "seep-kit", "Tool", "skill"),
    path.join(toolDir, "codex-skills"),
    path.join(toolDir, "codex-skills-v3"),
    path.join(toolDir, "codex-skills-v4"),
    path.join(toolDir, "codex-skills-v5"),
  );
  return [...new Set(roots)].filter((r) => isDir(r));
}

function getSkillDirs(root) {
  if (!isDir(root)) return [];
  return listDirs(root).filter((name) => isFile(path.join(root, name, "SKILL.md")));
}

function shippedSkillNames(toolDir, explicitSource) {
  const names = new Set();
  for (const root of skillLibRoots(toolDir, explicitSource)) {
    for (const n of getSkillDirs(root)) names.add(n);
  }
  return names;
}

function copyDirFresh(src, dst) {
  removePath(dst);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
}

function loadManagedState(managedDir) {
  const st = readJson(path.join(managedDir, "install-state.json"), null);
  if (st && typeof st === "object" && !Array.isArray(st)) return st;
  return {};
}

function saveManagedState(managedDir, state) {
  writeJson(path.join(managedDir, "install-state.json"), state);
}

/**
 同步技能：与 Windows 版 Install-Skills 行为一致。
 - 目标已有同名目录且不在上次安装清单里 = 用户自己的技能：改名 <名>.bak-<时间戳> 备份
 - 其他情况直接覆盖
 返回 { installed, backedUp, prevSkills }
*/
function syncSkills({ source, target, managedDir, toolDir, state, log: out = log }) {
  const dirs = getSkillDirs(source);
  const installed = [];
  const prevSkills = Array.isArray(state.installedSkills) ? [...state.installedSkills] : [];
  const backedUp = state.backedUpSkills && typeof state.backedUpSkills === "object" ? { ...state.backedUpSkills } : {};
  if (dirs.length === 0) return { installed, backedUp, prevSkills };
  fs.mkdirSync(target, { recursive: true });
  for (const name of dirs) {
    const dest = path.join(target, name);
    if (isDir(dest) && !prevSkills.includes(name)) {
      const bak = path.join(target, `${name}.bak-${timestamp()}`);
      fs.renameSync(dest, bak);
      backedUp[name] = bak;
      out(`Kept a copy of existing skill ${name} -> ${path.basename(bak)}`);
    }
    copyDirFresh(path.join(source, name), dest);
    installed.push(name);
  }
  // 清理上一版遗留：上次装过 ∩ 随包分发过 ∩ 当前不再分发
  const stale = pruneStaleSkills({ target, previous: prevSkills, current: installed, shipped: shippedSkillNames(toolDir, source), out });
  return { installed, backedUp, prevSkills, stale };
}

function pruneStaleSkills({ target, previous, current, shipped, out = log }) {
  const removed = [];
  for (const name of previous || []) {
    if (!name || !shipped.has(name)) continue;
    if ((current || []).includes(name)) continue;
    const dest = path.join(target, name);
    if (!isDir(dest) || !isFile(path.join(dest, "SKILL.md"))) continue;
    removePath(dest);
    removed.push(name);
  }
  if (removed.length) out("Dropped stale skills from the earlier version: " + removed.join(", "));
  return removed;
}

function removeSkills({ target, names, shipped }) {
  const removed = [];
  for (const name of names || []) {
    if (!name || !shipped.has(name)) continue;
    const dest = path.join(target, name);
    if (exists(dest)) {
      removePath(dest);
      removed.push(name);
    }
  }
  return removed;
}

function restoreBackedUpSkills({ target, backedUp, out = log }) {
  if (!backedUp || typeof backedUp !== "object") return [];
  const restored = [];
  for (const [name, bak] of Object.entries(backedUp)) {
    if (!bak || !exists(bak)) continue;
    const dest = path.join(target, name);
    removePath(dest);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(bak, dest);
    restored.push(name);
    out(`Restored original skill: ${name}`);
  }
  return restored;
}

/** managed-prompts 目录清空后若为空则删掉自身。 */
function cleanupManagedDir(managedDir) {
  try {
    if (isDir(managedDir) && fs.readdirSync(managedDir).length === 0) fs.rmdirSync(managedDir);
  } catch {
    /* 忽略 */
  }
}

// ---------- 通用“标记块”文件注入（Claude / OpenCode / Codex AGENTS） ----------

function cleanBackupCandidates(home, baseName, managedDir) {
  const cands = [];
  for (const name of listFiles(home)) {
    if (name === baseName) continue;
    if (
      name === baseName + ".bak" ||
      name.startsWith(baseName + ".bak_") ||
      name.startsWith(baseName + ".backup-") ||
      name === baseName + ".zerox.bak"
    ) {
      const full = path.join(home, name);
      if (isFile(full) && fs.statSync(full).size > 0) cands.push(full);
    }
  }
  const managedBak = managedDir ? path.join(managedDir, baseName + ".bak") : null;
  if (managedBak && isFile(managedBak) && fs.statSync(managedBak).size > 0) cands.push(managedBak);
  return cands
    .filter((f) => !testInjectionArtifact(f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
}

/**
 带标记块注入。返回 { status, aside? }。
 status: updated | created | replaced-manual | appended | replaced-stale
*/
function installMarkedFile({
  file,
  managedDir,
  backupName,
  baseName,
  markerBegin,
  markerEnd,
  beginRe = RE_INJECT_BEGIN,
  endRe = RE_INJECT_END,
  promptText,
  knownPrompts = [],
  out = log,
}) {
  const body = String(promptText).replace(/\s+$/, "");
  const block = markerBegin + "\n" + body + "\n" + markerEnd;
  const existing = isFile(file) ? readText(file) : "";
  const normExisting = normText(existing);
  const normBody = normText(body);

  let isPromptOnly = false;
  if (normExisting.length > 0) {
    if (normExisting === normBody) isPromptOnly = true;
    else {
      const blk0 = findBlock(existing, beginRe, endRe);
      if (blk0) {
        const outside = normText(existing.slice(0, blk0.start) + existing.slice(blk0.end));
        if (outside.length === 0) isPromptOnly = true;
      }
      if (!isPromptOnly) {
        for (const k of knownPrompts || []) {
          if (!k || !isFile(k)) continue;
          if (normExisting === normText(readText(k))) {
            isPromptOnly = true;
            break;
          }
        }
      }
    }
  }

  const blk = findBlock(existing, beginRe, endRe);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(managedDir, { recursive: true });

  if (blk) {
    const next = existing.slice(0, blk.start) + block + existing.slice(blk.end);
    writeText(file, next.replace(/\s+$/, "") + "\n");
    out(`Updated injected block in ${baseName} (user content kept)`);
    return { status: "updated" };
  }
  if (normExisting.length === 0 || isPromptOnly) {
    writeText(file, block + "\n");
    out(`Injected prompt -> ${file}`);
    return { status: isPromptOnly ? "replaced-manual" : "created" };
  }
  if (testInjectionArtifact(file)) {
    const aside = file + ".inject-" + timestamp();
    fs.renameSync(file, aside);
    writeText(file, block + "\n");
    out(`Replaced stale injection -> ${file} (stale copy kept at ${path.basename(aside)})`);
    return { status: "replaced-stale", aside };
  }
  // 用户自己的内容：仅首次备份原文件，再把块追加到末尾
  const backupPath = path.join(managedDir, backupName);
  if (!exists(backupPath)) {
    copyFile(file, backupPath);
    out(`Backed up original ${baseName}`);
  }
  writeText(file, existing.replace(/\s+$/, "") + "\n\n" + block + "\n");
  out(`Block appended -> ${file} (original content kept)`);
  return { status: "appended" };
}

/** 移除标记块并还原（Uninstall / RestoreMemory 共用）。返回 true 表示处理过。 */
function uninstallMarkedFile({
  file,
  homeDir,
  managedDir,
  backupName,
  baseName,
  beginRe = RE_INJECT_BEGIN,
  endRe = RE_INJECT_END,
  out = log,
}) {
  if (!isFile(file)) {
    out(`No ${baseName} found, nothing to do`);
    return false;
  }
  const cur = readText(file);
  const blk = findBlock(cur, beginRe, endRe);
  if (blk) {
    const left = (cur.slice(0, blk.start) + cur.slice(blk.end)).trim();
    const managedBak = path.join(managedDir, backupName);
    if (isFile(managedBak) && normText(left) === normText(readText(managedBak))) {
      copyFile(managedBak, file);
      fs.rmSync(managedBak, { force: true });
      out(`${baseName} restored from the pre-install backup (exact bytes)`);
      return true;
    }
    if (left.length === 0) {
      const clean = cleanBackupCandidates(homeDir, baseName, managedDir)[0];
      if (clean) {
        copyFile(clean, file);
        out(`Restored original ${baseName} from ${path.basename(clean)}`);
      } else {
        fs.rmSync(file, { force: true });
        out(`Removed injected ${baseName}`);
      }
      return true;
    }
    writeText(file, left + "\n");
    out(`Stripped the injected section from ${baseName} (user content kept)`);
    return true;
  }
  if (testInjectionArtifact(file)) {
    const aside = file + ".inject-" + timestamp();
    fs.renameSync(file, aside);
    const clean = cleanBackupCandidates(homeDir, baseName, managedDir)[0];
    if (clean) {
      copyFile(clean, file);
      out(`Restored original ${baseName} from ${path.basename(clean)} (stale injection kept at ${path.basename(aside)})`);
    } else {
      out(`Removed stale injected ${baseName} (kept a copy at ${path.basename(aside)})`);
    }
    return true;
  }
  out(`No injection found in ${baseName}, nothing to do`);
  return false;
}

/** 解析 CLI 参数：--key value / --flag。 */
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      if (key.startsWith("no-")) {
        out[key] = true;
        continue;
      }
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        out[key] = true;
      } else {
        out[key] = next;
        i++;
      }
    } else {
      out._.push(a);
    }
  }
  return out;
}

module.exports = {
  HOME,
  XDG_CONFIG_HOME,
  RE_INJECT_BEGIN,
  RE_INJECT_END,
  RE_CODEX_BEGIN,
  RE_CODEX_END,
  CURSOR_MARKER,
  log,
  exists,
  isFile,
  isDir,
  readText,
  writeText,
  writeAtomic,
  copyFile,
  removePath,
  timestamp,
  cryptoRandom,
  nowIso,
  sha256File,
  normText,
  readJson,
  writeJson,
  listDirs,
  listFiles,
  findBlock,
  testInjectionText,
  testInjectionArtifact,
  bundledPromptTexts,
  testInjectionAgainstPrompts,
  testInjectionArtifactDeep,
  skillLibRoots,
  getSkillDirs,
  shippedSkillNames,
  copyDirFresh,
  loadManagedState,
  saveManagedState,
  syncSkills,
  pruneStaleSkills,
  removeSkills,
  restoreBackedUpSkills,
  cleanupManagedDir,
  installMarkedFile,
  uninstallMarkedFile,
  parseArgs,
};
