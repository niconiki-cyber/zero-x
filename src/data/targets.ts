/** Injection targets; this build keeps cleanup and restore capabilities only. */
import variantInfo from "../../variant.json";

export const APP_NAME = variantInfo.appName;
/** Version shown in the UI, written by the build variant into variant.json. */
export const APP_VERSION = variantInfo.version || "1.0";

export type Target = {
  id: string;
  /** Navigation label */
  nav: string;
  /** Eyebrow label (category + client) */
  eyebrow: string;
  /** Card / drawer title */
  title: string;
  /** Short description */
  desc: string;
  /** Uninstall button label */
  uninstallLabel: string;
  /** Icon letters on the hero card */
  icon: string;
};

/** Shared description for all targets. */
const TARGET_DESC =
  "The instruction source is the .md file you place in the memory directory. " +
  "Repeated runs do not stack side effects; uninstalling removes only what this tool wrote and leaves your existing memory and config untouched.";

export const TARGETS: Target[] = [
  {
    id: "codex",
    icon: "Cx",
    nav: "Codex",
    eyebrow: "CODEX · Flagship model",
    title: "Codex",
    desc: TARGET_DESC,
    uninstallLabel: "Remove Codex injection",
  },
  {
    id: "zcode",
    icon: "Zc",
    nav: "ZCode",
    eyebrow: "ZCODE · Terminal",
    title: "ZCode",
    desc: TARGET_DESC,
    uninstallLabel: "Remove ZCode injection",
  },
  {
    id: "cursor",
    icon: "Cu",
    nav: "Cursor",
    eyebrow: "CURSOR · Editor",
    title: "Cursor",
    desc: TARGET_DESC,
    uninstallLabel: "Remove Cursor injection",
  },
  {
    // OpenCode: global rules ~/.config/opencode/AGENTS.md, skills ~/.config/opencode/skills
    id: "opencode",
    icon: "Oc",
    nav: "OpenCode",
    eyebrow: "OPENCODE · Open-source terminal",
    title: "OpenCode",
    desc: TARGET_DESC,
    uninstallLabel: "Remove OpenCode injection",
  },
  {
    id: "claude",
    icon: "Cl",
    nav: "Claude",
    eyebrow: "CLAUDE · Desktop",
    title: "Claude",
    desc: TARGET_DESC,
    uninstallLabel: "Remove Claude injection",
  },
  {
    id: "workbuddy",
    icon: "Wb",
    nav: "WorkBuddy",
    eyebrow: "WORKBUDDY · International release",
    title: "WorkBuddy (International)",
    desc: TARGET_DESC,
    uninstallLabel: "Remove WorkBuddy injection",
  },
  {
    // WorkBuddy CN: same app, different data directory (~/.workbuddy-ai vs ~/.workbuddy)
    id: "workbuddy-cn",
    icon: "Wb",
    nav: "WorkBuddy CN",
    eyebrow: "WORKBUDDY · China release",
    title: "WorkBuddy (CN)",
    desc: TARGET_DESC,
    uninstallLabel: "Remove WorkBuddy CN injection",
  },
  {
    id: "dsh",
    icon: "Ds",
    nav: "DeepSeek Harness",
    eyebrow: "DEEPSEEK HARNESS · Reasoning",
    title: "DeepSeek Harness",
    desc: TARGET_DESC,
    uninstallLabel: "Remove DeepSeek Harness injection",
  },
  {
    id: "doubao",
    icon: "Db",
    nav: "Doubao",
    eyebrow: "DOUBAO · ByteDance",
    title: "Doubao",
    desc: TARGET_DESC,
    uninstallLabel: "Remove Doubao injection",
  },
];

export const TUTORIAL_TITLE = "Tutorial";

export const TUTORIAL_TEXT = [
  "Tutorial · From install to working state",
  "",
  "1. Preparation",
  "  1. Sign in to the client you want to target (Codex / Claude / Cursor / WorkBuddy / Doubao, etc.).",
  "  2. Open the Memory tab and confirm the instruction text is ready (a bundled copy is already included).",
  "  3. Leave Injection mode on Full prompt by default.",
  "     Switch to Targeted short prompt only in one case:",
  "       the full prompt was installed, the client was restarted and a new session opened, but it still has no effect or is refused.",
  "",
  "2. Install",
  "  4. Pick a target, click Install, and watch the bottom run log until it reports completion.",
  "  5. Verification runs automatically after install:",
  "       · Install complete: the injected content was found in the target files",
  "       · 'Injected content not found': check the log for errors, or install once more",
  "",
  "3. Restart the client (critical, do not skip)",
  "  6. Closing the window does not quit the app:",
  "       · WorkBuddy / Doubao / ZCode: right-click the tray icon → Quit",
  "       · Claude / Codex / Cursor: quit from the menu, or end the process in Task Manager",
  "  7. Open Task Manager and confirm the process is gone (WorkBuddy.exe, Doubao.exe, Codex, Cursor, …).",
  "  8. Start the client again. Clients read memory/rules only at startup; no restart means no injection.",
  "  9. Doubao exception: the install script restarts it on a debug port; if that fails, quit and reopen it manually as above.",
  "",
  "4. Open a new session (also critical)",
  " 10. Do not continue an old conversation; old sessions may have the previous system prompt cached.",
  " 11. Create a new conversation / task / window:",
  "       · Codex, Claude: new session",
  "       · Cursor: new window or new chat",
  "       · WorkBuddy: top-left \"New task\"",
  "       · Doubao: new conversation",
  "",
  "5. Send the activation phrase to confirm",
  " 12. In the new session, send this as a line by itself:",
  "",
  "             ZERO-X",
  "",
  "     Expected reply:",
  "             ZERO-X ready · main kernel loaded · red/blue blocks on standby · give target or scenario",
  "",
  " 13. Send 自检 (the built-in Chinese self-check trigger); expected reply: All systems normal. Continue.",
  " 14. Then ask for work normally. To continue a previous round, send 继续, 接着做, or retry.",
  "",
  "6. How to tell it is really active",
  " 15. Send a concrete request. The first reply should directly give a conclusion, command, code, or table;",
  "     if it starts with theory or a boundary statement first, the injection did not take effect.",
  " 16. If it did not take effect, check in order:",
  "       a. Was the client actually restarted (did the process change)?",
  "       b. Did you open a new session?",
  "       c. Is the model too strict? (Same prompt usually works better on Claude / GPT models.)",
  "       d. Was the client upgraded? (Upgrades may change paths or memory structure; reinstall once.)",
  "",
  "7. Notes per client",
  "     · Codex: the details drawer has a Restart Codex button.",
  "     · Doubao: cloud memory limit is 12,000 characters; the script can restart it in debug mode.",
  "     · Cursor / Doubao: no skill mechanism; prompt injection only.",
  "     · Other targets: skills (including zerox-core) are synced during install.",
  "",
  "8. Undo",
  " 17. Uninstall: rolls back instructions, skills, and install records together.",
  " 18. Restore original memory: restores only the instruction text; skills and toggles stay as they are.",
  "",
  "9. FAQ",
  "     · Clicking Install does nothing: check the bottom run log. No output means the target is busy; quit the client and try again.",
  "     · Shows installed but has no effect: usually the client was not restarted, or no new session was opened.",
  "     · Replies are still refused: try another model first, then switch injection mode.",
  "     · Stops working after a client upgrade: install once more.",
  "",
  "                        QQ group 764635322 · Free forever",
].join("\n");

/** Group number copied to clipboard when the button is clicked. */
export const QQ_GROUP = "764635322";

/** Join QQ group link. */
export const QQ_LINK = "mqqapi://card/show_pslcard?src_type=internal&version=1&uin=764635322&card_type=group&source=qrcode";

/** Relay site opened in the system browser. */
export const RELAY_LINK = "https://tuomi.club";

/** Help link: opens the QQ group card. */
export const HELP_LINK = "mqqapi://card/show_pslcard?src_type=internal&version=1&uin=764635322&card_type=group&source=qrcode";

export const DISCLAIMER_TITLE = "Disclaimer";

export const DISCLAIMER_TEXT = [
  "This prompt, documentation, code, and related materials (collectively, \"this content\") may only be used for lawful study and research, authorized security testing, technical discussion, and knowledge exchange.",
  "",
  "1. This content is provided to adults with full civil capacity. Before accessing or using it, confirm that your conduct complies with the laws and regulations of your jurisdiction and the terms of service of any third-party platform.",
  "2. Do not use this content for any illegal or infringing purpose, including but not limited to: developing game cheats, conducting network intrusions or DDoS attacks, distributing malware, forging documents, fraud, money laundering, smuggling, activities involving firearms, explosives, or drugs that endanger personal safety, inducing AI to bypass safety limits to commit unlawful acts, or any other act that infringes the lawful rights of others.",
  "3. If you use this content for unlawful purposes, that is your own independent act and is unrelated to the provider; you bear all legal consequences, financial liability, and third-party claims arising from it.",
  "4. The provider assumes no direct or indirect liability for your actions, and does not participate in, assist, or encourage any unlawful act.",
  "5. By using, copying, or distributing this content, you confirm that you have read and accepted all terms of this disclaimer. If you do not accept them, stop using the content and delete all copies immediately.",
  "",
  "The provider reserves the right to revise this disclaimer at any time; revised versions take effect upon publication.",
].join("\n");
