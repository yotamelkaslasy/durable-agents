---
name: egm-bootstrap
description: Write READMEs across a codebase, bottom-up, to give agents project context (EGM).
disable-model-invocation: true
---

Run the EGM `egm-bootstrap` skill.

## Dispatch

`/egm-bootstrap` is unsupported on this host: its worker flow needs a runtime-registered
`goldfish-explorer` and workers that write and spawn, while a definition child is read-only and
the general-subagent fallback is forbidden. Do not run it; `.agents/egm/ADAPTER.md` records why,
and [issue EGM-3](https://github.com/yotamelkaslasy/durable-agents/issues) owns the runtime-definition decision.

## Steps

1. Read `.agents/egm/ADAPTER.md` first: it is the durable-agents mapping for this bundle, and it
   overrides the upstream EGM text wherever they disagree.
2. Do not read or run `.agents/egm/skills/egm-bootstrap/SKILL.md`: `/egm-bootstrap` is unsupported
   here for the reason its Dispatch section states.
3. Tell the user `/egm-bootstrap` is unsupported on this host and point at [issue EGM-3](https://github.com/yotamelkaslasy/durable-agents/issues).
