---
name: handoff
description: Hand work from one role to another (pm, architect, developer, qa, marketer, analyst). Use whenever a role passes a task or a result on, so the next one doesn't have to reread everything.
---

# Handoff

The next role starts from zero and sees only this text. Write it so that it is enough.

```
## Handoff: <from role> → <to role> · stage <N>

Task: one sentence, what has to come out.
Context: decisions and docs to rely on (file and line, or the decision's date).
Done: what is ready, which files were touched.
To do: steps in order.
Done when: checkable criteria (a command, a preview page, what is visible).
Not allowed: limits for this task (protected data, secrets, production, texts without approval).
Open questions: what we don't know, and who decides (usually the owner).
```

Rules:
- a fact without a source gets the mark `[assumption]`;
- don't retell documents, link to them;
- a bug report: steps, expected, actual, where (URL, device, version);
- a handoff to the owner: no internal terms, only what is needed from them and where to look.
