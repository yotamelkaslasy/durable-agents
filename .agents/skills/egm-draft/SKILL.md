---
name: egm-draft
description: Draft a design document section by section from a brief or notes (EGM).
disable-model-invocation: true
---

Run the EGM `egm-draft` skill.

## Dispatch

This workflow dispatches no Goldfish: the parent drafts and writes the document.
`docs/designs/README.md` owns the repository design-record format; read it before drafting.

## Steps

1. Read `.agents/egm/ADAPTER.md` first: it is the durable-agents mapping for this bundle, and it
   overrides the upstream EGM text wherever they disagree.
2. Read `.agents/egm/skills/egm-draft/SKILL.md` in full and follow it. Resolve every
   `agents/…`, `resources/…` and `docs/…` path it names against `.agents/egm`, not against
   this skill's directory.
3. The text after `/egm-draft` in the user's message is this skill's argument; treat it as the
   input EGM calls for.
