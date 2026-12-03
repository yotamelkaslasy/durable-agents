---
name: egm-review-loop
description: Run a configured group of reviewers against one document (EGM).
disable-model-invocation: true
---

Run the EGM `egm-review-loop` skill.

## Dispatch

This workflow is an upstream working mode, not the design gate: it dispatches the configured
reviewer set per round as flat definition children. The dispatch contract and the loop's artifact
behavior are owned by `.agents/egm/ADAPTER.md`; read it before the first round.

## Steps

1. Read `.agents/egm/ADAPTER.md` first: it is the durable-agents mapping for this bundle, and it
   overrides the upstream EGM text wherever they disagree.
2. Read `.agents/egm/skills/egm-review-loop/SKILL.md` in full and follow it. Resolve every
   `agents/…`, `resources/…` and `docs/…` path it names against `.agents/egm`, not against
   this skill's directory.
3. The text after `/egm-review-loop` in the user's message is this skill's argument; treat it as the
   input EGM calls for.
