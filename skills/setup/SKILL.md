---
name: setup
description: Connect a project to stage-pipeline. Use when the owner asks to add the orchestrator to a repository, or when /stage-pipeline:pipeline finds no .claude/pipeline.json. Inspects the repo, writes the settings file and the starting docs, on a stage branch.
---

# Setup

Goal: one stage branch that makes the project ready for `/stage-pipeline:pipeline`.

1. **Look first.** Read the README, the package or build files (`package.json`, `pyproject.toml`, `setup.cfg`, `Makefile`, `CMakeLists.txt`), the CI workflows, the test folders, `CLAUDE.md` if present, and the existing docs. Note: language and stack, how tests run, what CI runs, where real people's data lives (migrations, schemas), which secrets the code reads from the environment.
2. **Ask only what you can't find**, in one go: the owner's name and the language for replies, the protected branches if not obvious, what needs the owner's approval beyond the defaults, which data is protected.
3. **Write `.claude/pipeline.json`** (see `templates/pipeline.example.json` in the plugin and the README's field table):
   - `checks`: commands that already work here. Run each one now. If the project has no tests yet, put the smallest real check (a syntax check, a linter, a first test file) and say so; never put a command that fails;
   - `code.paths` and `code.tests`: regexes matching this repo's layout;
   - `protectedData`: one rule per table with data about real people; `allowedColumns` for a strict list, `personalColumns` for a pattern of sensitive names;
   - `docs`: reuse existing progress or changelog docs instead of creating new ones.
4. **Docs.** Create only what is missing: the progress doc (a "Now" line and "Stage 1 — connect stage-pipeline · in review"), the decisions doc (a table `| date | decision | why |` with the row "connected stage-pipeline"), the pipeline doc (current phase, open questions).
5. **`.claude/settings.json`**: merge in, keeping what is there:

   ```json
   {
     "extraKnownMarketplaces": { "anastasiia-kit": { "source": { "source": "github", "repo": "anastasyakalugina/stage-pipeline" } } },
     "enabledPlugins": { "stage-pipeline@anastasiia-kit": true },
     "permissions": {
       "ask": ["Bash(git push:*)", "Bash(gh pr merge:*)", "Bash(gh api -X PUT:*)", "Bash(gh api -X PATCH:*)", "Bash(gh api -X DELETE:*)"],
       "deny": ["Read(./.env)", "Read(./.env.*)", "Bash(git push --force:*)", "Bash(git push -f:*)"]
     }
   }
   ```

6. **`CLAUDE.md`**: add a short "Orchestrator" section: what the orchestrator may do alone (read, write code and docs on a stage branch, push the branch after a yes, open a PR) and what only with the owner (everything in `needsApproval`). Keep the project's existing rules.
7. Finish with the `release-checklist` skill as stage 1. Add `.claude/.gate-ok` to `.gitignore`.
