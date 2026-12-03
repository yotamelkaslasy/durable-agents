# Removing the one language server, and the vtsls argument hint

Status: draft
Date: 2026-11-22
Author: Yotam Elkaslasy

Tracking: [issue #96](https://github.com/yotamelkaslasy/durable-agents/issues). The issue reports that a `vtsls` command without `args: ["--stdio"]` fails at the first query; this repository has no committed probe of the vtsls CLI, so that CLI fact is unverified here and this record does not restate it as measured.

## Overview

`/dashboard/settings/lsp` can configure `settings.lsp.vtsls` but cannot undo it. A blank command is refused by the page's parser and by the contract validator, and no settings patch can name "no server", so the only removal is hand-editing `settings.json` and reopening the host. The same page's Command placeholder is `vtsls` while its Arguments field starts blank, and issue #96 reports that vtsls then fails its first query. This design adds one explicit removal action and states the argument requirement where the operator types it. It changes the settings patch contract (one `null` arm) and the page; it does not change the stored document, the LSP status/log views, or the host's process lifecycle.

## The Problem

### The stored shape and the current refusal

`settings.lsp.vtsls` is one optional object: `command` and `extensionToLanguage` are required and `args`, `env`, the byte/time caps and the two JSON fields are optional (`packages/contracts/src/settings.ts:216-239`). `LspSettings.vtsls` is optional and absent means no backend, no `lsp` tool and no process (`settings.ts:247-250`); the shipped document is `lsp: {}` (`apps/backend/src/host-settings.ts:284`), and `serialize` writes the resolved section whole, so that absence is persisted as `"lsp": {}` (`host-settings.ts:427-434`).

A blank command is refused at four points, each naming the field:

- the page's parser returns `Language server: a command is required.` (`apps/web/app/features/settings/ui/lsp-settings-draft.ts:84-86`), and a non-empty extension map is also required (`lsp-settings-draft.ts:167-169`);
- the page disables Save on that problem and refuses to send (`apps/web/app/features/settings/ui/lsp-settings-page.tsx:185,469`), showing the words once the draft is dirty or a server is stored (`lsp-settings-page.tsx:174-176,456-460`);
- the contract's `lspServerProblem` returns `settings.lsp.vtsls.command must be a non-empty string` (`packages/contracts/src/settings.ts:1009-1013`), reached from `partialLspProblem` for a patch (`settings.ts:1460-1469`) and from `lspProblem` and `normalizeLspSection` for the document (`settings.ts:1071-1118`);
- the host re-validates the patch and the merged section (`apps/backend/src/wire/settings.ts:68-73`, `host-settings.ts:648-650`) and the gateway validates before the host (`packages/host-gateway/src/gateway.ts:710-716`).

### "No server" is valid on disk and inexpressible from the page

Absence is a first-class stored state: `hostSettingsProblem` accepts `lsp: {}` and `settingsPatchProblem({ lsp: {} })` is null (`packages/contracts/src/settings.test.ts:289-296,311`). It is not expressible as a write. The page can only send a complete server object (`lsp-settings-page.tsx:190`), the patch type's `vtsls` is optional and means "leave it" (`settings.ts:309-310`), and `merge` spreads the patch over the stored section (`host-settings.ts:495-496`); a `{ lsp: {} }` patch is therefore accepted and changes nothing. JSON carries no `undefined`, so the page cannot distinguish "unchanged" from "remove" through the optional field.

### The status and lifecycle the removal must respect

`Lsp.readStatus` (`packages/contracts/src/wire/index.ts:328`) reaches `lspStack.status()`, which answers `null` when no backend is published (`packages/host-lsp/src/configure.ts:99-101`), and the wire copies that to `{ server: null }` (`packages/contracts/src/lsp.ts:46-49`, `apps/backend/src/wire/lsp.ts:42-43`). The page renders `No language server is configured.` for that case and disables Warm-up (`lsp-settings-page.tsx:81-82,318`); Restart and Log live inside the non-null card (`lsp-settings-page.tsx:84-113`).

A settings save already owns the live process: the wire calls `reconfigure(current().lsp.vtsls)` after the write (`apps/backend/src/wire/settings.ts:88-95`), and `reconfigure` validates first, publishes the replacement, then disposes the replaced backend and its pooled processes (`packages/host-lsp/src/configure.ts:85-98`). Restart disposes every per-workspace instance and admits a fresh generation (`packages/host-lsp/src/stdio/index.ts:339-344`); a later query starts new processes. The model-facing `lsp` tool is installed only at host open when a backend exists (`apps/backend/src/open/tools.ts:136-141`); reconfiguring later does not add or remove the installed tool.

## Goals

1. One explicit removal action on the Language server page that returns the stored section to `lsp: {}` without hand-editing the file.
2. Keep the refusal law: a blank command is still invalid everywhere; only an explicit removal produces absence.
3. Removal tears down already-running per-workspace processes immediately and leaves the status section in its existing unconfigured state.
4. State vtsls's argument requirement where the operator types the command and arguments, and make the default path produce a working `vtsls` configuration without inventing arguments for other commands.
5. State exactly what the removal does to the running host and the `lsp` tool.

## Non-Goals

- A second language server, a provider list or per-workspace settings (the vtsls-only decision stands).
- A host-side default argument table, or a refusal of `vtsls` without `--stdio`: the contract keeps accepting any argument list.
- Auto-detecting an installed `vtsls`, or changing executable resolution.
- Installing or withdrawing the model-facing `lsp` tool at runtime; the tool lifecycle stays open-time.
- A general "reset section" mechanism for other settings sections.

## Open Questions

1. **Removal sentinel.** Use `lsp.vtsls: null` in the patch (recommended: one section, one writer, patch-only) or a separate LSP wire method/`remove` flag? A separate method needs a second host write path.
2. **Confirmation.** Reuse the shared `ConfirmationDialog` (AlertDialog) for a destructive confirm (recommended), or a two-step inline confirmation in the form?
3. **Argument hint.** Prefill plus persistent hint (recommended), or hint and placeholder only? A prefill guarantees the default path but writes a value the operator did not type.
4. **Log panel after removal.** Close an already-fetched log panel on success (recommended) or leave its last entries visible until refreshed?
5. **Re-adding at runtime.** Keep today's rule that a host started with no server offers the `lsp` tool only after the next host start (recommended, stated in copy), or treat runtime installation as part of this change?

## Critical User Journeys (CUJs)

1. **Remove a working server.** The operator opens the page, sees the configured card, presses `Remove server`, confirms, and the page shows the unconfigured status and an empty form; the next `lsp` query fails `LSP_UNAVAILABLE` naming `settings.lsp.vtsls`.
2. **Reconfigure the default vtsls.** A fresh host: the operator types `vtsls` in Command; Arguments visibly becomes `--stdio`; Extensions is filled; Save stores `command: "vtsls", args: ["--stdio"]`. The first query works.
3. **Accidental clear.** The operator clears Command on a stored server and presses Save; Save stays disabled and the field states that a command is required. Nothing is removed.
4. **Refused removal.** The host refuses the write (for example, the file changed on disk); the dialog has closed, the section's error line carries the host's words, and the stored server and processes are unchanged.

## Technical Plan (Architecture)

### The removal contract

`vtsls: null` means "remove the stored server"; an omitted `vtsls` keeps today's "unchanged". The stored document never holds `null`: the host strips the sentinel before the merged section is re-normalised, and a hand-edited `"vtsls": null` document is still refused by `lspServerProblem` as "must be an object" (`packages/contracts/src/settings.ts:1009-1010`), so the loud-failure rule applies to the one place it belongs.

This is a shared settings-contract change, and its reach is deliberately small:

- `SettingsPatch.lsp` gains `vtsls?: LspVtslsSettings | null` (`packages/contracts/src/settings.ts:309-310`) and `SettingsPatchSchema.lsp.vtsls` gains `Type.Null()` (`settings.ts:750-755`); `Settings.write` validates against that schema (`packages/contracts/src/wire/index.ts:309`), so the arm is required for the patch to cross Chord.
- `partialLspProblem` accepts null and keeps refusing a blank command, the legacy `servers` key and a malformed object (`settings.ts:1460-1469`); the gateway's pre-check therefore admits removal (`packages/host-gateway/src/gateway.ts:710-716`).
- `merge` maps a null `vtsls` to `{}` and otherwise keeps its current spread (`apps/backend/src/host-settings.ts:495-496`); the merged section then passes `normalizeLspSection` and is persisted as `"lsp": {}` by the existing `serialize`.
- Nothing else moves: `HostSettings`, `SettingsView`, the LSP status/log views and the wire method shapes are unchanged, no migration is needed, and every existing patch is still read the same way.

### The removal action

A `Remove server` button sits in the Language server section header, rendered only when `view.settings.lsp.vtsls !== undefined`. It opens the shared `ConfirmationDialog` (`apps/web/app/components/confirmation-dialog.tsx`) with a destructive confirm; confirming closes the dialog and sends the one patch `{ lsp: { vtsls: null } }` through the page's existing `save`. It clears the whole `vtsls` object — command, arguments, environment, extension map, caps and both JSON fields — and only that section. The page then restores the empty draft, clears `dirty`, the log panel and any log error, and refreshes the status: the status card shows `No language server is configured.`, Warm-up is disabled, Restart and Log are gone, and Save is disabled on the blank draft until a valid server is entered again.

Removal is immediate, not lazy: the wire's existing `reconfigure(undefined)` publishes no backend and disposes the previous pooled processes (`apps/backend/src/wire/settings.ts:88-95`, `packages/host-lsp/src/configure.ts:85-98`), so a warmed workspace's pid is gone. An in-flight query on the old backend fails with the backend's named disposal error; no new query enters a draining process. The `lsp` tool stays installed for the running host (it was installed at open) and each query now throws `LSP_UNAVAILABLE` naming `settings.lsp.vtsls` (`packages/host-lsp/src/service.ts:87-91`). Configuring a server again at runtime restores queries for a host that had one at open; a host that started with none still installs the tool only at its next open (`apps/backend/src/open/tools.ts:136-141`).

A draft is never a removal. The page keeps the parser's blank-command refusal and Save stays disabled, so clearing Command cannot delete the configuration.

### The argument requirement

The Arguments field keeps its line-oriented shape and gains a persistent hint, `One argument per line. vtsls expects --stdio.`, still wired through `aria-describedby` (`lsp-settings-page.tsx:370-384`), and its placeholder becomes `--stdio`.

On top of the hint, the page fills a blank Arguments draft with `--stdio` when the Command draft's basename is exactly `vtsls` (a trailing `.exe` accepted). The rule is narrow: it never overwrites a non-blank Arguments value, it never fires for another command, and it never runs while loading a stored server, so a stored argument list is shown exactly as stored. The filled value is a real, visible draft value and is what Save sends; nothing is added at parse time, at the wire or by the host, whose default remains `[]` (`packages/host-lsp/src/stdio/index.ts:83-84`). If the operator deletes the prefill, Save stores no arguments and the first query fails as it does today; the page does not add a second validation rule the contract does not have.

### Copy, empty and disabled states

- Status card with no server: `No language server is configured.` (unchanged, `lsp-settings-page.tsx:82`).
- Form empty state: `No language server is configured. Save a command to enable the lsp tool; a host that started without one offers it at its next start.` It replaces the current sentence that says a save offers the tool at the next host start (`lsp-settings-page.tsx:337-342`), which is only true for the first configuration.
- Section note after this change: `Removing the server stops its processes now. The lsp tool stays available to this host, but every query fails until a server is configured again.` It replaces the sentence that says clearing the command refuses the save (`lsp-settings-page.tsx:461-465`).
- Remove is hidden when nothing is stored and disabled while a save or removal is in flight. While the removal is in flight the section's Save control shows `Saving…`; on failure the error line states the host's words with the fallback `Could not remove the language server.` The dialog is closed by then, so a refusal never leaves a dead modal.
- A pristine blank draft after removal shows no `a command is required.` alert and keeps Save disabled until the draft is valid, matching today's unconfigured state (`lsp-settings-page.tsx:174-176`, test `lsp-settings-page.test.tsx:209-222`).

### Keyboard and ARIA

`Remove server` is a native button in the section header, in tab order after the section heading. The confirm is the shared AlertDialog: it carries an accessible title and description, traps focus, closes on Escape or Cancel without writing, and returns focus to the Remove button. Fields keep their visible labels and `aria-describedby` hints, so a screen reader hears the `--stdio` requirement when Arguments receives focus. The prefill is not announced separately; it is the field's visible value, and no live region is added. Disabled controls use native `disabled`.

## Alternatives Considered

- **Blank command means removal.** Rejected: it turns an accidental clear into a destructive write and contradicts the loud-failure rule that makes a blank command invalid.
- **A separate `Lsp.remove` wire method.** Rejected: two writers for one settings section and a second validation path; the patch already owns the write.
- **A host default of `["--stdio"]` for vtsls.** Rejected: the running process would differ from the stored document, and the host would guess a CLI contract it does not own.
- **Refusing `vtsls` without `--stdio` at Save.** Rejected: the page would refuse what the contract accepts, and the basename is a heuristic a wrapper defeats.
- **Hint and placeholder only.** Kept as the fallback in Open Question 3; it leaves the default path broken unless the operator reads the hint.

## Detailed Implementation Plan

1. **Contracts.** Widen `SettingsPatch.lsp` and the patch schema with the null arm; accept null in `partialLspProblem`; add tests that null is admitted, that a blank command and a malformed object are still refused, and that a stored `vtsls: null` document is refused.
2. **Host settings.** Map a null `vtsls` to `{}` in `merge`; test that an update clears the section, writes `"lsp": {}`, leaves the notice path untouched, and still refuses a blank command.
3. **Host wire.** No production change is expected: `wire/settings.ts` already reconfigures from `current().lsp.vtsls`. Extend the existing test to assert `reconfigure(undefined)` after a null patch and that the status is then `{ server: null }`.
4. **Page.** Add the Remove button, the `ConfirmationDialog`, the removal save path and its reset/refresh; add the args hint and the narrow prefill; update the two copy blocks; tests for removal, refusal, focus return and both empty states.
5. **Host-lsp.** No production change. Add a `configure.test.ts` case that a warmed backend reconfigured to `undefined` reports no status and disposes its process.
6. Commit in dependency order (contracts, host, page), one change per commit, each with its owning tests.

## Verification Plan

Acceptance criteria, each observable in the owning suite or the running page:

1. With a stored server, `Remove server` is visible; without one it is absent.
2. Confirming sends exactly `{ lsp: { vtsls: null } }`; the host view then has no `vtsls`, `settings.json` holds `"lsp": {}`, and `Lsp.readStatus` returns `{ server: null }`.
3. A warmed workspace's process is gone after removal, and the page shows the status empty line with Warm-up disabled and no Restart/Log.
4. The next `lsp` query fails `LSP_UNAVAILABLE` naming `settings.lsp.vtsls`; re-adding a server at runtime restores queries for a host that had one at open.
5. Clearing Command on a stored server leaves Save disabled, shows `a command is required.`, and sends nothing.
6. A blank command is still refused by `settingsPatchProblem`, by `updateSettings` and by an opened document; `"vtsls": null` on disk is refused naming `settings.lsp.vtsls`.
7. Typing `vtsls` into Command with blank Arguments fills `--stdio`; another command leaves Arguments untouched; a non-blank argument list is never overwritten; Save stores `["--stdio"]`.
8. The Arguments hint is associated by `aria-describedby` and the placeholder is `--stdio`.
9. Escape and Cancel close the confirm without a write and return focus to Remove.
10. A refused removal shows the host's words in the section's error line and leaves the stored server and processes unchanged.

Run the owning suites, then `vp check`, then `pnpm verify` once before completion.

## Risks and Mitigations

- **A null sentinel reaches the document by hand edit.** The open path refuses it naming `settings.lsp.vtsls`; a test pins that, and the host never writes it.
- **Removal during an in-flight query.** That query fails with the backend's typed disposal error; the page and the model both see the failure, and no query enters a draining pool. The removal copy says the processes stop now.
- **The tool outlives the server.** The `lsp` tool stays installed and fails `LSP_UNAVAILABLE` until a server is configured again; the section note states it, and no runtime tool installation is implied.
- **A prefill surprises an operator.** It only fills a blank field for the exact `vtsls` basename, stays visible and editable, and is what Save stores.
- **The `--stdio` CLI fact is unverified here.** The hint repeats the issue's report and adds no measured claim; if vtsls changes its CLI, the hint is the one place to correct.
