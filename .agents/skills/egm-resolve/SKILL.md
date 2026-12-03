---
name: egm-resolve
description: Work through Goldfish review findings and agree on the fixes (EGM).
disable-model-invocation: true
---

Run the EGM `egm-resolve` skill.

## Dispatch

This workflow dispatches no Goldfish: it runs in the parent context. `.agents/egm/ADAPTER.md` owns
the artifact contract; read it before writing anything.

## Steps

1. Read `.agents/egm/ADAPTER.md` first: it is the durable-agents mapping for this bundle, and it
   overrides the upstream EGM text wherever they disagree.
2. Read `.agents/egm/skills/egm-resolve/SKILL.md` in full and follow it. Resolve every
   `agents/…`, `resources/…` and `docs/…` path it names against `.agents/egm`, not against
   this skill's directory.
3. The text after `/egm-resolve` in the user's message is this skill's argument; treat it as the
   input EGM calls for.
