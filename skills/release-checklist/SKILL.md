---
name: release-checklist
description: Finish a build stage: checks, progress entry, decisions, placeholders, commit, push after the owner's yes, pull request, and merging only on "merge stage N". Use at the end of every stage-N branch.
---

# Release checklist

Settings come from `.claude/pipeline.json`: `checks`, `docs`, `repo`, `preview`, `owner`, `protectedBranches` (the first one is the base, usually `main`).

1. **Checks.** Run every command in `checks`. Red means fix it, never work around it.
2. **Progress doc.** Append the stage section, matching earlier ones:

   ```
   ## Stage N — <what was done, short> · in review

   - [x] each change, one line, plain words
   - [ ] what is left or waits for the owner

   Preview: <from `preview` with the branch name, if the project has previews>

   What to check: 2–5 items from qa: where to open and what should happen.
   ```

   The status stays "in review" until the owner accepts it. If the stage has no tests for code changes, a line `No new tests: <reason>`.
3. **Decisions.** New decisions as a row at the end of the decisions table, only ones the owner agreed.
4. **Placeholders.** If the project has a placeholders doc: new ones as rows; closed ones marked.
5. **Commit** on the stage branch: `Stage N: <what was done>`.
6. **Push.** Ask the owner: "Push stage-N-… to GitHub?" After yes: `git push -u origin stage-N-…`. The hook refuses a push without the progress entry, without tests for code, or to a protected branch.
7. **Pull request** right after the push; it doesn't change production:

   ```
   gh api repos/<repo>/pulls -f title='Stage N: <what>' -f head='stage-N-…' -f base='<base>' -f body="$(the stage section)"
   ```

   If the branch was cut from another unmerged stage branch, use that branch as `base`, and after it merges retarget: `gh api -X PATCH repos/<repo>/pulls/<number> -f base=<base>`.
8. **Report** to the owner: what was done, the PR link, the preview, what to check.
9. **Merging = shipping.** Only after the owner's explicit "merge stage N". Then, in order:
   - CI on the last commit is green: `gh api repos/<repo>/commits/<sha>/check-runs`, every `conclusion: success`. Red or still running: don't merge, tell the owner. No checks at all while the PR changes code: don't merge, find out why;
   - review comments (if any): blockers fixed, or the owner decided to keep them;
   - on the stage branch, a commit `PROGRESS: stage N accepted <date>`, pushed; never commit to the protected branch directly;
   - `gh api -X PUT repos/<repo>/pulls/<number>/merge -f merge_method=merge`;
   - a few minutes later, check that production works and tell the owner.

   The owner's consent covers one merge of one stage. A yes to pushing or to a PR is not a yes to merging.
