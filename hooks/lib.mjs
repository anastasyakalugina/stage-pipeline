// stage-pipeline hooks: project rules enforced on every tool call.
// A rule in CLAUDE.md is a request; a hook is a guarantee. Everything project-specific comes from
// .claude/pipeline.json (see config.mjs). Functions are pure where possible so they can be tested.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadConfig, regexes } from "./config.mjs";

const SHELLS = new Set(["sh", "bash", "zsh"]);
const GIT_OPTIONS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);
const PUSH_OPTIONS_WITH_VALUE = new Set(["-o", "--push-option", "--receive-pack", "--exec"]);
const OPERATORS = ";&|()<>";
const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|py|sql|css|scss|json|go|rs|java|kt|swift|c|cc|cpp|h|hpp|sh|rb|php|vue|svelte)$/;

// ---------- shell parsing ----------

/** Split a shell string into simple commands, each a list of words with quotes removed. */
export function splitCommands(command) {
  const text = command.replace(/\\\n/g, " ").replace(/\n/g, " ; ");
  const tokens = [];
  let cur = "";
  let started = false;
  let quote = "";
  const flush = () => {
    if (cur || started) tokens.push(cur);
    cur = "";
    started = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = "";
      else if (ch === "\\" && quote === '"' && i + 1 < text.length) cur += text[++i];
      else cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      started = true;
    } else if (ch === "\\" && i + 1 < text.length) {
      cur += text[++i];
      started = true;
    } else if (/\s/.test(ch)) {
      flush();
    } else if (OPERATORS.includes(ch)) {
      flush();
      let op = ch;
      while (i + 1 < text.length && OPERATORS.includes(text[i + 1])) op += text[++i];
      tokens.push({ op });
    } else {
      cur += ch;
      started = true;
    }
  }
  flush();
  const commands = [[]];
  let skip = false;
  for (const token of tokens) {
    const last = commands[commands.length - 1];
    if (skip) skip = false;
    else if (typeof token === "object") {
      const redirect = /[<>]/.test(token.op) && !/[()]/.test(token.op);
      if (redirect) {
        if (last.length && /^\d+$/.test(last[last.length - 1])) last.pop();
        skip = true;
      } else commands.push([]);
    } else last.push(token);
  }
  return commands.filter((w) => w.length > 0);
}

export function gitCall(words, cwd) {
  const at = words.map((w) => path.basename(w)).indexOf("git");
  if (at < 0) return null;
  let rest = words.slice(at + 1);
  let where = cwd;
  while (rest.length && rest[0].startsWith("-")) {
    if (rest[0] === "-C" && rest.length > 1) where = path.resolve(where, rest[1]);
    rest = GIT_OPTIONS_WITH_VALUE.has(rest[0]) ? rest.slice(2) : rest.slice(1);
  }
  if (!rest.length) return null;
  return { sub: rest[0], args: rest.slice(1), cwd: where };
}

function isProtectedTarget(target, cwd, branchOf, protectedSet) {
  let dest = target.split(":").pop().replace(/^\+/, "");
  if (dest === "HEAD" || dest === "@") dest = branchOf(cwd);
  if ((!dest && target.includes(":")) || dest.includes("*")) return true;
  return protectedSet.has(dest.replace(/^refs\//, "").replace(/^heads\//, ""));
}

export function pushTouchesProtected(args, cwd, branchOf, protectedSet) {
  if (args.some((a) => ["--all", "--branches", "--mirror"].includes(a))) return true;
  const refs = [];
  let skip = false;
  for (const arg of args) {
    if (skip) skip = false;
    else if (PUSH_OPTIONS_WITH_VALUE.has(arg)) skip = true;
    else if (!arg.startsWith("-")) refs.push(arg);
  }
  const targets = refs.length > 1 ? refs.slice(1) : ["HEAD"];
  return targets.some((t) => isProtectedTarget(t, cwd, branchOf, protectedSet));
}

const ON_PROTECTED_FORBIDDEN = new Set(["commit", "merge", "cherry-pick", "revert", "am"]);

/**
 * Decision for a Bash command: a reason to refuse, or null.
 * env: { branchOf(cwd), progressMissing(cwd), untestedCode(cwd) }.
 */
export function decideBash(command, cwd, env, config) {
  const protectedSet = new Set(config.protectedBranches);
  const stage = new RegExp(config.stageBranchPattern);
  const list = [...protectedSet].join(", ");
  let where = cwd;
  for (const words of splitCommands(command)) {
    if (words[0] === "cd" && words.length > 1) {
      where = path.resolve(where, words[1]);
      continue;
    }
    if (words.some((w) => SHELLS.has(path.basename(w)))) {
      for (let i = 0; i < words.length - 1; i++) {
        if (/^-[a-z]*c$/.test(words[i])) {
          const inner = decideBash(words[i + 1], where, env, config);
          if (inner) return inner;
        }
      }
    }
    const git = gitCall(words, where);
    if (!git) continue;
    if (git.sub === "push") {
      if (pushTouchesProtected(git.args, git.cwd, env.branchOf, protectedSet)) {
        return `Pushing to ${list} is not allowed: accepted stages reach it through a pull request that the owner merges. Push the stage branch instead.`;
      }
      if (stage.test(env.branchOf(git.cwd))) {
        if (env.progressMissing(git.cwd)) {
          return `This stage branch changes code but ${config.docs.progress} is not updated. Add the stage entry (what changed, preview, what to check) before pushing.`;
        }
        const untested = config.requireTests ? env.untestedCode(git.cwd) : [];
        if (untested.length) {
          const shown = untested.slice(0, 5).join(", ") + (untested.length > 5 ? ` and ${untested.length - 5} more` : "");
          return `This stage branch changes code without a single new or changed test: ${shown}. Add unit tests (happy path, bad input and errors, edge cases) and an end-to-end test for a changed user flow. If tests truly are not needed, write "${NO_TESTS_MARK} <reason>" in the stage entry of ${config.docs.progress}.`;
        }
      }
    }
    if (ON_PROTECTED_FORBIDDEN.has(git.sub) && protectedSet.has(env.branchOf(git.cwd))) {
      return `git ${git.sub} on ${env.branchOf(git.cwd)} is not allowed: one stage, one branch. Create a stage branch first.`;
    }
    if (git.sub === "add" && git.args.some(isEnvFile)) {
      return "Do not add .env files to git: keys and secrets live only in the hosting provider's environment variables.";
    }
  }
  return null;
}

// ---------- writes: secrets, protected data ----------

export function isEnvFile(file) {
  const base = path.basename(file);
  return /^\.env(\.|$)/.test(base) && base !== ".env.example";
}

const SECRET_PATTERNS = [
  ["a Stripe key", /\b[sr]k_(live|test)_[A-Za-z0-9]{10,}/],
  ["an Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["an OpenAI-style key", /\bsk-(proj-)?[A-Za-z0-9]{32,}/],
  ["a Supabase secret key", /\bsb_secret_[A-Za-z0-9_-]{10,}/],
  ["a JWT (looks like a service key)", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ["a Resend key", /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{8,}/],
  ["a GitHub token", /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ["a Telegram bot token", /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/],
  ["an AWS key", /\bAKIA[0-9A-Z]{16}\b/],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["a webhook secret", /\bwhsec_[A-Za-z0-9+/=]{16,}/],
  [
    "a secret value in a variable",
    /^[ \t]*(export[ \t]+)?[A-Z0-9_]*(SECRET|TOKEN|PASSWORD|PASS|PRIVATE_KEY|API_KEY|SERVICE_ROLE_KEY)[A-Z0-9_]*[ \t]*=[ \t]*["']?[^\s"'#]{8,}/m,
  ],
];

/** Name of the first kind of secret found (never the secret itself, so it can't leak into the chat). */
export function findSecret(text) {
  for (const [name, re] of SECRET_PATTERNS) if (re.test(text)) return name;
  return null;
}

const TECHNICAL = ["id", "created_at", "updated_at"];
const NOT_COLUMNS = new Set(["constraint", "primary", "unique", "check", "foreign", "exclude", "like"]);

function stripSql(sql) {
  return sql.replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\n]*/g, " ");
}

function splitTopLevel(body) {
  const parts = [];
  let depth = 0;
  let cur = "";
  for (const ch of body) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

const columnsOf = (body) =>
  splitTopLevel(body)
    .map((item) => item.trim().match(/^"?([A-Za-z_][A-Za-z0-9_]*)"?/)?.[1]?.toLowerCase())
    .filter((c) => c && !NOT_COLUMNS.has(c));

/**
 * New columns that break a protected-data rule: { table, allowedColumns?, personalColumns?, label? }.
 * A column is approved when DECISIONS names it in backticks, e.g. `photo_url`.
 */
export function protectedDataViolations(sql, decisions, rule) {
  const approved = (c) => decisions.includes("`" + c + "`");
  const allowed = rule.allowedColumns ? new Set([...TECHNICAL, ...rule.allowedColumns.map((c) => c.toLowerCase())]) : null;
  const personal = rule.personalColumns ? new RegExp(rule.personalColumns, "i") : null;
  const breaks = (c) => (allowed ? !allowed.has(c) : personal ? personal.test(c) : false) && !approved(c);
  const T = String.raw`(?:public\.)?"?${rule.table}"?`;
  const found = new Set();
  for (const stmt of stripSql(sql).split(";")) {
    const s = stmt.trim();
    const alter = s.match(new RegExp(String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${T}\s+([\s\S]*)$`, "i"));
    if (alter) {
      for (const action of splitTopLevel(alter[1])) {
        const add = action.trim().match(/^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?"?([A-Za-z_][A-Za-z0-9_]*)"?/i);
        const rename = action.trim().match(/^rename\s+(?:column\s+)?\S+\s+to\s+"?([A-Za-z_][A-Za-z0-9_]*)"?/i);
        const col = (add?.[1] ?? rename?.[1])?.toLowerCase();
        if (col && col !== "constraint" && breaks(col)) found.add(col);
      }
      continue;
    }
    const create = s.match(/^create\s+table\s+(?:if\s+not\s+exists\s+)?((?:public\.)?"?[A-Za-z_][A-Za-z0-9_]*"?)\s*\(([\s\S]*)\)\s*$/i);
    if (!create) continue;
    const table = create[1].replace(/^public\./, "").replace(/"/g, "").toLowerCase();
    const cols = columnsOf(create[2]);
    if (table === rule.table.toLowerCase()) {
      for (const c of cols) if (breaks(c)) found.add(c);
    } else if (personal && new RegExp(String.raw`references\s+${T}`, "i").test(create[2])) {
      for (const c of cols) if (personal.test(c) && !approved(c)) found.add(c);
    }
  }
  return [...found];
}

export function writtenText(toolName, input) {
  if (toolName === "Write") return String(input.content ?? "");
  if (toolName === "Edit") return String(input.new_string ?? "");
  if (toolName === "MultiEdit") return (input.edits ?? []).map((e) => String(e.new_string ?? "")).join("\n");
  return "";
}

const rel = (root, file) => path.relative(root, path.resolve(root, file)).split(path.sep).join("/");

export function decideWrite(toolName, input, root, decisions, config) {
  const file = String(input.file_path ?? "");
  if (!file) return null;
  if (isEnvFile(file)) return "Do not write .env files: keys and secrets live only in the hosting provider's environment variables. An empty example variable can go into .env.example.";
  const text = writtenText(toolName, input);
  const secret = findSecret(text);
  if (secret) return `The text being written contains ${secret}. Secrets never go into code or the chat: put the value into environment variables and read it from there.`;
  const r = rel(root, file);
  for (const rule of config.protectedData) {
    const scope = new RegExp(rule.migrations ?? "\\.sql$");
    if (!scope.test(r)) continue;
    const cols = protectedDataViolations(text, decisions, rule);
    if (cols.length) {
      return `This migration stores new data about ${rule.label ?? rule.table}: ${cols.join(", ")}. ${rule.reason ?? "Only the listed fields are allowed."} A new field needs the owner's decision in ${config.docs.decisions}, naming the column in backticks.`;
    }
  }
  return null;
}

// ---------- after writes: placeholders ----------

export function missingPlaceholders(text, doc, pattern) {
  const found = new Set();
  for (const m of text.matchAll(new RegExp(pattern, "g"))) {
    const token = m[1] ?? m[0];
    if (token.replace(/ /g, "").length < 3) continue;
    if (!doc.includes("[" + token)) found.add(`[${token}]`);
  }
  return [...found];
}

export function placeholderReminder(toolName, input, root, doc, config) {
  if (!config.placeholderPattern || !config.docs.placeholders) return null;
  const file = String(input.file_path ?? "");
  if (!file || rel(root, file) === config.docs.placeholders) return null;
  const missing = missingPlaceholders(writtenText(toolName, input), doc, config.placeholderPattern);
  if (!missing.length) return null;
  return `New placeholders ${missing.join(", ")} in ${rel(root, file)}: add them to ${config.docs.placeholders}. Never invent the values.`;
}

// ---------- code, tests, the final gate ----------

export function isCode(file, config) {
  if (regexes(config.code.ignore).some((re) => re.test(file))) return false;
  const paths = regexes(config.code.paths);
  if (paths.length) return paths.some((re) => re.test(file)) || isTest(file, config);
  return CODE_EXT.test(file);
}

export const isTest = (file, config) => regexes(config.code.tests).some((re) => re.test(file));

export const needsTests = (file, config) => isCode(file, config) && !isTest(file, config);

export const NO_TESTS_MARK = "No new tests:";

export function untestedCode(files, progressAdded, config) {
  const code = files.filter((f) => needsTests(f, config));
  if (!code.length) return [];
  if (files.some((f) => isTest(f, config))) return [];
  if (progressAdded.includes(NO_TESTS_MARK) || progressAdded.includes("Без новых тестов:")) return [];
  return code;
}

export function gateDecision(state) {
  if (state.stopHookActive || !state.command) return {};
  if (!state.changed.some((f) => isCode(f, state.config))) return {};
  if (state.cached && state.cached === state.fingerprint) return {};
  const result = state.run();
  if (result.ok) return { save: state.fingerprint };
  const tail = result.output.trim().split("\n").slice(-40).join("\n");
  return { block: true, reason: `Checks failed before finishing (${state.command}). Fix them and finish again.\n\n${tail}` };
}

// ---------- git and files ----------

export function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 10000 });
  return r.status === 0 ? r.stdout : null;
}

export const branchOf = (cwd) => (git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]) ?? "").trim();

function baseRef(cwd, config) {
  for (const b of config.protectedBranches) if (git(cwd, ["rev-parse", "--verify", "-q", `origin/${b}`]) !== null) return `origin/${b}`;
  return null;
}

const committedFiles = (cwd, config) => {
  const base = baseRef(cwd, config);
  return base ? (git(cwd, ["diff", "--name-only", `${base}...HEAD`]) ?? "").split("\n").filter(Boolean) : [];
};

export function changedFiles(cwd, config) {
  const files = new Set(committedFiles(cwd, config));
  for (const line of (git(cwd, ["status", "--porcelain", "--untracked-files=all"]) ?? "").split("\n")) {
    const f = line.slice(3).split(" -> ").pop();
    if (f) files.add(f.replace(/^"|"$/g, ""));
  }
  return [...files];
}

export function progressMissing(cwd, config) {
  const files = committedFiles(cwd, config);
  return files.some((f) => isCode(f, config)) && !files.includes(config.docs.progress);
}

export function untestedInBranch(cwd, config) {
  const base = baseRef(cwd, config);
  if (!base) return [];
  const files = committedFiles(cwd, config);
  const added = (git(cwd, ["diff", `${base}...HEAD`, "--", config.docs.progress]) ?? "").split("\n").filter((l) => l.startsWith("+")).join("\n");
  return untestedCode(files, added, config);
}

export function fingerprint(cwd) {
  const h = createHash("sha256");
  h.update(git(cwd, ["rev-parse", "HEAD"]) ?? "");
  h.update(git(cwd, ["diff", "HEAD"]) ?? "");
  for (const f of (git(cwd, ["ls-files", "--others", "--exclude-standard"]) ?? "").split("\n").sort()) {
    if (!f) continue;
    h.update(f);
    try {
      h.update(readFileSync(path.join(cwd, f)));
    } catch {
      /* gone: the name is enough */
    }
  }
  return h.digest("hex");
}

export function readText(file) {
  try {
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  } catch {
    return "";
  }
}

const deny = (reason) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } });

/** Entry point for run.mjs: hook name, Claude Code event, project root → answer or null. */
export function handle(name, event, root, loaded = loadConfig(root)) {
  const { config } = loaded;
  const input = event.tool_input ?? {};
  const cwd = event.cwd || root;
  if (name === "pre-bash") {
    const env = { branchOf, progressMissing: (c) => progressMissing(c, config), untestedCode: (c) => untestedInBranch(c, config) };
    const reason = decideBash(String(input.command ?? ""), cwd, env, config);
    return reason ? deny(reason) : null;
  }
  if (name === "pre-write") {
    const reason = decideWrite(event.tool_name, input, root, readText(path.join(root, config.docs.decisions)), config);
    return reason ? deny(reason) : null;
  }
  if (name === "post-write") {
    const doc = config.docs.placeholders ? readText(path.join(root, config.docs.placeholders)) : "";
    const note = placeholderReminder(event.tool_name, input, root, doc, config);
    return note ? { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: note } } : null;
  }
  if (name === "stop") {
    const cacheFile = path.join(root, ".claude/.gate-ok");
    const command = config.checks.join(" && ");
    const d = gateDecision({
      stopHookActive: Boolean(event.stop_hook_active),
      changed: changedFiles(root, config),
      fingerprint: fingerprint(root),
      cached: readText(cacheFile).trim(),
      command,
      config,
      run: () => {
        const r = spawnSync("bash", ["-c", command], { cwd: root, encoding: "utf8", timeout: 15 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
        return { ok: r.status === 0, output: `${r.stdout ?? ""}\n${r.stderr ?? ""}` };
      },
    });
    if (d.save) {
      try {
        writeFileSync(cacheFile, d.save + "\n");
      } catch {
        /* no .claude folder: just don't cache */
      }
    }
    return d.block ? { decision: "block", reason: d.reason } : null;
  }
  return null;
}
