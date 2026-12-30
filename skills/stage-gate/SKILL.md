---
name: stage-gate
description: Gates between pipeline phases and between roles. Use before handing work to the next role and before saying "done": checks each criterion with evidence and says where to send the work back.
---

# Stage gate

Check the gate of the current transition. Each item is yes or no with evidence (a file, a command and its output, a link). One "no" sends the work back to the role that did it, naming the item.

## Pipeline phases

| Transition | Gate |
| --- | --- |
| 1 Research → 2 Definition | who the user is and their problem are written down; the owner's decision is in the decisions doc |
| 2 Definition → 3 Architecture | the task, the metric and what is out of scope are written down; prices and dates are decisions or placeholders, never invented |
| 3 Architecture → 4 Build | a plan by file; data and migrations described; new decisions agreed with the owner |
| 4 Build → 5 Readiness | see "A build stage is done" below |
| 5 Readiness → 6 Launch | security, data handling and the main user path checked on the real environment |
| 6 Launch → 7 Growth | the cycle metric is chosen and recorded in the pipeline doc |

## A build stage is done when

- [ ] every command in `checks` of `.claude/pipeline.json` passes (the Stop hook runs the same);
- [ ] tests per "Tests" below: unit tests with negative cases, an end-to-end test for a changed user flow, a regression test for a bug;
- [ ] no invented numbers: unknown values are placeholders, listed in the placeholders doc if the project has one;
- [ ] protected data: no new fields beyond `protectedData` rules without an owner decision;
- [ ] the progress doc has the stage section: what changed, preview, "What to check";
- [ ] new decisions are in the decisions doc, agreed with the owner;
- [ ] anything the project's `CLAUDE.md` adds (languages, mobile, accessibility) is checked.

The owner accepts the stage after the preview, not the roles.

## Tests

Every stage that changes code brings new or changed tests. The push hook refuses a stage branch whose code changed with no test changed. The only exception is a line `No new tests: <reason>` in the stage section of the progress doc, which the owner sees.

| What changed | Tests |
| --- | --- |
| logic | unit: the happy path; negative: bad and empty input, no access, an external service failing; edge values |
| an API endpoint or handler | 200 on a valid request; 400 on a bad one; 401/403 without access or for someone else's data; a repeated request doesn't corrupt data |
| data schema or access rules | who can read and write what, including who must not |
| a user flow | end-to-end on the happy path and at least one negative path |
| a bug | a regression test that failed before the fix |
| only texts, styles, docs | no tests needed |

A test checks behaviour, not a copy of the code: what the user sees, what gets stored, what the API returns.
