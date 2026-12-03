# settings/ui — the settings pages and their shared chrome

## Overview
The eleven Settings section screens, the hub card grid, the shared page chrome every section reuses,
the pure LSP draft parser, and one test-support renderer. Host-backed pages receive their settings
view through `../settings-provider.tsx`; Appearance is provider-free.

## Interface
- Hub: `settings-hub.tsx:SettingsHub`, `settings-section-card.tsx:SettingsSectionCard`.
- Chrome: `settings-page-header.tsx:SettingsPageHeader`, `settings-row.tsx:SettingsRow` (label, description, hint and control; `field` puts the dotted settings path on the control wrapper as `data-settings-field`), `settings-override-row.tsx:SettingsOverrideRow` (the same row with the override badge and reset), `settings-save.tsx:SettingsSave` (the one write control and its refusal line).
- Pages: `general-settings-page.tsx:GeneralSettingsPage`, `agent-loop-settings-page.tsx:AgentLoopSettingsPage`, `subagent-settings-page.tsx:SubagentSettingsPage`, `shell-settings-page.tsx:ShellSettingsPage`, `terminal-jobs-settings-page.tsx:TerminalJobsSettingsPage`, `context-settings-page.tsx:ContextSettingsPage`, `references-settings-page.tsx:ReferencesSettingsPage`, `memory-settings-page.tsx:MemorySettingsPage`, `sandbox-settings-page.tsx:SandboxSettingsPage`, `lsp-settings-page.tsx:LspSettingsPage`, `appearance-settings-page.tsx:AppearanceSettingsPage`.
- LSP form vocabulary: `lsp-settings-draft.ts:parseLspDraft`, `LspServerDraft`, `createLspServerDraft`, `lspDraftFromServer`; `lsp-settings-page.tsx:LspSettingsClient` is the status/warm/restart/log seam the route hands in, with no server id.
- Test support: `settings-page-test-support.tsx:settingsView` builds one complete host view (its `settings` option overrides any section field), `settings-page-test-support.tsx:renderSettingsPage` renders a page against a ready `SettingsContext`, and `settings-page-test-support.tsx:assertRenderedFields` compares a page's rendered `data-settings-field` set with the test's literal list and that list with the field record.

## Invariants
- Host-backed pages edit a draft and call `useSettings().save`; the provider is the sole owner of the cached `SettingsView`, so two pages cannot race two cached views (`../settings-provider.tsx` header comment).
- The [architecture Settings wire / page row](../../../../../../docs/architecture.md#where-new-behavior-goes) owns the setting-extension rule and the limits of the field-record gates.
- Host-backed pages validate their input before the wire and disable Save while invalid: shell bounds (`shell-settings-page.tsx:wholeNumber`), subagent depth/capacity, context token/day bounds, and the one LSP draft parse (`lsp-settings-draft.ts:parseLspDraft`).
- A refused host save keeps the draft and writes the host's words to `SettingsSave`'s `error` line (`settings-save.tsx:SettingsSave`).
- `GeneralSettingsPage` saves the host patch first and applies the staged browser work-details preferences only after it resolves; a refusal applies nothing to the browser store (`general-settings-page.tsx:onSave`).
- `AppearanceSettingsPage` is browser-local: both picks are drafts and Save is their only writer (`appearance-settings-page.tsx:AppearanceSettingsPage`).
- `parseLspDraft` names the first unreadable field of the one server and keys extensions and env names through `Map`, so operator input such as `__proto__` stays an ordinary name (`lsp-settings-draft.ts:parseLspDraft`).

## Side Effects
- Host-backed pages send sparse settings patches through the provider over the Chord link; the LSP page also calls the one server's status, warm, restart and log (`lsp-settings-page.tsx:LspSettingsPage`).
- General loads the model catalog on mount and writes the browser work-details store after a successful save (`general-settings-page.tsx:GeneralSettingsPage`); Appearance writes `localStorage` theme/glass preferences on Save (`appearance-settings-page.tsx:onSave`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`