#!/usr/bin/env node
// stage-pipeline hook runner: node run.mjs <pre-bash | pre-write | post-write | stop>
// Claude Code sends the event as JSON on stdin; the answer is printed as JSON on stdout.
// A broken hook or config never blocks work: problems go to stderr.
import { loadConfig } from "./config.mjs";
import { handle } from "./lib.mjs";

const name = process.argv[2] ?? "";
let raw = "";
for await (const chunk of process.stdin) raw += chunk;

try {
  const event = raw.trim() ? JSON.parse(raw) : {};
  const root = process.env.CLAUDE_PROJECT_DIR || event.cwd || process.cwd();
  const loaded = loadConfig(root);
  for (const e of loaded.errors) process.stderr.write(`stage-pipeline: ${e} (using defaults)\n`);
  const out = handle(name, event, root, loaded);
  if (out) process.stdout.write(JSON.stringify(out));
} catch (err) {
  process.stderr.write(`stage-pipeline hook ${name}: ${err instanceof Error ? err.message : String(err)}\n`);
}
