// Project settings for stage-pipeline: everything project-specific lives in .claude/pipeline.json.
// Missing file or missing keys fall back to safe defaults, so the plugin never blocks a project it doesn't know.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const CONFIG_FILE = ".claude/pipeline.json";

export const DEFAULTS = Object.freeze({
  owner: "the owner",
  language: "en",
  repo: null,
  preview: null,
  needsApproval: ["merging into a protected branch", "production deploys", "migrations on the production database", "messages to real users", "publishing", "spending money"],
  protectedBranches: ["main", "master"],
  stageBranchPattern: "^stage-\\d+",
  checks: [],
  docs: { progress: "docs/PROGRESS.md", decisions: "docs/DECISIONS.md", pipeline: "docs/PIPELINE.md", placeholders: null },
  code: { paths: [], tests: ["\\.test\\.[cm]?[jt]sx?$", "\\.spec\\.[cm]?[jt]sx?$", "(^|/)test_[^/]+\\.py$", "_test\\.py$"], ignore: ["\\.md$", "^docs/"] },
  requireTests: true,
  protectedData: [],
  placeholderPattern: null,
});

function merge(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra ?? {})) {
    out[k] = v && typeof v === "object" && !Array.isArray(v) && base[k] && typeof base[k] === "object" && !Array.isArray(base[k]) ? merge(base[k], v) : v;
  }
  return out;
}

/** Problems that make a config unusable; an empty list means it is fine. */
export function validateConfig(raw) {
  const errors = [];
  const isStrArr = (v) => Array.isArray(v) && v.every((s) => typeof s === "string");
  if (raw.protectedBranches !== undefined && !isStrArr(raw.protectedBranches)) errors.push("protectedBranches must be a list of branch names");
  if (raw.checks !== undefined && !isStrArr(raw.checks)) errors.push("checks must be a list of shell commands");
  for (const key of ["paths", "tests", "ignore"]) {
    const list = raw.code?.[key];
    if (list === undefined) continue;
    if (!isStrArr(list)) errors.push(`code.${key} must be a list of regular expressions`);
    else for (const re of list) try { new RegExp(re); } catch { errors.push(`code.${key}: invalid regular expression ${re}`); }
  }
  for (const [i, rule] of (raw.protectedData ?? []).entries()) {
    if (!rule || typeof rule.table !== "string") errors.push(`protectedData[${i}].table is required`);
    if (rule && rule.allowedColumns !== undefined && !isStrArr(rule.allowedColumns)) errors.push(`protectedData[${i}].allowedColumns must be a list`);
  }
  return errors;
}

export function loadConfig(root) {
  const file = path.join(root, CONFIG_FILE);
  if (!existsSync(file)) return { config: merge(DEFAULTS, {}), found: false, errors: [] };
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    return { config: merge(DEFAULTS, {}), found: true, errors: [`${CONFIG_FILE} is not valid JSON: ${err instanceof Error ? err.message : err}`] };
  }
  const errors = validateConfig(raw);
  return { config: merge(DEFAULTS, errors.length ? {} : raw), found: true, errors };
}

export const regexes = (list) => (list ?? []).map((s) => new RegExp(s));
