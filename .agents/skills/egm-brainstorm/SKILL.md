---
name: egm-brainstorm
description: Turn a half-formed idea into a stress-tested concept brief (EGM).
disable-model-invocation: true
---

Run the EGM `egm-brainstorm` skill.

## Dispatch

This workflow dispatches the seven brainstorm lenses as flat definition children: `egm-design`,
`egm-codebase-details`, `egm-zoom-out`, `egm-comprehension`, `egm-implementation-readiness`,
`egm-structural` and `egm-inventive-catalyst` (never `egm-style`). The dispatch shape and shared
rules are in `.agents/egm/ADAPTER.md`; the parent deduplicates and writes `concepts_brief.md`.

## Steps

1. Read `.agents/egm/ADAPTER.md` first: it is the durable-agents mapping for this bundle, and it
   overrides the upstream EGM text wherever they disagree.
2. Read `.agents/egm/skills/egm-brainstorm/SKILL.md` in full and follow it. Resolve every
   `agents/…`, `resources/…` and `docs/…` path it names against `.agents/egm`, not against
   this skill's directory.
3. The text after `/egm-brainstorm` in the user's message is this skill's argument; treat it as the
   input EGM calls for.
