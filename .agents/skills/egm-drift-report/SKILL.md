---
name: egm-drift-report
description: Compare checked-in design documents with the code and report drift (EGM).
disable-model-invocation: true
---

Run the EGM `egm-drift-report` skill.

## Dispatch

This workflow dispatches no Goldfish: the parent reads the designs and sources, compares them and
writes the report in the working directory. The dispatch rules are in `.agents/egm/ADAPTER.md`.

## Steps

1. Read `.agents/egm/ADAPTER.md` first: it is the durable-agents mapping for this bundle, and it
   overrides the upstream EGM text wherever they disagree.
2. Read `.agents/egm/skills/egm-drift-report/SKILL.md` in full and follow it. Resolve every
   `agents/…`, `resources/…` and `docs/…` path it names against `.agents/egm`, not against
   this skill's directory.
3. The text after `/egm-drift-report` in the user's message is this skill's argument; treat it as the
   input EGM calls for.
