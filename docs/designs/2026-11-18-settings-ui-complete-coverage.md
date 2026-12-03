# Complete settings coverage in the Settings UI

Status: implemented
Date: 2026-11-18
Author: Yotam Elkaslasy
Supersedes: the settings surface classification record (2026-11-16-settings-surface-classification.md)
Reviewed: docs/designs/reviews/2026-11-18-settings-ui-complete-coverage/06

## Overview

A reader who wants `memory.enabled` or `terminal.scrollbackLines` can find that the knob exists and no
control that edits it: the Settings hub sends them back to `settings.json`. Twenty-two declared host
fields have no control, nine of them take effect only after a host restart, and the only page that names
them — Advanced — shows a title and a one-line reason, with no value, no edit and no field name.
`HostSettings` has sixteen sections, thirty-eight immediate fields and forty-eight declared leaves once
`lsp.vtsls` is expanded; this design puts a control on every declared leaf.

This design puts a control on every declared leaf. Four cards join the hub — Sandbox, Terminal & jobs,
References, and Memory — `progress` joins Context beside its sibling `stream`, and the Advanced page
is deleted. The section-level classification record is replaced by a **field-level** record: one map
from every declared leaf to the page that edits it, checked by TypeScript, by a schema oracle and by
an independent per-page path list. A new field with no page row fails the type check; a row on the new
surface that does not render, or that renders on the wrong page, fails that page's test. The five
existing pages this design does not otherwise touch keep their tests; Context, the one existing page it
does change, adopts the attribute.

**Scope and the product decision.** On 2026-11-18 the user chose four purpose cards and the deletion
of Advanced over one editable Advanced page (Alternative A) and over folding every section into the
existing pages (Alternative B). The goal is "no field without a row", not "every setting editable
from one catch-all page": an editable Advanced/catch-all page is a separate design, and search is not
scheduled. [Alternatives Considered](#alternatives-considered) records the reasons, and the decision
record below states the choices this revision keeps.

The change touches no settings schema, no wire shape, no host application path, no
`HOST_SETTINGS_VERSION` and no exported name. The only contract and `host-settings.ts` edits are
comment corrections: the stale "no Settings page control" and "edited in `settings.json` only"
sentences now say which page edits the field and when a write applies. No new constant is exported and
the public-entry test does not change.

This record supersedes [the settings surface classification
design](2026-11-16-settings-surface-classification.md): it reverses that design's Non-Goal "Pages for
the file-only sections" and answers the archived record's `OQ1`. It keeps that design's central decision — one checked
record keyed by `HostSettings` — and strengthens it from section to field. That record is archived
with `Superseded by` this file and compacted to its summary; the full body and review evidence stay
in git history. `SETTINGS-SURFACE-4` stays `needs decision`: its subject is the meaning of the
file-only copy, and this design deletes the copy rather than answering the row. The page copy here is the
recommended answer to that row's copy question, and the user retires or rewrites the row. The follow-up, an
editable Advanced/catch-all page, is a **new** roadmap row, not a rewrite of that one; this design names the
end state and does not edit the roadmap.

### Decision record

- **The gate.** A field record typed over `keyof HostSettings`, with `lsp.vtsls` expanded to its
  leaves; the one schema oracle, which is the existing `SETTINGS_SURFACES`-to-schema key-set test
  re-pointed at the record rather than a second copy of it; and an independent, literal per-page path list
  pinned in the tests for the four new pages and Context. The type gate covers all 48 leaves; the rendered
  gate covers those five pages. The type cannot see a swapped page id; the literal list makes the swap
  visible in review, and a developer who edits both sides of the pair can still hide it — the list is a
  review witness, not an independent run-time oracle. The other five existing pages keep their tests until
  a follow-up.
- **Bounds and parsers.** Import the contract constants the tree already exports for `terminal`,
  `jobs`, `progress` and `memory`; keep a literal set only for `toolResults` and the job-wait minimum;
  the `sessionReferences` rows read the schema's own bounds. No new contract export. The four existing private parsers stay where they are; the new pages share one pure
  integer parser. Each page checks local shape and the two cross-field rules; the host remains the
  authority for every bound and names the field; the page shows the refusal verbatim.
- **Sandbox consent and fence.** The mode select is always visible. A Save that moves to a strictly
  wider mode (`read-only` < `workspace-write` < `danger-full-access`) requires a confirmation naming
  commands and file writes; narrowing needs none. The fence belongs to a mode change only: a
  roots-only Save is not fenced. The fence's refusal is a `TerminalError`, which the gateway does not map
  to page input, so the page cannot read its code. Its copy therefore states the usual cause (a terminal
  is open) and the recovery, and names the two causes it cannot distinguish: a mode change already in
  flight, and a document changed on disk since host open.
- **Reset scope.** Reset is offered on the numeric/text rows of the four new pages and on Context's
  two new `progress` rows. Sandbox has none (its rows are a select and a list); the Memory switch and
  the two list rows keep plain controls. The new pages treat reset as a draft write guarded by Save;
  the existing `agent-loop` and `shell` reset behaviour is unchanged.
- **Discoverability.** Each hub card's description names its `HostSettings` sections; search is not
  scheduled. The hub is the only surface that maps a field name to a page.
- **Saved versus running.** One sentence per restart-required group, no badge and no host fact: the
  host does not publish whether the running value differs from the saved one (this record's `OQ2`).
- **Roadmap.** This design states the end state of `SETTINGS-SURFACE-4` and leaves every roadmap edit
  to that record's owner. The user retired the row when this shipped and opened `SETTINGS-PAGE-1` (the
  editable catch-all page) and `SETTINGS-GATE-1` (the rendered gate on the five remaining pages).

## The Problem

**Twenty-two fields have no control, and nine of them are restart-required.** The live document shows
nineteen: the three `sessionReferences` fields have never been written. The unexposed fields are
`sandbox.defaultMode`, `sandbox.additionalWritableRoots`, the four `toolResults` bounds, the two `jobs`
waits, the three `terminal` bounds, the two `progress` intervals, the three `memory` fields, the three
`fileReferences` bounds and the three `sessionReferences` bounds. They do not share one apply rule:
`sandbox`, `toolResults`, `jobs`, `terminal` and `progress` are read at the call or commit that uses
them, while `memory` is read when the host wires the store, and `fileReferences` and
`sessionReferences` are read once at host open. The nine restart-required fields are the three
`memory` fields and the six `fileReferences`/`sessionReferences` fields. A page that looked like
Context would be wrong for nine of the twenty-two.

**Advanced is a dead end by construction.** `AdvancedSettingsPage` renders `SECTION_TITLES` and the
record's `reason` strings only. It is not given the `path` prop, so it does not even show the
document's location; the reader must return to the hub, open a host-backed page and wait for a
settings read to see it. The page's own README states the rule: "no parsed values, form or Save
action". The single benefit it carries is discoverability, and the hub is the only surface that
offers it.

**The classification gate stops one level too early.** `SETTINGS_SURFACES` is typed
`satisfies Record<keyof HostSettings, SectionClassification>`, so a new *section* fails TypeScript
until it is classified. A new *field* inside an existing section fails nothing: the page that owns the
section compiles unchanged and silently omits the control. The same is true one level deeper:
`lsp.vtsls` is a settings object with eleven leaves, and a new leaf there fails nothing. The
architecture row admits the first half — "These structural checks do not prove that a page edits a
classified section; page mappings still need semantic review" — and this design's own gap is that
review's cost.

**The prose has already drifted.** Eleven comment sites in four files still describe absence: six
"no Settings page control" blocks in `settings.ts`; the `fileReferences` block in `references.ts`; the
`additionalWritableRoots` "edited in `settings.json` only" sentence in `sandbox.ts`; and three
`host-settings.ts` comments. The two "no per-session switch yet" sentences (`settings.ts:279` and
`sandbox.ts:30`) stay true: this design edits the standing default, not a per-session switch. Step 1
lists every site by file and line.

**Two options are lists, and no list control exists.** `sandbox.additionalWritableRoots` takes
absolute directories that the host canonicalises, refuses when missing, and refuses when they point
at or into the data directory. `fileReferences.excludedDirectories` takes directory basenames with no
slash and no backslash. A one-value text input cannot express either without guessing the separator,
and neither has a page to hold the add/remove control.

**The file's mode is a security boundary with no visible owner.** `sandbox.defaultMode` decides what
every confined command and every file write may touch. An invalid mode is refused by `isSandboxMode`,
and a relative or missing root is refused by the resolver, but today the only way to change the mode
from the app is to hand-edit `settings.json`; the wire can write it, the UI cannot. The page must
make a widening an explicit choice, not a side effect of the same Save that adds a directory.

## Goals

- **G1 — no field without a row; the five covered pages render every row.** One record maps every declared
  leaf of every `HostSettings` section to the page that edits it. A field added to the contract fails
  `tsc` until it is mapped; a map row for a removed field fails `tsc`. The type gate covers all 48
  declared leaves. The rendered-control gate covers the four new pages and Context's eight rows; each
  of those five page tests pins its own literal path list before it compares. The five other existing
  pages, including the LSP page's five leaves behind a `<details>` block, are type-gated only until a
  follow-up. The declared-leaf rule and the nested-object expansion are stated in the Technical Plan.
- **G2 — a page per purpose, not per contract key.** Four new cards (Sandbox, Terminal & jobs,
  References, Memory), `progress` folded into Context, and each card's description names its sections
  so a reader can map a field name to a card. Purpose grouping keeps each new page scannable; no row
  ceiling is a gate.
- **G3 — delete the file-only path.** The Advanced page, its card, route, tests and README, plus
  `SECTION_TITLES`, `SETTINGS_SURFACES`, `SectionClassification`, `FileOnlyKey` and the file-only
  branch are removed. An editable catch-all page is a separate design, and `SETTINGS-SURFACE-4`'s
  subject ends when this ships.
- **G4 — state the apply rule.** Each page states its apply rule in one sentence per row group; a row
  hint exists only where the row's read point differs from its group's sentence and names that read
  point. The contract comment and the architecture row own the read point; the page repeats the one
  sentence a reader needs. Nothing claims immediacy it does not have. The existing LSP page is
  immediate (the wire reconfigures the stack after Save) and keeps its copy.
- **G5 — validate before the wire, and let the host own the boundary.** Each page checks parseability,
  the local ranges in the four-page table, the fraction grammar, basename and absolute-path shape,
  duplicates, and the two cross-field rules (`head + tail`, job wait ≤ maximum wait) against the draft;
  the host validates every bound again and owns existence, and the page shows its refusal verbatim
  without dropping the draft. Numeric/text rows on the new pages and Context's two new rows offer
  reset; the mode select, the switch and the two lists do not.
- **G6 — no host capability change.** No settings schema, `SettingsPatch`, wire method, validator,
  host read point, exported name or version change. The contract and `host-settings.ts` edits are
  comment corrections only.

## Non-Goals

- **An editable Advanced/catch-all page.** This design deletes the read-only index; a page that edits
  every section is a separate design, and a new roadmap row owns it. `SETTINGS-SURFACE-4` is not
  rewritten here; its subject is deleted by this design.
- **Settings search or a command-palette entry.** Not scheduled. This design names no threshold and
  makes no promise about when search arrives.
- **A document viewer or export.** The path is already on every host-backed header, and a single local
  reader can open the file.
- **Per-session or per-workspace overrides.** Every new control writes the host document; that stays
  the one scope.
- **A host-reported "running" or "pending restart" state.** The page states the read point in words;
  it does not claim to know whether a saved value is running. That is a host projection and a
  separate design.
- **Environment seeds for the new sections.** No new seed is added. `sandbox.defaultMode` already has
  `DURABLE_AGENTS_SANDBOX_MODE`, which supplies the initial value when the document has no stored
  value; a stored value wins.
- **New artwork.** `ui-primitives`, the shared UI primitives package, ships five host marks. The four
  new cards reuse them; a dedicated glyph set is a separate design.
- **Moving browser-local preferences into `HostSettings`.** Work-details and theme/glass stay
  browser-local and outside every record.
- **Dynamic tool presence after a save.** A host composes its tool set once at open, so a language
  server configured later is not advertised until the next start; this design does not change that
  seam.
- **A schema-driven generated form.** Pages stay hand-written because their copy, hints and apply
  rules are the value; see the rejected alternative.
- **Client-side scale validation as the authority.** The page's numbers are a convenience; the host
  refuses what it refuses and names the field.
- **Hand-editing the live document.** The operator may hand-edit while the host is stopped; while the
  host runs, the on-disk comparison refuses the next Save with "changed on disk since this host
  opened". The first Settings Save rewrites the whole document to the current shape.

## Open Questions

None remain. The 2026-11-18 review cycle settled the three:

- **OQ1 — the writable-roots editor.** Typed absolute paths with add/remove entries. The host exposes
  no directory-listing method for arbitrary paths outside a workspace, and a browser picker could not
  canonicalise or check existence anyway. The page validates shape and duplicates; the host validates
  existence and names the refused index inside its sentence, and the page shows that sentence
  verbatim. It does not parse the index out of the sentence.
- **OQ2 — how a restart-required row is marked.** The page's apply sentence, not a badge. The host
  does not publish whether the running value differs from the saved one, and this design adds no read
  for it; a badge would imply a state the host cannot back.
- **OQ3 — `excludedDirectories`.** Yes, as a name list with the basename rule on the row. It is the
  most reader-facing discovery knob and the only one whose removal hides a whole directory from `@`
  completion.

## Critical User Journeys (CUJs)

### CUJ 1 — a reader turns memory off

- **Given** the reader is on the hub with memory enabled.
- **When** they open Memory, switch it off and Save.
- **Then** the write is an ordinary persisted Save and the page repaints from the returned view; the
  page sentence says the value is read when the host wires the memory store, so it takes effect at the
  next host start, and after a restart no `memory` tool is installed while `<dataDir>/memory/` keeps
  its files.

### CUJ 2 — a reader grants one extra writable directory

- **Given** the sandbox is in `workspace-write`.
- **When** the reader opens Sandbox, types a relative path and presses Add.
- **Then** the page refuses it with "Use an absolute path"; a typed absolute path is added and saved,
  the saved list shows the host's canonical paths, and the next terminal spawn may write there. A path
  that does not exist is refused by the host at Save, whose sentence names
  `settings.sandbox.additionalWritableRoots[i]`; one bad entry refuses the whole Save, the page shows
  that sentence verbatim, and the reader fixes or removes the entry before saving again. A path inside the
  data directory is refused the same way.

### CUJ 3 — a reader spills large tool results earlier

- **Given** `inlineMaxBytes` is 24 000 with a 16 000/6 000 head/tail split.
- **When** the reader lowers `inlineMaxBytes` to 20 000 on References.
- **Then** Save is blocked, naming `head + tail` and both fields, because 22 000 exceeds 20 000; the
  reader lowers `headBytes` to 14 000, saves, and the next tool result over 20 000 bytes spills to the
  artifact store.

### CUJ 4 — a reader raises the job wait and its cap together

- **Given** `waitTimeoutMs` is 30 000 and `maxWaitTimeoutMs` is 600 000.
- **When** the reader raises the cap to 900 000 and the default to 700 000 in one draft and Saves.
- **Then** the page accepts both, because the cross-field rule compares draft values (falling back to
  the saved value only for a field the reader did not touch), and the next bare `job_output` wait may
  use 700 000.

### CUJ 5 — a developer adds a settings field

- **Given** a developer adds `settings.sandbox.hiddenPaths` to `HostSettings`.
- **When** they run TypeScript and the Sandbox page test.
- **Then** `SETTINGS_CONTROLS` fails with a missing `hiddenPaths` property; after they map it and add
  the control, the Sandbox page test passes only if its rendered path set still equals the pinned
  list, which they must also update — so a control added to the wrong page fails. They cannot satisfy
  the type by leaving the field without a row, and they cannot satisfy the page test by moving both
  sides of one declaration.

### CUJ 6 — a reader opens the hub after the change

- **Given** the change has shipped.
- **When** the reader visits `/dashboard/settings`.
- **Then** eleven cards render in the stated order, no Advanced card exists, every host-backed card
  opens controls, and the four new pages and Context render every row the record assigns them.

### CUJ 7 — a reader widens the sandbox boundary

- **Given** the sandbox default mode is `workspace-write`.
- **When** the reader selects `danger-full-access` and presses Save.
- **Then** a confirmation names the widening — "every future command and every file write may touch
  anything on this machine" — and Save does nothing until the reader confirms; declining restores the
  stored mode and leaves the reader's other draft edits in place. Narrowing to `read-only` saves
  without a confirmation, and the page notes that `read-only` makes the extra writable directories
  inert.

### CUJ 8 — a reader widens while a terminal is open

- **Given** a terminal is open and the sandbox default mode is `workspace-write`.
- **When** the reader confirms the widening and Saves.
- **Then** the host refuses the Save. The fence throws a `TerminalError`, which the gateway does not map
  to page input, so the page cannot read the code: it shows the failure and its own copy names the usual
  cause (a terminal is open) and the next step (close the terminals, then Save again), and says that a
  mode change already in progress or a document changed on disk is refused the same way. The draft is
  kept, so the reader can make a roots-only Save first if they want the roots saved without the mode
  change; that Save is not fenced and applies at the next spawn.

### CUJ 9 — a reader declines the widening

- **Given** the sandbox default mode is `workspace-write` and a confirmation is open.
- **When** the reader declines it and Saves a roots-only change.
- **Then** the select returns to the stored mode, the roots change is admitted, and the next terminal
  spawn may write in the new directory. No mode change is sent.

## Technical Plan (Architecture)

### The declared leaf

A **declared leaf** is one own property of one `HostSettings` section, with one exception: the nested
settings object `lsp.vtsls` is expanded to its own eleven properties. Arrays
(`sandbox.additionalWritableRoots`, `fileReferences.excludedDirectories`) are one leaf each, because
one list control edits the whole value. Sixteen sections, thirty-eight immediate fields and the eleven
`vtsls` leaves yield **48 declared leaves**, and the record below has 48 rows. The Problem's
"twenty-two fields" counts unexposed immediate fields; the 48 is the leaf total after the `lsp.vtsls`
expansion.

`section-ids.ts` exports the card ids and, new, the section type, so `controls.ts` can import the
page-id union without pulling `sections.ts` (which imports React and artwork); `sections.ts` imports
the type instead of declaring it privately:

```ts
export const SETTINGS_SECTION_IDS = [
  "general",
  "agent-loop",
  "subagents",
  "shell",
  "terminal-jobs",
  "context",
  "references",
  "memory",
  "sandbox",
  "lsp",
  "appearance",
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];
```

### The field record

`apps/web/app/features/settings/controls.ts` (new) owns the one mapping and the one shared parser. It
is dependency-free, so the page tests and `sections.test.ts` can import it without React.

The record's type is a mapped type over `keyof HostSettings`: each section maps its own fields to a
`SettingsPageId`, which is `Exclude<SettingsSectionId, "appearance">`. The one nested object is the
exception: `lsp.vtsls` is a required leaf map over `LspVtslsSettings`. The keys are the interface's own
property names: `general`, `agentLoop`, `shell`, `compaction`, `retention`, `lsp`, `sandbox`,
`toolResults`, `jobs`, `subagent`, `terminal`, `progress`, `memory`, `stream`, `fileReferences`,
`sessionReferences`. The type is:

```ts
import type { HostSettings, LspVtslsSettings } from "@durable-agents/contracts";
import type { SettingsSectionId } from "./section-ids.ts";

type SettingsPageId = Exclude<SettingsSectionId, "appearance">;
type LeafTargets<T> = { readonly [K in keyof T]-?: SettingsPageId };
export type EveryField = {
  readonly [S in keyof HostSettings]: S extends "lsp"
    ? { readonly vtsls: LeafTargets<LspVtslsSettings> }
    : LeafTargets<HostSettings[S]>;
};
```

`LeafTargets` requires every own property, including the optional `vtsls` leaves; a missing or surplus
key fails the `satisfies` check. The record is:

```ts
export const SETTINGS_CONTROLS = {
  general: { defaultModel: "general", defaultPermission: "general", providerTitles: "general" },
  agentLoop: { toolExecution: "agent-loop" },
  subagent: { maxDepth: "subagents", maxActiveSubagents: "subagents" },
  shell: { timeoutSeconds: "shell", maxTimeoutSeconds: "shell", maxOutputBytes: "shell" },
  terminal: {
    scrollbackLines: "terminal-jobs",
    maxResultBytes: "terminal-jobs",
    sendTimeoutMs: "terminal-jobs",
  },
  jobs: { waitTimeoutMs: "terminal-jobs", maxWaitTimeoutMs: "terminal-jobs" },
  compaction: {
    enabled: "context",
    reserveTokens: "context",
    keepRecentTokens: "context",
    backgroundTokens: "context",
  },
  retention: { artifactDays: "context" },
  stream: { cacheRetention: "context" },
  progress: { partialIntervalMs: "context", outputIntervalMs: "context" },
  toolResults: {
    inlineMaxBytes: "references",
    inlineMaxTokens: "references",
    headBytes: "references",
    tailBytes: "references",
  },
  fileReferences: {
    maxResults: "references",
    maxEntries: "references",
    excludedDirectories: "references",
  },
  sessionReferences: {
    maxReferences: "references",
    candidateLimit: "references",
    referenceContextFraction: "references",
  },
  memory: { enabled: "memory", agentNotesCap: "memory", userProfileCap: "memory" },
  sandbox: { defaultMode: "sandbox", additionalWritableRoots: "sandbox" },
  lsp: {
    vtsls: {
      command: "lsp",
      extensionToLanguage: "lsp",
      args: "lsp",
      env: "lsp",
      initializationOptions: "lsp",
      configuration: "lsp",
      maxMessageBytes: "lsp",
      maxStderrBytes: "lsp",
      maxDocumentBytes: "lsp",
      shutdownTimeoutMs: "lsp",
      killGraceMs: "lsp",
    },
  },
} as const satisfies EveryField;
```

`sections.ts` keeps only the card list. The record's keys are contract property names; its leaf
values are page ids (kebab-case card ids without `appearance`). `compaction`, `retention`, `stream`
and `progress` all name `context`; `terminal` and `jobs` both name `terminal-jobs`; `toolResults`,
`fileReferences` and `sessionReferences` all name `references`. A page may take fields from more than
one section; that is the purpose grouping.

`controls.ts` also exports:

```ts
export function pageFieldPaths(pageId: SettingsPageId): readonly string[];
export function parseIntegerInRange(value: string, min: number, max: number): number | null;
```

`pageFieldPaths` flattens the record for one page to dotted paths in the record's section order and each
section's key order (`"sandbox.defaultMode"`, `"sandbox.additionalWritableRoots"`,
`"lsp.vtsls.command"`, …). The page tests compare sets, so row order is free. `parseIntegerInRange` applies
`/^\d+$/` after trim, rejects an empty string and a number outside `[min, max]`, and otherwise
returns the number. The new pages use it; the four existing private parsers stay where they are.

### The gates

- **Type gate.** A missing section, a missing immediate leaf, a missing `vtsls` leaf, a surplus row
  and a page id outside the tuple fail `pnpm typecheck`. A row left behind by a removed field is an
  excess property and fails. Removing a `vtsls` leaf either leaves an excess row in the required leaf
  map or, if the structural type cannot see it, fails the schema oracle below; the plan does not rely
  on the type for that case alone.
- **Schema key-set assertion.** The existing `sections.test.ts` assertion, re-pointed from the deleted
  `SETTINGS_SURFACES` at `SETTINGS_CONTROLS`. `Object.keys(SETTINGS_CONTROLS)` equals
  `Object.keys(HostSettingsSchema.properties)`. For each section, the record's flattened leaves equal
  `Object.keys(HostSettingsSchema.properties[section].properties)`, with `lsp.vtsls` compared against
  its nested schema properties. The one drift this catches that `satisfies` cannot is a key added to
  `HostSettingsSchema` that never reaches the `HostSettings` interface; that is the reason it stays.
- **Rendered-control gate (new surface).** Each row on the four new pages and on Context renders
  exactly one element carrying `data-settings-field="<dotted path>"` — the row component's control
  wrapper. A list row carries it on the element that owns the entries and the Add input, so the set
  stays one value per leaf. Each of those five page tests declares its own **literal** `EXPECTED`
  dotted-path list (never `pageFieldPaths(pageId)`) and calls
  `assertRenderedFields(container, pageId, EXPECTED)`, which asserts two equalities: the rendered set
  equals `EXPECTED`, and `EXPECTED` equals `pageFieldPaths(pageId)`. The first catches a control that
  does not render; the second catches a row moved to another page even when its control moved with
  it. Context adopts the attribute on all eight of its rows, because it is the one existing page this
  design changes; the other five existing pages keep their tests, and a follow-up can adopt them.
  There is no committed `@ts-expect-error` probe: no script asserts that an expected error fired, so
  the gate would be unverifiable.
  The five pages this design does not change, including the LSP page, are type-gated only. The LSP page
  already renders a control per `lsp.vtsls` leaf, five of them inside a `<details>` block; a follow-up
  can add the attribute and a literal list there in the same shape.

  The five lists, in the record's order, are the tests' pinned copies:

  ```ts
  const EXPECTED_TERMINAL_JOBS = [
    "terminal.scrollbackLines", "terminal.maxResultBytes", "terminal.sendTimeoutMs",
    "jobs.waitTimeoutMs", "jobs.maxWaitTimeoutMs",
  ];
  const EXPECTED_REFERENCES = [
    "toolResults.inlineMaxBytes", "toolResults.inlineMaxTokens", "toolResults.headBytes",
    "toolResults.tailBytes", "fileReferences.maxResults", "fileReferences.maxEntries",
    "fileReferences.excludedDirectories", "sessionReferences.maxReferences",
    "sessionReferences.candidateLimit", "sessionReferences.referenceContextFraction",
  ];
  const EXPECTED_MEMORY = ["memory.enabled", "memory.agentNotesCap", "memory.userProfileCap"];
  const EXPECTED_SANDBOX = ["sandbox.additionalWritableRoots", "sandbox.defaultMode"];
  const EXPECTED_CONTEXT = [
    "compaction.enabled", "compaction.reserveTokens", "compaction.keepRecentTokens",
    "compaction.backgroundTokens", "retention.artifactDays", "stream.cacheRetention",
    "progress.partialIntervalMs", "progress.outputIntervalMs",
  ];
  ```
- **Two-direction card gate.** Every page id is a card other than `appearance`; every host-backed card
  is used by at least one leaf; every section's leaves name one page; card ids equal the tuple with no
  duplicates. No row ceiling is a gate.

### Vocabulary

A **section** is a `HostSettings` key. A **card** is a `SETTINGS_SECTION_IDS` entry and a hub card. A
**page id** is a card id other than `appearance`. A **declared leaf** is defined above. A
**host-backed page** mounts `SettingsProvider`, the route-level provider that reads one `SettingsView`,
holds the draft and sends one Save; a **provider-free** page does not read settings. A **read point**
is the host site named in the architecture row where a saved value becomes running (the next command,
the next call, the next generation or the next host open). A **fence** is the
`TerminalSessionService.applyModeChange` guard: a mode change is refused while a terminal is active;
a no-change write is admitted. **Host open** is the one `openHost` call that reads the document and
wires the store; it is the apply point for `memory`, `fileReferences` and `sessionReferences`.
**Serialize** is `host-settings.ts`'s whole-document writer; the first Save after this change writes
the current shape. A **page row** is one `SettingsRow`/`SettingsOverrideRow` (or one LSP field wrapper)
that carries one `field`; a **group note** is one apply sentence for a group of rows; a **control
wrapper** is the `div.control` inside the row components. The **one-write
rule**: one Save sends one sparse `SettingsPatch` and the provider repaints from the returned view. The
patch is sparse at the wire and the document is written whole on disk; "Save writes the whole document"
means the file, not the patch. The
wire, the patch and the view are defined in the Settings wire / page row of
[docs/architecture.md](../architecture.md); this record does not restate them. A
**`settings_invalid` refusal** is the gateway's mapping to page input of a host `SettingsError` whose
`details.code` is `"settings_invalid"`; other host refusals reach the page as text. `<dataDir>` is
`~/.durable-agents` unless `DURABLE_AGENTS_DATA_DIR` overrides it; it holds `settings.json`,
`artifacts/` and `memory/`.

### Component contract

The new-surface rows use two components; both gain one optional prop:

| Component | Contract |
| --- | --- |
| `SettingsRow` (`ui/settings-row.tsx`) | `label`, `description?`, `hint?`, `field?`, `children`. `field` is the dotted settings path; the row renders `data-settings-field={field}` on its control wrapper and nothing else. |
| `SettingsOverrideRow` (`ui/settings-override-row.tsx`) | `SettingsRow`'s props plus `overridden`, `onReset?`, `resetPending?`. It renders the reset only when `overridden`. The new pages compare the draft with the default and supply a draft-writing `onReset`; the existing `agent-loop`/`shell` pages keep their stored-view comparison and their wire reset. |
| `SettingsSave` | The existing Save button and page-level refusal line. It keeps its contract; the page renders the host sentence in it. |
| `SettingsPageHeader` | The existing header, which shows the document path on every host-backed page; it gains `note?`, rendered as one paragraph after the description, for the page's apply note. |
| `ConfirmationDialog` (`components/confirmation-dialog.tsx`) | The existing controlled dialog; the Sandbox page uses it for a widening (`open`, `onOpenChange`, `onConfirm`, `destructive={false}`; default "Confirm"). |
| `settingsView(overrides?)` | The existing test-support fixture; it builds a complete view from `hostSettingsDefaults(defaultModel)` and gains a `Partial<HostSettings>` override (deep-partial for the nested sections), with no per-section option list. |
| `assertRenderedFields(container, pageId, expected)` | New test-support helper: the two equalities in the rendered-control gate. The five covered page tests call it once with their literal list. |

A **group** is a `<section aria-label>` styled from `settings-page.module.css`, with its note as a
`<p className={styles.groupNote}>`; the page renders it inline, so no new component and no new file is
added. `data-settings-field` is set by `SettingsRow` from its `field` prop and never by a page.

### The cards and routes

`section-ids.ts` gains four ids and loses `advanced`, in hub order. The order is a deliberate
user-visible change: Terminal & jobs sits after Shell, References after Context, Memory and Sandbox
before Language server. The eleven cards, in order:

| Id | Title | Description (sections in parentheses) | Artwork |
| --- | --- | --- | --- |
| `general` | General | Set the default model and permission, and how much detail transcripts show. (general) | `SettingsArtworkGeneral` |
| `agent-loop` | Agent loop | Control how the Agent dispatches tool calls. (agentLoop) | `SettingsArtworkAgentLoop` |
| `subagents` | Subagents | Set how deep and how wide delegation through the subagent tools may go. (subagent) | `SettingsArtworkAgentLoop` |
| `shell` | Shell | Limit how long each command may run and how much it may output. (shell) | `SettingsArtworkShell` |
| `terminal-jobs` | Terminal & jobs | Set the PTY buffer and result cap, the send timeout, and the job waits. (terminal, jobs) | `SettingsArtworkShell` |
| `context` | Context | Control automatic compaction, how long tool output is kept, and how often progress commits. (compaction, retention, stream, progress) | `SettingsArtworkContext` |
| `references` | References | Set the inline tool-result boundary, `@file` discovery and `@session:` reference bounds. (toolResults, fileReferences, sessionReferences) | `SettingsArtworkContext` |
| `memory` | Memory | Switch the memory tool and set the two store caps. (memory) | `SettingsArtworkGeneral` |
| `sandbox` | Sandbox | Choose the standing file-effect mode and add writable directories. (sandbox) | `SettingsArtworkShell` |
| `lsp` | Language server | Configure the language server the lsp tool may query, warm it up and inspect its status. (lsp) | `SettingsArtworkAgentLoop` |
| `appearance` | Appearance | Choose the theme and window finish. (browser-local) | `SettingsArtworkAppearance` |

The counts reconcile as follows: three cards hold more than one section — `context` four
(`compaction`, `retention`, `stream`, `progress`), `references` three (`toolResults`,
`fileReferences`, `sessionReferences`), `terminal-jobs` two (`terminal`, `jobs`) — and seven cards
hold one section each (`general`, `agent-loop`, `subagents`, `shell`, `memory`, `sandbox`, `lsp`).
That is sixteen sections on ten cards; `appearance` is the eleventh and has no `HostSettings`
section. Ten cards are host-backed after the change; `appearance` stays provider-free. The record
lists sections in page-group order, not contract order; the tuple is the hub order. The two orders are
independent, and neither is a sorting rule for the other.

Each new route is a folder under `apps/web/app/routes/dashboard/settings/` with the same three files as
its neighbours: `index.tsx` wrapping `<SettingsProvider>`, the page in `features/settings/ui/`, and a
README in the route folder with the same headings as `shell/README.md`. `routes.ts` adds the four
entries and drops `advanced`.

### The four pages

| Card | Rows | Validation on the page | Apply rule |
| --- | --- | --- | --- |
| Sandbox | `defaultMode` (select), `additionalWritableRoots` (path list) | mode one of three; each root absolute, non-empty, no duplicate; a widening is confirmed; `read-only` makes the roots inert | mode at the next command or terminal spawn, refused while a terminal is active; roots at the next spawn, not fenced |
| Terminal & jobs | `scrollbackLines` 100–1 000 000; `maxResultBytes` 64–1 000 000; `sendTimeoutMs` 1 000–600 000; `waitTimeoutMs` and `maxWaitTimeoutMs` 1–2 147 483 647 | whole numbers in range; default wait ≤ maximum wait against the draft | scrollback and send timeout for terminals opened after the Save (an open terminal keeps its bound); result cap at the next terminal result; waits at the next `job_output` wait |
| References | `inlineMaxBytes` 4 096–1 000 000; `inlineMaxTokens` 512–1 000 000; `headBytes`/`tailBytes` 0–1 000 000 with `head + tail ≥ 1` and `≤ inlineMaxBytes`; `maxResults`/`maxEntries` 1–2 147 483 647; `excludedDirectories` basenames; `maxReferences` 1–3; `candidateLimit` 1–2 147 483 647; `referenceContextFraction` 0–1 | all of the above, including both cross-field rules against the draft | tool-result rows at the next tool result; discovery and session-reference rows at the next host start |
| Memory | `enabled` (switch), `agentNotesCap` 16–100 000, `userProfileCap` 16–100 000 | whole numbers in range | next host start |

Each page keeps its draft in `useState`, writes one sparse `SettingsPatch` on Save, and repaints from
the host's returned view. On a refused Save the page keeps the draft and renders the host message
verbatim in `SettingsSave`. Context gains two rows (`partialIntervalMs`, `outputIntervalMs`), taking it
from six to eight. The page caps `maxResults`, `maxEntries` and `candidateLimit` at 2 147 483 647;
the host accepts a positive safe integer, so the page is deliberately stricter (R6).

**Reset.** Numeric and text rows on Terminal & jobs, References, Memory and Context's two new
`progress` rows use `SettingsOverrideRow`; the Sandbox select and list, the Memory switch and the
References list keep plain `SettingsRow`. The new pages compare the draft value with
`hostSettingsDefaults(view.settings.general.defaultModel)[section][field]`, and `onReset` writes that
default into the draft: the row repaints, the marker clears, and Save persists it. Reset on a
restart-required row applies at that row's read point; the page's apply sentence says so. The existing
`agent-loop` and `shell` rows keep their stored-view comparison and their wire reset; this design does
not migrate them.

### Page copy

The four pages carry this copy; the existing pages keep their copy, except Context, which adopts the
attribute on its rows. The apply sentence is a group note; a row hint states only where its read point
differs from its group's.

**Sandbox**

- `additionalWritableRoots`: label "Extra writable directories"; hint "Absolute, existing directories.
  The host canonicalises them at Save; a missing, relative or data-directory entry refuses the whole
  Save and names its index."
- `defaultMode`: label "Default mode"; hint "Applies at the next command or terminal spawn; a change
  is refused while a terminal is open, and a widening asks for confirmation. If the host refuses the
  Save, close your terminals and Save again; a mode change already in progress and a document changed
  on disk are refused the same way."; options "Read-only",
  "Workspace write", "Danger full access".
- Confirmation copy (widening only): title "Widen the sandbox mode?", body "Every future command and
  every file write may touch anything on this machine. Continue?", confirm "Widen", cancel "Keep the
  current mode". The page holds `defaultMode` in its own state; declining resets only that state and
  leaves the other draft edits in place.
- Page note: "The mode is the standing boundary. `read-only` makes the extra roots inert. If a listed
  directory later disappears, the next host start refuses until the entry is edited out; a host that
  refuses to open cannot serve this page, so stop the host and remove the entry in `settings.json`."

**Terminal & jobs**

- Page note: "Scrollback and send timeout apply to terminals you open after the Save; a terminal
  already open keeps the bound it started with. The result cap applies at the next terminal result; the
  waits at the next `job_output` wait."
- `scrollbackLines`: "Scrollback lines"; unit "lines".
- `maxResultBytes`: "Terminal result cap"; unit "bytes".
- `sendTimeoutMs`: "Send timeout"; unit "ms".
- `waitTimeoutMs`: "Default job wait"; hint "The default must not exceed the maximum wait."; unit "ms".
- `maxWaitTimeoutMs`: "Maximum job wait"; unit "ms".

**References**

- Group note, tool-result rows: "These four are read at the next tool result."
- `inlineMaxBytes`: "Inline tool result limit"; hint "A result at or under this size stays inline;
  otherwise it spills to the artifact store."; unit "bytes".
- `inlineMaxTokens`: "Inline token limit"; hint "A second, independent limit: a result spills when it
  exceeds this token count even if it is under the byte limit."
- `headBytes`: "Head bytes"; hint "Head plus tail must be between 1 and the inline limit."
- `tailBytes`: "Tail bytes"; hint "Head plus tail must be between 1 and the inline limit."
- Group note, reference rows: "These six are read at the next host start."
- `maxResults`: "File suggestions"; hint "Most `@file` candidates one query returns."; count.
- `maxEntries`: "Index entries"; hint "Files and directories the workspace index retains."; count.
- `excludedDirectories`: "Excluded directories"; hint "Directory basenames only; a whole directory
  and everything beneath it is hidden from `@` completion."
- `maxReferences`: "Session references"; hint "1–3 candidates kept from one `@session:` lookup."
- `candidateLimit`: "Candidate limit"; hint "Session candidates scanned per lookup."
- `referenceContextFraction`: "Reference context fraction"; hint "Share of the context budget one
  reference may take, from 0 to 1; 0 disables session-reference content."
- Page note: "The head-plus-tail rule compares draft values, falling back to the saved value for a
  field you have not touched; Save writes the whole document."

**Memory**

- `enabled`: "Memory tool"; hint "Disabling installs no tool and leaves `<dataDir>/memory/` files in
  place."
- `agentNotesCap`: "Agent notes cap"; hint "Characters; 16–100 000."
- `userProfileCap`: "User profile cap"; hint "Characters; 16–100 000."
- Page note: "These values are read when the host wires the memory store, so the next host start
  changes the running value. Save writes the whole document."

**Context additions**

- `partialIntervalMs`: "Partial answer interval"; hint "Applies to the next generation."; unit "ms".
- `outputIntervalMs`: "Tool output interval"; hint "Applies to the next generation."; unit "ms".
- Page note: "These two pace how often live progress is committed to the transcript. They change
  nothing the model sees; a large value makes a long run look quiet."

### Validation

- Integer fields: `/^\d+$/` after trim; empty is invalid; range checked with the number in the table.
- `progress` rows: `partialIntervalMs` and `outputIntervalMs` 16–1 000; message "Use a whole number
  from 16 to 1 000."
- The page caps `maxResults`, `maxEntries` and `candidateLimit` at 2 147 483 647; the host accepts a
  positive safe integer, so the page is deliberately stricter (R6). `referenceContextFraction` 0 is
  accepted and disables session-reference content.
- `referenceContextFraction`: `/^(?:0(?:\.\d*)?|\.\d+|1(?:\.0*)?)$/`; the value is `Number(text)`; no
  locale parse; empty invalid; `1.0000000001` is refused by the grammar; `.5` and `1.` are accepted as
  0.5 and 1; message "Enter a number from 0 to 1 (for example 0.25)."
- `excludedDirectories`: non-empty, no `/`, no `\`, no leading or trailing whitespace; duplicates
  refused; message "Enter a single directory name with no slash." A duplicate is refused with
  "That directory is already excluded."
- `additionalWritableRoots`: non-empty, absolute (`/` path on this host), no duplicate; messages "Use
  an absolute path." and "That directory is already listed."
- **Cross-field rule, one rule for both pages:** compare draft values, falling back to the saved value
  for a field the reader has not touched. `headBytes + tailBytes` must be at least 1 and at most
  `inlineMaxBytes`: "Head plus tail must be between 1 and the inline limit." The default job wait must
  not exceed the maximum: "The default wait must not exceed the maximum wait." Both messages render
  beside the Save button; a combined draft that raises a cap and its dependent value together is
  accepted.

### List controls

Both list rows use `SettingsRow` with `field` on the control wrapper, which holds a `role="group"`
element with `aria-label` equal to the row label, the entry chips, a text input with
`aria-label="New <row> entry"` and an "Add" button with `aria-label="Add <row> entry"`; each chip has
a "Remove" button whose `aria-label` is "Remove <entry>". The chips and Remove buttons are children
of the `field` element, so the set stays one value per leaf. Add consumes the input and clears it; a
refused entry leaves the input text in place and renders the message beside it. The entry text is the
draft value; Save sends the array. Every control's `aria-label` is its row label; the list's Add and
Remove buttons are the only exceptions and prefix it.

### Test support

`features/settings/ui/settings-page-test-support.tsx` gains a `Partial<HostSettings>` override (deep
for the nested sections), `assertRenderedFields`, and the hub fixture's eleven-card copy. The Context
test's exact patch and hint assertions are extended for the two new rows, not replaced.

### Bounds on the page

The pages import `TERMINAL_SCROLLBACK_LINES_MIN/MAX`, `TERMINAL_MAX_RESULT_BYTES_MIN/MAX`,
`TERMINAL_SEND_TIMEOUT_MS_MIN/MAX`, `JOB_WAIT_TIMEOUT_MAX_MS`, `PROGRESS_INTERVAL_MS_MIN/MAX` and
`MEMORY_CAP_MIN/MAX`. Three number sets stay page literals: the job-wait minimum (the schema's
`minimum: 1` has no constant), the `toolResults` bounds, and the 2 147 483 647 cap on `maxResults`,
`maxEntries` and `candidateLimit` (the host accepts a positive safe integer). The `sessionReferences`
rows read `SessionReferenceSettingsSchema`'s `minimum`/`maximum` instead of adding a fourth literal
group. No new contract export. The four-page table names the constant per row and is not a second home
for the number; the host validates every bound again and names the field in its refusal. R6 records
the literal exceptions.

### Delete the file-only path

- `apps/web/app/features/settings/sections.ts`: delete `SectionClassification`, `FileOnlyKey`,
  `SECTION_TITLES`, `SETTINGS_SURFACES` and the private `SettingsPageId`; import
  `SettingsSectionId` from `section-ids.ts`, type `SettingsSection.id` with it, keep
  `SETTINGS_SECTIONS` and add the four cards in the tuple's order; rewrite the header comment to name
  the card list and the field record.
- `apps/web/app/features/settings/section-ids.ts`: drop `advanced`, add the four ids, and export
  `SettingsSectionId` (moved from `sections.ts`).
- Delete `apps/web/app/routes/dashboard/settings/advanced/index.tsx`,
  `…/advanced/index.test.tsx`, `…/advanced/README.md`; delete
  `features/settings/ui/advanced-settings-page.tsx`, `.module.css`, `.test.tsx`.
- `apps/web/app/routes.ts`: drop the route and its comment's Advanced clause.
- `routes/dashboard/settings/route.test.tsx`: remove `advanced` from the provider-free list and add
  the four new pages to the provider-wrapped list.
- `features/settings/ui/settings-hub.test.tsx`: replace the eight-card fixture with the eleven cards
  above, in order.
- `features/settings/sections.test.ts`: replace the classification assertions with the type, schema
  and two-direction card gates; keep the card/tuple equality and the schema key-set comparison, and
  delete the file-only title/exclusion tests. The rendered-control assertions live in the five covered
  page tests.
- Add `routes/dashboard/settings/index.test.tsx` with the hub/layout/Shell/provider assertions formerly
  in `advanced/index.test.tsx`; delete `advanced/index.test.tsx` with the Advanced route.
- `features/settings/ui/context-settings-page.tsx` and its test: add `field` to its six existing rows
  and the two new rows. The other five existing pages keep their tests.
- Update `features/settings/README.md` (the classification sentence and the `advanced` id),
  `features/settings/ui/README.md` (the eight-screens sentence and the page list) and
  `routes/dashboard/settings/README.md` (the Advanced clause and the link to the deleted
  `advanced/README.md`); update `routes/dashboard/settings/route.tsx`'s `SettingsHostLayout` comment.
- Update the contract and `host-settings.ts` comments, listed by site in step 1.

### Architecture row (replacement wording)

First cell (owner list): `packages/contracts/src/settings.ts` (types, schemas, defaults, validators),
`packages/contracts/src/wire/index.ts` (`Settings = remote("durable-agents.settings")`, methods
`read`/`write`), `packages/host-gateway` (adapter and patch validation),
`packages/client-connection` (typed wrappers), `apps/web/app/features/settings` (provider, hub, section
pages and the web-owned `controls.ts` field→page record), and
`apps/web/app/routes/dashboard/settings`.

Second cell (invariants): Host-backed pages read through their mounted provider and write sparse
patches; the host merges and returns the full view. The browser never opens the data directory. Every
declared leaf of every host setting has a page row; a field added to the contract fails `tsc` until it
is mapped. The type gate covers all 48 leaves; the rendered-control gate covers the four new pages and
Context, and each covered page test pins a literal expected path list so a row moved to another page
fails. Nested settings objects are expanded to leaves (`lsp.vtsls`). Adding a host setting means a
field in the contract, a store/default/validator entry, a host application path, and a
`SETTINGS_CONTROLS` row — not a new remote. Pages may take fields from more than one section.
`fileReferences` and `sessionReferences` are read once at host open; the other sections name their live
read point. A future move of a read point is a host change; its design updates this row and the page's
apply sentence. The page's bounds are a convenience, not the authority: the host validates and names
the field. Appearance stays browser-local. The Advanced page and the file-only vocabulary are deleted;
an editable catch-all page is a separate design.

### Normalising the live document

The first Settings Save after the change rewrites the **whole** document through `serialize` with the
current shape: `lsp.servers` normalises to `lsp.vtsls` in memory at open, and `sessionReferences`
resolves to its defaults, so the first Save persists both and drops the legacy `lsp.servers` key.
Running values still change at their read points (memory and the reference sections at the next host
start). The Memory and References page notes say the Save writes the whole document. A hand edit while
the host runs is refused by the on-disk comparison; the operator restarts before saving.

## Alternatives Considered

- **A — Advanced becomes the editable catch-all.** One page, one Save, eight sections. Rejected: a
  twenty-two-row form that mixes live and restart-required knobs under one heading, no per-purpose copy
  or hints, and the hub still gives no clue which card holds which knob unless every card names its
  sections — which this design now does. It also keeps a page whose name says "miscellaneous" for the
  most security-relevant setting in the document. The user re-asked
  this after the mixed-timing objection was known and kept the four cards.
- **B — fold everything into the existing pages.** Terminal and jobs join Shell; tool results,
  references and progress join Context; sandbox and memory join General. Rejected: Context becomes
  eighteen rows, General mixes browser-local display preferences with deployment-wide file policy, and
  three page descriptions on the hub would become false. Context already takes three sections, so a
  fourth is no new concept; the row counts are the reason, not identity.
- **C — keep Advanced as a document view.** Show the path and a copy/export of the resolved document.
  Rejected: every host-backed `SettingsPageHeader` already takes and shows the path, a single local
  reader can open the file, and the page would need a new read to be honest about freshness.
- **D — keep the sections file-only and fix the copy.** This is `SETTINGS-SURFACE-4`. Rejected: it
  improves the sign on a dead end; the reader's request is the edit, not better prose about its
  absence. When this design ships, the row's subject is gone; the roadmap owner retires it and the
  editable catch-all page is a new row.
- **E — generate the forms from `HostSettingsSchema`.** Rejected: a generated form cannot state the
  apply rule, the cross-field rule or the canonicalisation the host performs, and those sentences are
  the reason the hand-written pages exist. Hints in the contract would be a second contract.
- **F — one card per section.** Rejected: sixteen sections plus Appearance would give seventeen cards,
  and six of them would hold one to three rows. Purpose grouping keeps the hub scannable.
- **G — keep the section-level gate and add no field record.** Rejected: that is today's state, and it
  is exactly how twenty-two fields went unexposed while every test stayed green.

## Detailed Implementation Plan

### Files

**Create**

- `apps/web/app/features/settings/controls.ts` (the record, `EveryField`, `pageFieldPaths`,
  `parseIntegerInRange`)
- `apps/web/app/features/settings/ui/terminal-jobs-settings-page.tsx`,
  `references-settings-page.tsx`, `memory-settings-page.tsx`, `sandbox-settings-page.tsx` and their
  `.test.tsx` files
- `apps/web/app/routes/dashboard/settings/terminal-jobs/index.tsx`,
  `references/index.tsx`, `memory/index.tsx`, `sandbox/index.tsx` and their `README.md` files
- `apps/web/app/routes/dashboard/settings/index.test.tsx` (the hub, refused-read and Shell-navigation
  coverage; the Advanced-specific no-read assertions are deleted with their subject)

**Modify**

- `apps/web/app/features/settings/section-ids.ts`, `sections.ts`, `sections.test.ts`, `README.md`,
  `ui/README.md`
- `apps/web/app/features/settings/ui/settings-row.tsx`, `settings-override-row.tsx`,
  `settings-page-header.tsx`, `settings-page-test-support.tsx`, `settings-hub.test.tsx`
- `apps/web/app/features/settings/ui/context-settings-page.tsx` and `.test.tsx` (the `field` prop on
  all eight rows)
- `apps/web/app/routes.ts`, `routes/dashboard/settings/route.test.tsx`,
  `routes/dashboard/settings/README.md`, `routes/dashboard/settings/route.tsx` (comment)
- `packages/contracts/src/settings.ts`, `references.ts`, `sandbox.ts` (comments only)
- `apps/backend/src/host-settings.ts` (comments only)
- `apps/backend/src/file-reference-settings.test.ts`, `apps/backend/src/host-sandbox.test.ts` (the
  stale "no page control" / "only editor" comments only)
- `docs/architecture.md`

**Delete**

- `apps/web/app/routes/dashboard/settings/advanced/index.tsx`, `index.test.tsx`, `README.md`
- `apps/web/app/features/settings/ui/advanced-settings-page.tsx`, `.module.css`, `.test.tsx`

### Steps

The steps are sequential commits; the tree typechecks and the named suite passes after each. Step 2 is
the one structural commit: the record, the row attribute, the card set, the routes and the deletion
must move together because the record's page ids and the card tuple are the same declaration.

1. **Comments.** Replace the page-absence copy at sixteen sites. `settings.ts:109–110` (`toolResults`),
   `127–128` (`jobs`), `139–140` (`terminal`), `156` (`progress`), `168–169` (`memory`), `194–195`
   (`sessionReferences`); `references.ts:82–84` (`fileReferences`); `sandbox.ts:40`
   (`additionalWritableRoots`); `host-settings.ts:303`, `305` (`fileReferences`/`sessionReferences`),
   `653` (roots), and the three "the document is the only place an operator changes them" blocks at
   `289–291`, `295–297` and `299–301`; `apps/backend/src/file-reference-settings.test.ts:46` and
   `apps/backend/src/host-sandbox.test.ts:449–451` (the "no page control" / "only editor" half only).
   Keep `settings.ts:279` and `sandbox.ts:30`: they tell the reader the page edits a standing default,
   not a per-session override. The rule: drop the page-absence clause, name the page, keep the
   read-point sentence. Run `pnpm --filter @durable-agents/contracts typecheck` and `pnpm --filter
   @durable-agents/backend typecheck`.
2. **The record, the attribute, the card set and the deletion, once.** Add `controls.ts` with
   `EveryField`, the record, `pageFieldPaths` and `parseIntegerInRange`; add `field` to `SettingsRow`
   and `SettingsOverrideRow`; add `note?` to `SettingsPageHeader`; add `assertRenderedFields`, the
   `Partial<HostSettings>` override and the expanded hub fixture to test support. `section-ids.ts`
   (replace the tuple with the eleven-entry literal from the Technical Plan, `advanced` out, export
   `SettingsSectionId`); `sections.ts` (delete the classification record and its types, import the
   type, add four cards in order, new header comment); delete the Advanced route folder and feature
   page files; add the four route folders with `index.tsx` and header-only page modules so `routes.ts`
   can import them; `routes.ts`; `route.test.tsx` (both literals: drop `advanced/index.tsx` from the
   provider-free loop and add the four new ids to the provider-wrapped loop, because each route
   `index.tsx` wraps `SettingsProvider` from this step and only its page module is a placeholder); `settings-hub.test.tsx` (eleven cards with section keys;
   `CARDS` stays a local constant here, matched by the existing anchored title `RegExp`, with the
   description asserted by `toContain` because two carry `&` and parentheses); `sections.test.ts` (type,
   schema and card gates; re-point the existing schema key-set assertion at `SETTINGS_CONTROLS`);
   `routes/dashboard/settings/route.tsx` comment; add `routes/dashboard/settings/index.test.tsx` (keep
   `vi.mock("../../../client.tsx")`, one level up from the deleted file; mount the settings layout, the
   hub and the Shell page; assert eleven cards, the refused-read alert and Retry, and the hub→Shell
   click; the Advanced-specific no-read assertions are deleted with their subject, not moved); update
   the three READMEs, including the `advanced/README.md` link in `routes/dashboard/settings/README.md`.
   Run `pnpm --filter @durable-agents/web test` and `pnpm typecheck`. The four route `index.tsx` files
   wrap `SettingsProvider` from this step; their page modules render the header only until Steps 3–6
   replace them.
3. **Terminal & jobs page.** Replace the placeholder, add its test: five numeric rows, the
   wait ≤ maximum rule, reset on the five rows, and the page note. The test calls
   `assertRenderedFields` with the literal five-path list.
4. **References page.** Replace the placeholder, add its test: the four tool-result rows with both
   cross-field rules, the six reference rows, the basename list with its two refusals, the fraction
   grammar, the fraction-0 hint, and the two group notes. The literal ten-path list.
5. **Memory page.** Replace the placeholder, add its test: switch plus two caps, reset on the two
   caps, the page note. The literal three-path list.
6. **Sandbox page.** Replace the placeholder, add its test: mode select last, the widening
   `ConfirmationDialog`, an assertion that Save does not call the provider until confirm, the decline
   path, the path list, the absolute-path refusal, the fence and inert-roots sentences. Save builds the
   patch from the fields whose draft differs from the view; an unchanged `defaultMode` is omitted, so a
   roots-only Save is admitted and its test asserts a patch carrying `additionalWritableRoots` only. The
   literal two-path list.
7. **Context gains progress and the attribute.** Add `field` to Context's six existing rows, add the
   two `progress` rows with reset, extend the exact-patch and hint assertions, and call
   `assertRenderedFields("context", ...)` with the literal eight-path list. Run
   `pnpm --filter @durable-agents/web test` and `pnpm typecheck`.
8. **Docs.** Replace the architecture Settings row with the wording above. Do not edit the roadmap or
   the design header: `Status`, `Reviewed:` and the regenerated `SITEMAP.md` belong to the approval
   commit, so `SITEMAP.md` does not change in this one. Run `pnpm run verify-md-links`,
   `pnpm run verify-docs-index` and `pnpm run verify-designs`.

## Verification Plan

- **Type gate.** `pnpm typecheck` passes. The record is the type gate; `sections.test.ts` re-points the
  key-set assertion at it; the five covered page tests call `assertRenderedFields` with their own literal
  lists. No `@ts-expect-error` probe exists.
- **Focused suites.** `pnpm --filter @durable-agents/web test` (the four new page suites, the Context
  test, `sections.test.ts`, `route.test.tsx`, `settings/index.test.tsx`, `settings-hub.test.tsx`);
  `pnpm --filter @durable-agents/contracts typecheck` and `pnpm --filter @durable-agents/web
  typecheck`. The contracts suite is a regression guard, not a proof of a comment-only change.
- **The full gate.** `pnpm verify` once before completion.
- **Seam grep.** `grep -rnE '\b(SETTINGS_SURFACES|SECTION_TITLES|FileOnlyKey|SectionClassification)\b|advanced-settings-page|SettingsHostLayout|/settings/advanced' apps/web/app --exclude-dir=.react-router --exclude-dir=build`
  (`apps/web/app` already contains `routes.ts`; the path alternative carries no `\b`, because a word
  boundary after `/` cannot match). Read the architecture Settings row by hand. `advanced` alone is not
  banned: the LSP page's `styles.advanced` is an unrelated CSS class.
- **Docs gate.** `pnpm run verify-md-links`, `pnpm run verify-docs-index`, `pnpm run verify-designs`.
- **Manual, live host.** Each of the four pages and Context loads from the hub; a relative path, a
  duplicate, a `head + tail` overflow and a widening are refused or confirmed with the named problem;
  a widening with a terminal open is refused, the page names the cause and keeps the draft; a reset
  restores the shipped value; a Save returns the host view and survives a reload; a refused Save keeps
  the draft; the first Save rewrites the document and drops `lsp.servers`. For the `head + tail` case,
  lower `inlineMaxBytes` below the current head plus tail sum.
- **Live-document normalisation (operator, not a commit).** Start the host on a data directory whose
  `settings.json` carries `HOST_SETTINGS_VERSION`, the resolved sections, `terminal.sendTimeoutMs:
  30000`, and at most one legacy `lsp.servers` entry; a one-entry map is the only legacy shape that
  opens. Run `pnpm --filter @durable-agents/backend run doctor -- --data-dir <dataDir>`; expect exit 0
  and a `doctor: healthy` line. Open Sandbox with no terminal open, change the mode, Save, and confirm
  `<dataDir>/settings.json` carries it. Then open Terminal & jobs, change `sendTimeoutMs` to 45 000,
  Save once, and confirm the file carries `terminal.sendTimeoutMs: 45000`, `lsp.vtsls` and
  `sessionReferences`, and no `lsp.servers`; if the starting document had no server, `lsp.vtsls` is not
  a witness. Save 30 000 back. The 45 000 value applies to the next terminal opened and is not
  separately observable; the file is the witness.
- **Command form.** The commands above are the `package.json` script invocations; run them through
  `vp run <name>` where the root instruction requires that form.
- **Accessibility.** Each covered control has an `aria-label` naming its row and a
  `data-settings-field` naming its path on the row's control wrapper; `aria-invalid` when refused; the
  error text is reachable from the control; the list field's Add and Remove are named buttons.

## Risks and Mitigations

- **R1 — the hub grows from eight cards to eleven.** More scanning for a reader who wants one knob.
  Mitigation: purpose-specific descriptions that name their sections, and no search promised until a
  future design names a threshold; search is not scheduled.
- **R2 — the apply copy drifts from the host.** A sentence says "next host start" after a section
  becomes live. Mitigation: the contract comment owns the read point; the page keeps one short group
  sentence and no per-row restatement; the architecture row names the read point. The mitigation is
  still copy review, and no test claims to detect host drift.
- **R3 — deleting Advanced removes the only place a future file-only section could be listed.**
  Mitigation: that is the intent. The field record cannot express "file-only", so a section added
  without a page fails `tsc`; an editable catch-all is a separate design and a new roadmap row.
- **R4 — a security-relevant control in the UI.** `sandbox.defaultMode` becomes one select away.
  Mitigation: widening requires an explicit `ConfirmationDialog` naming commands and file writes; the
  mode row is last on its page; the wire refuses an actual mode change while a terminal is active and
  serialises the write against spawns; a roots-only Save is not fenced and is stated as such; a
  concurrent mode Save can reach the page as `SERVICE_BUSY`; the host validates. A widened mode also
  widens what an unattended goal-gate command may touch, because the goal gate runs under
  `settings.sandbox.defaultMode`; the confirmation names that. The fence's refusal is unclassified at the
  page, so the page copy names the cause rather than quoting a code.
- **R5 — the writable-roots editor cannot check existence.** A browser cannot stat a path. Mitigation:
  the page checks shape and duplicates; the host canonicalises and refuses a missing, relative or
  data-directory path at Save, naming the index; the page shows that sentence verbatim without
  dropping the draft; a listed directory that later disappears stops the next host start and the page
  says so.
- **R6 — the page's numbers can drift from the host's.** The page imports the exported bounds named in
  "Bounds on the page", reads the `sessionReferences` bounds from `SessionReferenceSettingsSchema`, and
  keeps three literal sets: the job-wait minimum, `toolResults`, and the safe-integer caps. Mitigation:
  the host validates every bound and names the field; the four-page table names the constant per row; a
  host change updates the imported constants for free and the literal sets by review.
- **R7 — a forty-eight-entry map is tedious to maintain.** Mitigation: one line per leaf, it is the
  gate, it replaces two hand-written inventories, and the five covered page tests prove each row on
  the new surface renders.
- **R8 — the mixed-timing References page.** It holds live and next-start rows. Mitigation: two
  labelled groups with their own apply sentences, and a page note for the draft baseline.
- **R9 — a successful write with a failed LSP reconfigure, or a concurrent save.** `HostSettingsStore`
  writes the document and updates its in-memory value; the LSP reconfigure runs after the write in the
  wire and a failure is reported on the backend channel, not turned into a failed Save. The on-disk
  comparison uses the bytes this host last read or wrote, so a second tab's Save through the same host
  is merged and passes; a save after an external edit is refused. Mitigation: the page repaints from
  the returned view and the apply sentences state the read point; the failure is reported, not hidden.
- **R10 — the first Save rewrites sections the reader did not touch.** That is how the stale shape
  normalises. Mitigation: the Memory and References page notes say the document is rewritten whole;
  the live-document check preconditions the document and names the witnesses (`lsp.vtsls` present,
  `sessionReferences` present, `lsp.servers` gone) and the restore.
- **R11 — reset writes the contract default, not a host-reported one.** A host constant change without
  a contract bump can make reset write a value that differs from the host default. Mitigation: the
  reset target is the contract default by design; a host-reported default would be a contract change
  and a separate design.
- **R12 — the `progress` intervals are now editable.** They pace how often partial answers and tool output
  are committed, so a very large value makes a long run look quiet. Mitigation: the hints say the value
  applies to the next generation, the page note says the rows change nothing the model sees, the page
  accepts only 16–1 000, and no new host read is added.

## Non-Functional Requirements

- **Security.** `sandbox.defaultMode` is the standing file-effect boundary. The Sandbox page requires
  a confirmation for a widening; the host refuses an actual mode change while a terminal exists; roots
  are canonicalised and a missing, relative or data-directory entry is refused. No new authority or
  wire method is added, and the browser still never opens the data directory.
- **Reliability.** A refused Save keeps the draft and the host's last accepted view; the on-disk
  comparison refuses a Save after an external edit; the first Save rewrites the whole document to the
  current shape. Reset is a draft write on the new pages and a wire write on the existing
  `agent-loop`/`shell` pages; the two behaviours are stated separately.
- **Performance.** The field record is a static object; `pageFieldPaths` is O(leaves); each page adds
  one settings read per mount and one write per Save; no polling or new host read is added. The
  existing LSP status calls are unchanged.
