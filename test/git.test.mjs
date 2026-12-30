// Integration: the push checks against a real git repo with an origin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { handle } from "../hooks/lib.mjs";

const sh = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function repo() {
  const base = mkdtempSync(path.join(tmpdir(), "sp-git-"));
  const origin = path.join(base, "origin.git");
  const work = path.join(base, "work");
  sh(base, "init", "-q", "--bare", "-b", "main", origin);
  sh(base, "clone", "-q", origin, work);
  sh(work, "config", "user.email", "t@example.com");
  sh(work, "config", "user.name", "t");
  mkdirSync(path.join(work, ".claude"));
  writeFileSync(path.join(work, ".claude/pipeline.json"), JSON.stringify({ protectedBranches: ["main"], code: { paths: ["^src/"] } }));
  sh(work, "add", ".");
  sh(work, "commit", "-q", "-m", "init");
  sh(work, "push", "-q", "origin", "main");
  sh(work, "switch", "-q", "-c", "stage-2-thing");
  return work;
}

const push = (work) => handle("pre-bash", { tool_input: { command: "git push -u origin stage-2-thing" }, cwd: work }, work);
const reason = (out) => out?.hookSpecificOutput?.permissionDecisionReason ?? "";

test("stage push: code without progress entry, then without tests, then fine", () => {
  const work = repo();
  mkdirSync(path.join(work, "src"));
  writeFileSync(path.join(work, "src/node.py"), "x = 1\n");
  sh(work, "add", ".");
  sh(work, "commit", "-q", "-m", "code");
  assert.match(reason(push(work)), /PROGRESS\.md is not updated/);

  mkdirSync(path.join(work, "docs"));
  writeFileSync(path.join(work, "docs/PROGRESS.md"), "## Stage 2\n");
  sh(work, "add", ".");
  sh(work, "commit", "-q", "-m", "progress");
  assert.match(reason(push(work)), /without a single new or changed test: src\/node\.py/);

  mkdirSync(path.join(work, "tests"));
  writeFileSync(path.join(work, "tests/test_node.py"), "def test_x():\n    assert True\n");
  sh(work, "add", ".");
  sh(work, "commit", "-q", "-m", "tests");
  assert.equal(push(work), null);
});

test("stage push: docs-only branch needs nothing", () => {
  const work = repo();
  writeFileSync(path.join(work, "README.md"), "hi\n");
  sh(work, "add", ".");
  sh(work, "commit", "-q", "-m", "docs");
  assert.equal(push(work), null);
});

test("stage push: the no-tests note in the progress entry is accepted", () => {
  const work = repo();
  mkdirSync(path.join(work, "src"));
  mkdirSync(path.join(work, "docs"));
  writeFileSync(path.join(work, "src/config.py"), "DEBUG = False\n");
  writeFileSync(path.join(work, "docs/PROGRESS.md"), "## Stage 2\n\nNo new tests: a constant only.\n");
  sh(work, "add", ".");
  sh(work, "commit", "-q", "-m", "const");
  assert.equal(push(work), null);
});
