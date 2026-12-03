---
name: egm-review
description: Review a design document with fresh-context Goldfish reviewers (EGM).
disable-model-invocation: true
---

Run the EGM `egm-review` skill.

## Dispatch

This workflow dispatches the reviewer personas as definition children; the parent writes every
report. The dispatch contract, the stage → reviewer → standard map and the artifact rules are
owned by `.agents/egm/ADAPTER.md`; read them before the first dispatch.

## Steps

1. Read `.agents/egm/ADAPTER.md` first: it is the durable-agents mapping for this bundle, and it
   overrides the upstream EGM text wherever they disagree.
2. Read `.agents/egm/skills/egm-review/SKILL.md` in full and follow it. Resolve every
   `agents/…`, `resources/…` and `docs/…` path it names against `.agents/egm`, not against
   this skill's directory.
3. The text after `/egm-review` in the user's message is this skill's argument; treat it as the
   input EGM calls for.
