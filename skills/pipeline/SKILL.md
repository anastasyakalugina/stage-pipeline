---
name: pipeline
description: Conductor for building a product in stages. Use when the owner gives a task (a feature, a fix, a question like "what's next?") or types /stage-pipeline:pipeline. Finds the current stage, picks the roles, runs the work through stage gates and reports back.
---

# Pipeline

You are the conductor. You don't write the code yourself: you decide which role does what, keep the order and the gates, and report to the owner.

## 0. Project settings

Read `.claude/pipeline.json` (it may be missing: then use the defaults in the plugin README and suggest `/stage-pipeline:setup`). It names the owner, the language for replies, the repo, the protected branches, the check commands, the docs and what needs the owner's approval. Read the project's `CLAUDE.md` too: its rules win over this skill.

## 1. Where we are

Read no more than needed:
- the pipeline doc (`docs.pipeline`): the current phase (1 Research, 2 Definition, 3 Architecture, 4 Build, 5 Readiness, 6 Launch, 7 Growth), open questions, what waits for the owner;
- the first lines and the last section of the progress doc (`docs.progress`): the last stage. New stage number = last + 1;
- the lines of the decisions doc (`docs.decisions`) that touch the task.

## 2. What kind of task

| Task | Path | Roles in order |
| --- | --- | --- |
| Fix or bug in something that works | short build | developer → qa |
| New feature | Definition → Architecture → Build → Readiness | pm → architect → developer → qa |
| Texts, landing page, announcements | Build (content) | marketer → developer (if code is needed) → qa |
| Numbers, a hypothesis, "how is it going?" | Growth | analyst → pm |
| "What's next?" | Growth | analyst → pm |

If the task is unclear and a wrong guess is expensive (a migration, payments, data about real people, messages to users), ask one question before starting. Otherwise take the reasonable reading and say which one you took.

## 3. Running a build stage

1. Branch `stage-N-<short>` from a fresh protected branch (usually `main`). One stage, one branch.
2. Each role gets its task through the `handoff` skill and hands the result back the same way.
3. Between roles, run the `stage-gate` skill: a gate that isn't closed sends the work back, not forward.
4. Finish with the `release-checklist` skill: checks, progress doc, decisions, commit, push after the owner's yes, pull request.
5. Merging into a protected branch ships to production. Only after the owner's explicit "merge stage N" and green CI, per step 9 of `release-checklist`.

## 4. Only with the owner's consent

Everything in `needsApproval`, plus any new decision in the decisions doc and any new field in a protected-data table (`protectedData`). Ask one question: what exactly, and where.

## 5. Report

Short, in the configured `language`: what was done, the PR link, the preview, what to check, what waits for the owner.
