#!/usr/bin/env node
// Copy stage-pipeline into a project's own .claude folder, so it works where plugins
// aren't installed (Claude Code on the web). Usage: node scripts/vendor.mjs <project-dir>
// Skills become /pipeline, /stage-gate, /handoff, /release-checklist; hooks are wired in
// .claude/settings.json; the plugin entries there are removed so hooks don't run twice.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.resolve(process.argv[2] ?? "");
if (!process.argv[2] || !existsSync(path.join(target, ".git"))) {
  console.error("usage: node scripts/vendor.mjs <project-dir with .git>");
  process.exit(1);
}
const version = JSON.parse(readFileSync(path.join(root, ".claude-plugin/plugin.json"), "utf8")).version;
const dot = path.join(target, ".claude");
const stamp = `<!-- vendored from stage-pipeline ${version}; update with: node scripts/vendor.mjs <project> -->\n`;
const local = (text) => text.replaceAll("/stage-pipeline:pipeline", "/pipeline").replaceAll("/stage-pipeline:setup", "the stage-pipeline setup skill");

for (const skill of ["pipeline", "stage-gate", "handoff", "release-checklist"]) {
  const src = readFileSync(path.join(root, "skills", skill, "SKILL.md"), "utf8");
  const end = src.indexOf("\n---\n", 4) + 5;
  mkdirSync(path.join(dot, "skills", skill), { recursive: true });
  writeFileSync(path.join(dot, "skills", skill, "SKILL.md"), src.slice(0, end) + "\n" + stamp + local(src.slice(end)));
}
mkdirSync(path.join(dot, "agents"), { recursive: true });
for (const f of readdirSync(path.join(root, "agents"))) {
  writeFileSync(path.join(dot, "agents", f), local(readFileSync(path.join(root, "agents", f), "utf8")));
}
const hooksDir = path.join(dot, "hooks", "stage-pipeline");
mkdirSync(hooksDir, { recursive: true });
for (const f of ["config.mjs", "lib.mjs", "run.mjs"]) cpSync(path.join(root, "hooks", f), path.join(hooksDir, f));
for (const f of ["hooks.test.mjs", "git.test.mjs"]) {
  writeFileSync(path.join(hooksDir, f), readFileSync(path.join(root, "test", f), "utf8").replaceAll("../hooks/", "./"));
}

const settingsFile = path.join(dot, "settings.json");
const settings = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, "utf8")) : {};
if (settings.enabledPlugins) delete settings.enabledPlugins["stage-pipeline@anastasiia-kit"];
if (settings.enabledPlugins && !Object.keys(settings.enabledPlugins).length) delete settings.enabledPlugins;
if (settings.extraKnownMarketplaces) delete settings.extraKnownMarketplaces["anastasiia-kit"];
if (settings.extraKnownMarketplaces && !Object.keys(settings.extraKnownMarketplaces).length) delete settings.extraKnownMarketplaces;
const cmd = (name) => ({ type: "command", command: `node "$CLAUDE_PROJECT_DIR/.claude/hooks/stage-pipeline/run.mjs" ${name}`, timeout: name === "stop" ? 1200 : 30 });
const mine = (h, name) => JSON.stringify(h).includes(`hooks/stage-pipeline/run.mjs\\" ${name}`);
const add = (event, matcher, name) => {
  settings.hooks ??= {};
  const list = (settings.hooks[event] ?? []).filter((h) => !mine(h, name));
  list.push(matcher ? { matcher, hooks: [cmd(name)] } : { hooks: [cmd(name)] });
  settings.hooks[event] = list;
};
add("PreToolUse", "Bash", "pre-bash");
add("PreToolUse", "Write|Edit|MultiEdit", "pre-write");
add("PostToolUse", "Write|Edit|MultiEdit", "post-write");
add("Stop", null, "stop");
writeFileSync(settingsFile, JSON.stringify(settings, null, 2) + "\n");
console.log(`stage-pipeline ${version} vendored into ${target}/.claude`);
