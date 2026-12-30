# stage-pipeline

A Claude Code plugin for building a product in stages: one stage, one branch, one pull request, merged only when the owner says so.

It gives a project:

- **`/stage-pipeline:pipeline`**: a conductor skill that figures out the current stage, hands work to role subagents and runs it through gates;
- **six roles**: `pm`, `architect`, `developer`, `qa`, `marketer`, `analyst`;
- **skills** `stage-gate`, `handoff`, `release-checklist` and `setup`;
- **hooks** that turn the project's rules into guarantees on every tool call.

Everything project-specific lives in one file in the project: `.claude/pipeline.json`. The plugin itself stays the same for every repo.

## What the hooks enforce

| Hook | Refuses or reminds |
| --- | --- |
| before Bash | push or commit to a protected branch (every spelling: `HEAD:main`, `--all`, `git -C`, `bash -c`); `git add .env*`; pushing a stage branch whose code changed without the progress entry, or with no test changed |
| before Write/Edit | writing `.env` files; text that contains a secret (Anthropic, OpenAI, GitHub, Stripe, Supabase, Telegram, AWS keys, JWTs, private keys, `*_TOKEN=…`), reported by kind, never echoed; migrations that add a protected-data column without an owner decision |
| after Write/Edit | new `[PLACEHOLDERS]` not listed in the placeholders doc (opt-in) |
| Stop | finishing while `checks` are red; cached per working-tree state, skipped when only docs changed |

A broken or missing config never blocks work: the hooks fall back to safe defaults and print the problem to stderr.

## Install in a project

Commit this to the project's `.claude/settings.json` (the `setup` skill does it for you):

```json
{
  "extraKnownMarketplaces": {
    "anastasiia-kit": { "source": { "source": "github", "repo": "anastasyakalugina/stage-pipeline" } }
  },
  "enabledPlugins": { "stage-pipeline@anastasiia-kit": true }
}
```

Anyone who trusts the folder gets the plugin. Or by hand:

```
claude plugin marketplace add anastasyakalugina/stage-pipeline
claude plugin install stage-pipeline@anastasiia-kit --scope project
```

Then run `/stage-pipeline:setup` in the project.

### Copy into the project (Claude Code on the web)

Claude Code on the web may not install plugins from project settings. Copy the orchestrator into the project instead:

```
node scripts/vendor.mjs ../my-project
```

It writes the skills to `.claude/skills/` (so the command is `/pipeline`), the roles to `.claude/agents/`, the hooks and their tests to `.claude/hooks/stage-pipeline/`, wires the hooks into `.claude/settings.json` and removes the plugin entries there so nothing runs twice. Running it again updates the copy in place.

## `.claude/pipeline.json`

| Field | Default | Meaning |
| --- | --- | --- |
| `owner` | `"the owner"` | who accepts stages and says "merge stage N" |
| `language` | `"en"` | language for reports to the owner |
| `repo` | `null` | `owner/name` for `gh api` calls |
| `preview` | `null` | preview URL template, `{branch}` is replaced |
| `protectedBranches` | `["main", "master"]` | never pushed or committed to directly |
| `stageBranchPattern` | `"^stage-\\d+"` | branches the push checks apply to |
| `checks` | `[]` | shell commands that must pass before finishing; joined with `&&` |
| `docs.progress` / `decisions` / `pipeline` / `placeholders` | `docs/PROGRESS.md`, `docs/DECISIONS.md`, `docs/PIPELINE.md`, `null` | project docs the skills read and write |
| `code.paths` | `[]` (= any source file by extension) | regexes for code that needs tests |
| `code.tests` | JS/TS `.test`/`.spec`, Python `test_*.py`/`*_test.py` | regexes for test files |
| `code.ignore` | `\.md$`, `^docs/` | never counted as code |
| `requireTests` | `true` | refuse pushing code without tests (escape hatch: `No new tests: <reason>` in the progress entry) |
| `protectedData` | `[]` | rules for tables with data about real people, below |
| `placeholderPattern` | `null` | regex for placeholders like `[PRICE]`; enables the reminder |
| `needsApproval` | merge, deploys, prod migrations, messages to users, publishing, spending | what the orchestrator never does without the owner |

A `protectedData` rule:

```json
{ "table": "persons", "label": "relatives", "personalColumns": "(phone|email|address|health)", "migrations": "^supabase/.*\\.sql$", "reason": "Only family-tree basics are stored." }
```

`allowedColumns` makes a strict list (anything else is refused); `personalColumns` refuses only names matching the pattern, also in new tables that reference the protected one. A column is approved once the decisions doc names it in backticks.

## Develop

```
npm test                        # node:test, no dependencies
claude plugin validate .        # manifest, marketplace, skills, agents, hooks
claude --plugin-dir . -p "..."  # try it without installing
```

## License

MIT
