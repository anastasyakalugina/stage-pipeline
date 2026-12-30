import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULTS, loadConfig, validateConfig } from "../hooks/config.mjs";
import {
  decideBash,
  decideWrite,
  findSecret,
  gateDecision,
  isCode,
  missingPlaceholders,
  placeholderReminder,
  protectedDataViolations,
  splitCommands,
  untestedCode,
} from "../hooks/lib.mjs";

const cfg = (extra = {}) => ({ ...structuredClone(DEFAULTS), ...extra });
const env = (branch = "stage-3-x", over = {}) => ({ branchOf: () => branch, progressMissing: () => false, untestedCode: () => [], ...over });

// ---------- config ----------

test("config: missing file gives defaults and is not an error", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sp-"));
  const r = loadConfig(dir);
  assert.equal(r.found, false);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.config.protectedBranches, ["main", "master"]);
});

test("config: values merge over defaults, nested docs keep the rest", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sp-"));
  mkdirSync(path.join(dir, ".claude"));
  writeFileSync(path.join(dir, ".claude/pipeline.json"), JSON.stringify({ protectedBranches: ["main"], docs: { progress: "PROGRESS.md" } }));
  const { config, errors } = loadConfig(dir);
  assert.deepEqual(errors, []);
  assert.deepEqual(config.protectedBranches, ["main"]);
  assert.equal(config.docs.progress, "PROGRESS.md");
  assert.equal(config.docs.decisions, "docs/DECISIONS.md");
});

test("config: broken JSON or bad regex is reported and defaults are used", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sp-"));
  mkdirSync(path.join(dir, ".claude"));
  writeFileSync(path.join(dir, ".claude/pipeline.json"), "{ nope");
  assert.match(loadConfig(dir).errors[0], /not valid JSON/);
  assert.match(validateConfig({ code: { tests: ["("] } })[0], /invalid regular expression/);
  assert.match(validateConfig({ checks: "npm test" })[0], /list of shell commands/);
  assert.match(validateConfig({ protectedData: [{}] })[0], /table is required/);
});

// ---------- shell parsing ----------

test("splitCommands: operators, quotes and redirects", () => {
  assert.deepEqual(splitCommands("git add . && git commit -m 'a && b' > /dev/null"), [
    ["git", "add", "."],
    ["git", "commit", "-m", "a && b"],
  ]);
  assert.deepEqual(splitCommands('echo "x;y"; ls'), [["echo", "x;y"], ["ls"]]);
});

// ---------- bash decisions ----------

test("push to a protected branch is refused in every spelling", () => {
  const c = cfg();
  for (const cmd of ["git push origin main", "git push origin HEAD:main", "git push origin +stage-1:refs/heads/master", "git push --all", "git -C sub push origin main", "bash -c 'git push origin main'"]) {
    assert.match(decideBash(cmd, "/r", env(), c) ?? "", /not allowed/, cmd);
  }
});

test("bare push from main is refused, from a stage branch allowed", () => {
  const c = cfg();
  assert.ok(decideBash("git push", "/r", env("main"), c));
  assert.equal(decideBash("git push -u origin stage-3-x", "/r", env(), c), null);
});

test("custom protected branches come from the config", () => {
  const c = cfg({ protectedBranches: ["production"] });
  assert.ok(decideBash("git push origin production", "/r", env(), c));
  assert.equal(decideBash("git push origin main", "/r", env(), c), null);
});

test("commit and merge on a protected branch are refused", () => {
  assert.match(decideBash("git commit -m x", "/r", env("main"), cfg()) ?? "", /one stage, one branch/);
  assert.match(decideBash("git merge stage-2", "/r", env("main"), cfg()) ?? "", /one stage, one branch/);
  assert.equal(decideBash("git commit -m x", "/r", env("stage-2-a"), cfg()), null);
});

test("push of a stage branch without the progress entry is refused", () => {
  const r = decideBash("git push origin stage-3-x", "/r", env("stage-3-x", { progressMissing: () => true }), cfg({ docs: { ...DEFAULTS.docs, progress: "PROGRESS.md" } }));
  assert.match(r ?? "", /PROGRESS\.md is not updated/);
});

test("push of code without tests is refused unless requireTests is off", () => {
  const e = env("stage-3-x", { untestedCode: () => ["src/a.py"] });
  assert.match(decideBash("git push", "/r", e, cfg()) ?? "", /without a single new or changed test: src\/a\.py/);
  assert.equal(decideBash("git push", "/r", e, cfg({ requireTests: false })), null);
});

test("checks before push run only on stage branches", () => {
  const e = env("feature/x", { progressMissing: () => true, untestedCode: () => ["a.js"] });
  assert.equal(decideBash("git push origin feature/x", "/r", e, cfg()), null);
});

test("git add .env is refused, .env.example is fine", () => {
  assert.ok(decideBash("git add .env.local", "/r", env(), cfg()));
  assert.equal(decideBash("git add .env.example", "/r", env(), cfg()), null);
});

// ---------- writes ----------

test("secrets are detected by kind, never echoed", () => {
  assert.equal(findSecret("const k = 'sk-ant-api03-" + "a".repeat(30) + "'"), "an Anthropic key");
  assert.equal(findSecret("TELEGRAM_BOT_TOKEN=123456789:" + "A".repeat(35)), "a Telegram bot token");
  assert.equal(findSecret("SUPABASE_SECRET_KEY=sb_secret_abcdefghijk"), "a Supabase secret key");
  assert.equal(findSecret("API_KEY=\n"), null);
  assert.equal(findSecret("process.env.SUPABASE_SECRET_KEY"), null);
});

test("decideWrite refuses .env files and secrets", () => {
  assert.match(decideWrite("Write", { file_path: "/r/.env", content: "" }, "/r", "", cfg()) ?? "", /\.env files/);
  const r = decideWrite("Edit", { file_path: "/r/api/x.js", new_string: "const t='ghp_" + "b".repeat(36) + "'" }, "/r", "", cfg());
  assert.match(r ?? "", /a GitHub token/);
  assert.doesNotMatch(r ?? "", /ghp_/);
});

const personRule = { table: "persons", label: "relatives", personalColumns: "(phone|email|address|birth|death|health|diagnos|passport|religio|ethnic)", reason: "Only family-tree basics are stored." };
const childRule = { table: "children", allowedColumns: ["family_id", "name", "age", "avatar"] };

test("protected data: allow-list rule blocks any new column", () => {
  assert.deepEqual(protectedDataViolations("alter table children add column school text;", "", childRule), ["school"]);
  assert.deepEqual(protectedDataViolations("alter table children add column age int;", "", childRule), []);
  assert.deepEqual(protectedDataViolations("alter table children add column school text;", "| `school` | approved |", childRule), []);
});

test("protected data: pattern rule blocks personal columns only", () => {
  assert.deepEqual(protectedDataViolations("alter table public.persons add column phone text, add column nickname text;", "", personRule), ["phone"]);
  assert.deepEqual(protectedDataViolations("create table persons (id uuid primary key, full_name text, birth_date date);", "", personRule), ["birth_date"]);
  assert.deepEqual(protectedDataViolations("create table notes (id uuid, person_id uuid references persons(id), health_notes text);", "", personRule), ["health_notes"]);
  assert.deepEqual(protectedDataViolations("-- add column phone\nselect 1;", "", personRule), []);
});

test("decideWrite applies protected-data rules only to migration files", () => {
  const c = cfg({ protectedData: [{ ...personRule, migrations: "^supabase/.*\\.sql$" }] });
  const sql = "alter table persons add column email text;";
  assert.match(decideWrite("Write", { file_path: "/r/supabase/m1.sql", content: sql }, "/r", "", c) ?? "", /relatives: email/);
  assert.equal(decideWrite("Write", { file_path: "/r/docs/notes.sql", content: sql }, "/r", "", c), null);
});

// ---------- placeholders ----------

test("placeholders: off by default, on with a pattern", () => {
  const input = { file_path: "/r/a.md", content: "Price [PRICE] on [DATE]" };
  assert.equal(placeholderReminder("Write", input, "/r", "", cfg()), null);
  const c = cfg({ placeholderPattern: "\\[([A-Z][A-Z _]+)\\]", docs: { ...DEFAULTS.docs, placeholders: "docs/PLACEHOLDERS.md" } });
  assert.match(placeholderReminder("Write", input, "/r", "[DATE] — launch", c) ?? "", /\[PRICE\]/);
  assert.deepEqual(missingPlaceholders("[PRICE] [DATE]", "[PRICE] [DATE]", "\\[([A-Z][A-Z _]+)\\]"), []);
});

// ---------- code, tests, gate ----------

test("isCode: default by extension, or by configured paths", () => {
  assert.equal(isCode("api/answer.js", cfg()), true);
  assert.equal(isCode("README.md", cfg()), false);
  const c = cfg({ code: { ...DEFAULTS.code, paths: ["^src/"] } });
  assert.equal(isCode("src/bench/node.py", c), true);
  assert.equal(isCode("scripts/tool.py", c), false);
  assert.equal(isCode("tests/test_node.py", c), true);
});

test("untestedCode: code with no test, a test, or the no-tests note", () => {
  const c = cfg();
  assert.deepEqual(untestedCode(["src/a.py"], "", c), ["src/a.py"]);
  assert.deepEqual(untestedCode(["src/a.py", "tests/test_a.py"], "", c), []);
  assert.deepEqual(untestedCode(["src/a.py"], "+No new tests: config only", c), []);
  assert.deepEqual(untestedCode(["docs/x.md"], "", c), []);
});

test("gate: runs checks once per state, blocks on failure, skips docs-only", () => {
  const base = { stopHookActive: false, command: "npm test", config: cfg(), fingerprint: "f1", cached: "" };
  let runs = 0;
  const ok = () => (runs++, { ok: true, output: "" });
  assert.deepEqual(gateDecision({ ...base, changed: ["README.md"], run: ok }), {});
  assert.deepEqual(gateDecision({ ...base, changed: ["a.js"], run: ok }), { save: "f1" });
  assert.deepEqual(gateDecision({ ...base, changed: ["a.js"], cached: "f1", run: ok }), {});
  assert.equal(runs, 1);
  const bad = gateDecision({ ...base, changed: ["a.js"], run: () => ({ ok: false, output: "1 failed" }) });
  assert.equal(bad.block, true);
  assert.match(bad.reason, /1 failed/);
  assert.deepEqual(gateDecision({ ...base, command: "", changed: ["a.js"], run: ok }), {});
  assert.deepEqual(gateDecision({ ...base, stopHookActive: true, changed: ["a.js"], run: ok }), {});
});
