# scripts/egm

## Overview

The vendored Elephant-Goldfish Model bundle updater and the committed local model policy that feeds
it. `update-bundle.sh` re-vendors the upstream EGM runtime tree into the repository's committed
bundle, regenerates the local agent definitions from the pinned upstream persona frontmatter plus
`model-assignments.json` and the independent strict `reviewer-personas.txt` policy, and writes the digest manifest `verify-egm` compares the tree against; the
repository's own adapter files are out of scope. An update is a reviewed commit, not part of
`pnpm verify`. Generation is a private staging step of the updater: there is no public generator
command, source-URL option or runtime mapping lookup.

## Interface

- Usage: `scripts/egm/update-bundle.sh [ref]`; `ref` is an upstream branch, tag or commit and defaults
  to upstream `HEAD`. For a local model-policy change only, run it with the commit recorded in
  [UPSTREAM.md](../../.agents/egm/UPSTREAM.md) rather than upstream `HEAD`; that still fetches
  upstream and rewrites provenance, so review the diff.
- Fixed locations: upstream repository `https://github.com/google/elephant-goldfish-model.git`, bundle
  root `.agents/egm`, definitions root `.agents/agents`, mapping
  `scripts/egm/model-assignments.json` (`update-bundle.sh:20-24`).
- `model-assignments.json` is the committed source of this repository's EGM model assignments: a JSON
  object whose keys are installed persona ids and whose values are opaque model-id strings with no
  whitespace. An absent entry omits `model:` from the generated definition, so the child inherits the
  parent session's model; an absent file or a dangling id fails generation rather than being treated
  as empty. The shipped mapping is `{}`. Catalog membership is checked at dispatch, never here, and
  no runtime code reads the mapping.
- `reviewer-personas.txt` lists exactly the fixed eight reviewer ids in sorted LF lines without comments;
  a missing, extra, duplicate, dangling or orchestrator entry fails before publication. The pinned
  ten-source inventory and model mapping are checked independently of the reviewer list.
- `definitions.ts` is the private renderer and staging entry point used only by the updater:
  `vpx scripts/egm/definitions.ts --personas <dir> --assignments <file> --reviewers <file> --out <dir>`. It exports the
  pinned-persona field/body splitter, the strict mapping parser, `buildDefinitionPlan`, the
  `ORCHESTRATOR_POLICY_IDS` inventory and the confined output resolver; the CLI validates the
  complete plan and only then writes staged `<id>/agent.md` files beneath the fresh `--out` root.
- Inputs are the checkout it runs in, the upstream clone and the committed mapping. Outputs are the
  refreshed bundle tree, the regenerated `.agents/agents/egm-*/agent.md` definitions, the rewritten
  `.agents/egm/UPSTREAM.md`, and `scripts/egm/bundle-manifest.sha256` (`update-bundle.sh:52-106`).

## Invariants

- An update is a reviewed commit, never part of `pnpm verify` (`update-bundle.sh:12-13`).
- The runtime tree is upstream text: `skills`, `agents`, `resources`, `docs`, `assets`, `plugin.json`,
  `README.md` and `LICENSE` are replaced wholesale from the clone. Upstream test fixtures
  (`skills/*/TEST.md`, `skills/*/test_scenarios.yaml`) are removed after the copy. Local model policy
  never edits a bundled upstream file (`update-bundle.sh:52-60`).
- `ADAPTER.md` and the seven adapters are ours and are never touched by the script
  (`update-bundle.sh:10-12`).
- Validation precedes publication: after checkout and before replacing the bundle tree or the
  definitions, the updater runs the helper over the cloned persona directory and the committed
  mapping. The helper requires a frontmatter block with exactly one `name` and one `description`,
  validates `isAgentId(name)`, requires a nonempty description and a nonempty trimmed body within the
  imported `AGENT_DEFINITION_CONTENT_MAX_BYTES`, rejects duplicate ids naming both source files,
  confines every output to `<id>/agent.md` beneath the fresh staging root, and validates each
  rendered file through the runtime frontmatter parser (`update-bundle.sh:44-51`,
  `definitions.ts:88-276`).
- An invalid, missing or unreadable mapping exits nonzero with the mapping file and entry named,
  before any published output changes; the pre-existing bundle and generated definitions stay
  byte-untouched (`update-bundle.sh:44-51`, `definitions.ts:117-168`). This is
  validation-before-publication, not a transaction for later I/O failures.
- The updater owns only the generated EGM definition directories: it publishes the staged definitions
  and never deletes or rewrites other definitions under `.agents/agents` (`update-bundle.sh:61-70`).
- The empty mapping and fixed reviewer list reproduce the committed ten definitions byte-identically.
  Each reviewer has `omit-instructions: true` and `agent-instructions: true` after its optional model,
  and its body is the upstream text followed by the exact Review Contract suffix; orchestrators have
  neither flags nor suffix. `ORCHESTRATOR_POLICY_IDS` (`egm-synthesizer`) renders
  `tool-policy: orchestrator` after the optional `model:` and before the reviewer flags; an id outside
  `PERSONA_IDS` or inside `REVIEWER_IDS` fails the plan. Every final body stays under the 32 KiB cap.
  A definition is a `---` block with `id`, `description`, `name`, an optional JSON-quoted YAML
  `model:`, an optional `tool-policy: orchestrator`, then the body and a trailing newline; a present
  assignment's model scalar is valid JSON (and thus valid YAML) and parses back through the runtime
  definition parser (`definitions.ts:171-245`).
- `verify-egm` compares each committed definition's model metadata and `toolPolicy`, read through the
  real agent-definition registry rather than from generated text, with the mapping and the
  `ORCHESTRATOR_POLICY_IDS` expectation; it keeps its independent persona body/name/description,
  reviewer flags and suffix, ADAPTER.md's self-reported required-read rule, and bundle-manifest
  checks. Dangling mapping entries and a hand-edited policy field fail the gate, which needs no
  provider credentials and no network (`scripts/verify-egm.ts:495-593`).
- The manifest pins every bundled file except `ADAPTER.md` and `UPSTREAM.md`, sorted by path; the gate
  rejects an edited, missing or extra vendored file (`update-bundle.sh:88-104`,
  `scripts/verify-egm.ts:276-325`).
- The bundle must already exist. `UPSTREAM.md` is generated by the script, never edited by hand, and
  records the repository, plugin version, vendoring date, source ref and commit
  (`update-bundle.sh:30-33`, `update-bundle.sh:71-87`).

## Side Effects

- Clones upstream shallowly into a `mktemp -d` directory and deletes it on exit through a `trap`
  (`update-bundle.sh:35-38`).
- Validates and renders the definition plan under that temp directory, so a failure leaves the
  working tree untouched (`update-bundle.sh:44-51`).
- On success, replaces the bundle directories and files, deletes the upstream test fixtures,
  publishes the staged generated definitions, overwrites `UPSTREAM.md`, and writes the manifest; any
  command failure aborts under `set -euo pipefail` (`update-bundle.sh:52-106`).
- Leaves `ADAPTER.md`, the seven adapters and every non-generated definition alone, and prints one
  summary line naming the new commit and the regenerated artifacts (`update-bundle.sh:106`).

## Verification

- Run: `bash -n scripts/egm/update-bundle.sh`
- Run: `vpx --test scripts/egm-definitions.test.ts scripts/verify-egm.test.ts`; the root test copies
  the actual updater and helper into an isolated checkout, serves a local upstream fixture through a
  PATH-injected fake git, and proves that invalid mappings never publish.
- Run: `vp run verify-egm`
