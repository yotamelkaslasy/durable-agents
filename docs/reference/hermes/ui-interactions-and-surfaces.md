# HA interaction layer: palette, keys, attention, settings, lists, windows

How Hermes Agent (HA) builds the layer above the transcript: the command palette and slash commands, the
keyboard and pointer map, the attention model, the settings UI, the session list and its workspace lanes,
attachments and paste, worktrees and Open In, preference sharing across windows, and first run. Measured
against this repository (DA). HA citations are repo-relative to the HA checkout at `109fd8161a`; `da:`
citations are this repository.

Scope note: tokens, the shell, composer mechanics, transcript rendering and accessibility belong to
`ui-desktop-and-web.md`. This page owns the interaction surfaces above that line. There was no pass-1 page
for this scope, so every claim below is derived at this pin. Roadmap-queued work is marked `already
queued: <id>` and is not proposed again.

## Headline

1. **The tab title is the cheapest attention surface, and DA already owns every fact it needs.** HA packs
   an unread count, a needs-input mark, a running mark and the session name into one line
   (`store/browser-tab-title.ts:44-50`). DA writes a bare heading
   (`da:apps/web/app/components/layout/document-title.tsx:11`) while the host already records
   `completionUnread`, `running` and `interrupted`
   (`da:packages/host-session/src/session-status.ts:8-38`).
2. **An unrecognized `/command` is refused, not sent to the model.** HA refuses because a leading slash
   forwarded as text "invents tool calls", and its copy names the escape hatch
   (`gateway/run_inbound.py:1097-1115`, `locales/en.yaml:835`). DA intercepts exactly three regexes and
   forwards everything else as chat (`da:apps/web/app/features/ai/hooks/use-session-submit.ts:274-300`).
3. **The rail can filter by archive state but not by need.** HA's filter menu carries status dots, an
   unread count and Mark all as read (`app/chat/sidebar/filter-menu.tsx:158,183,450`); DA filters on
   archive state alone — hide / show / only
   (`da:apps/web/app/features/ai/ui/chat-view-options-menu.tsx:38-43`) — and acknowledges a finished run
   only when that session is opened (`da:apps/web/app/features/ai/hooks/use-session-view.ts:125`).

## 1. The command palette

**Contract: one overlay, ranked in the app, painted before it is filled.** ⌘K and ⌘P both open it
(`lib/keybinds/actions.ts:242`). Rows come from a fixed group order (where you are going, what you can do,
what you can configure) plus contributions; ranking happens in React and cmdk is handed an already-ordered
list with `shouldFilter={false}`, because cmdk's own group sort silently no-ops and had put a generic
keyword match above an exact one (`app/command-palette/index.tsx:180-186`). Matching is AND over typed
words, scored `exact 1.0 > prefix .9 > whole word .85 > word prefix .8 > substring .7 > scattered .6 >
keyword-only .4` (`:189-227`), groups are ordered by their best row, and stable ties keep the curated
order (`:234-253`). Opening paints the frame and input first and the several-hundred-row list in a
deferred second render, so ⌘K never waits on the list (`:268-273`); "no results" is suppressed while rows
are pending (`:299-303`). The deep lists — settings fields, API keys, MCP servers, archived chats — only
join once the query is non-empty (`:1056-1060`). Pasting a session id or an absolute directory jumps to it
or opens it as a project (`:1084-1100`). A modifier-click is a second verb: ⌘/Ctrl+Enter on a project
opens a new session there (`:794-812`). Nested pages (theme, pets, settings) push, and Esc or
Backspace-on-empty steps back instead of closing (`:1629-1637`). Selecting closes and returns typing focus
to the composer, because a hotkey-opened overlay owes typing focus to what the user was writing
(`store/command-palette.ts:30-47`). Rows that flip a setting stay open and re-read their `detail()` so the
trailing note is the receipt (`app/command-palette/contrib.ts:21-31,48-63`).

**Contract: a row can be the action, not a copy of it.** A `palette` contribution may name an `action`,
and the row then renders that action's **live** keybind as its hint (`contrib.ts:16-19`). The layout
toggle registers its keybind and its palette row from one site so the two cannot disagree
(`app/contrib/controller.tsx:307-330`); the kanban plugin registers a route, a status-bar pill, a sidebar
row, two palette rows and a keybind in one module, none of it a core edit
(`plugins/kanban/plugin.tsx:108-160`).

**Our state:** absent. `grep -rn "CommandPalette|command-palette|meta+k" apps/web packages` returns no
match; the only global chord is the sidebar's mod+B
(`da:apps/web/app/components/layout/sidebar.tsx:152-161`). The palette itself is `already queued: D2`, as
is the shortcut registry with its reference dialog; neither states the one-contribution rule above, so §3
and Open questions carry that constraint instead of a duplicate candidate.

## 2. Slash commands

**Contract: the backend owns the catalogue, the position decides the meaning.** The `/` menu is served by
`complete.slash`, scoped to the calling session's home, cwd and profile so project-local skills are
offered (`tui_gateway/methods_complete.py:284-295`). A browsing list (bare `/`) is capped at 30 rows **per
kind** and drops never-used bundled skills as noise; a typed query prunes nothing and only reorders;
registry commands keep their order while skills rank by fuzzy score, then usage, then name
(`tui_gateway/command_discovery.py:50-75`). A `/name` at position 0 is a command the app executes; an
inline `/name` is a skill reference whose text is rewritten into the prompt. A leading slash that names
nothing known gets a refusal rather than a model turn — the comment gives the reason, "it invents tool
calls" (`gateway/run_inbound.py:1097-1115`) — and the copy carries the escape hatch: "Unknown command
`/{command}`. Type /commands to see what's available, or resend without the leading slash to send as a
regular message." (`locales/en.yaml:835`). A command cannot ride with attachments: the composer warns that
the slash command is ignored and submits the draft as plain text
(`app/chat/composer/hooks/use-composer-submit.ts:334-350`).

**Our state:** three rows, typed as literal tokens. `CHAT_COMMANDS` is `compact`, `plan`, `goal`
(`da:packages/client-chat/src/composer/chat-commands.ts:47-48`), prefix-matched while the draft is a bare
`/name` (`:63-70`). Submit intercepts exactly three shapes by regex — `/compact` (arguments refused with
"Usage: /compact (no arguments)", `da:packages/client-chat/src/composer/compact-command.ts:22-25`),
`/plan`, `/goal` — and everything else, including `/model`, `/permission` and any typo, reaches the model
as chat text (`da:apps/web/app/features/ai/hooks/use-session-submit.ts:274-300`). `already queued: D2`
adds the `/model` and `/permission` rows.

## 3. The keyboard map and the shortcut registry

**Contract: one metadata list, resolved per platform and per window kind.** `lib/keybinds/actions.ts` is
the single source of truth — an id, a category, default combos; handlers live elsewhere (`:1-8`). `mod` is
Cmd on macOS and Ctrl elsewhere while `ctrl` is literal Control, so `ctrl+tab` is Control+Tab on macOS and
folds to `mod+tab` off it (`lib/keybinds/combo.ts:3-15`). The base key comes from `event.key` for letters
and unshifted punctuation and from `event.code` for digits and shifted punctuation, so a binding follows
the character the layout types without letting Shift mutate it (`:91-116`). A browser tab never sees the
chords the tab strip owns, so those rows resolve different defaults off macOS (`Alt+letter`) and on macOS
(`⌃⌘`), re-read on every access because a window can become an app window without a reload
(`actions.ts:19-70`). Bare and shift-only combos never fire inside an editable target; only an action
declaring `editableTargetPolicy: 'modified'` may fire there, and only on a combo with a real modifier
(`actions.ts:103-110`, `combo.ts:297-304`). An action may declare `passthrough` and decline at dispatch,
which makes a shared chord layering rather than a conflict (`actions.ts:84-93`). The panel also lists
fixed, non-rebindable rows so the map is complete (`:403-433`).

**Contract: rebinding is capture plus a warning, never a refusal.** Arming a row listens for the next
keypress; Escape cancels, Backspace/Delete records an empty binding so a shipped default can be unbound,
and a modifier-only press keeps waiting (`store/keybinds.ts:233-252`). Duplicates are allowed and flagged
with an amber mark that names the other action (`:149-165,191-221`;
`app/settings/keybind-settings.tsx:245-256`). Storage keeps only the user's own overrides as a diff
(`:68-92`), drops ids a release retired, and when a new default lands on a chord the user already gave
another action, the default move is skipped so the user's binding is never silently shadowed (`:100-118`).
A corrupt record falls back to defaults (`:15-48`). Contributed actions are first class, rebindable and
persisted like built-ins, and cannot shadow a built-in id (`actions.ts:326-345`).

**Our state:** one hardcoded chord and no registry:
`da:apps/web/app/components/layout/sidebar.tsx:152-161` toggles the sidebar on mod+B and nothing else
listens on `window` — no reference panel, no capture mode, no conflict report, no per-user override
record. `already queued: D2`.

## 4. The attention model

**Contract: attention is a gate, not a broadcast.** Seven notification kinds split into blocking
(`approval`, `input`) and completion (`turnDone`, `turnError`, `backgroundDone`, `credits`, `plugin`)
(`store/native-notifications.ts:26-40`). A blocking kind fires when the window is unfocused **or** when it
belongs to a session other than the active one, even while focused; a completion kind fires only for the
active session and only while unfocused — so a busy gateway (messaging, kanban, cron) cannot emit one
toast per background session (`:132-170`). Firing is throttled per `(kind, session|tag)` for one second
(`:110-125`). A socket open replays state that already existed, so a four-second post-connect quiet window
holds OS notifications while the in-app surfaces still show the prompt (`store/notify-baseline.ts:1-26`).
A click carries `focusSessionId`, resolved to the stored id rather than the runtime id (`:226-262`), and a
blocking title names its session — title → preview → id-tail — so three parked approvals stay tellable
apart (`:154-190`).

**Contract: each window kind gets the attention channel it has.** In a browser tab the same event
alternates the title with the notification's text and paints a dot on the favicon until the tab is looked
at again; it is the counterpart of Electron's `flashFrame` and never focuses or navigates on its own
(`store/browser-tab-attention.ts:1-14,102-126`). The title has a fixed shape — `(unread) ⚠|● session ·
Hermes`, where a blocking prompt speaks over a running turn (`store/browser-tab-title.ts:1-17,44-50`) —
and a draft never names the tab, because a title lands in browser history and synced tab lists (`:13-16`).
Unread has two sources that claim the same state: a transient "finished while you were away" marker and
the backend's persisted read watermark, fenced by a write guard so a list page older than the write cannot
undo it (`store/session-dot-state.ts:1-22,150-180`). One map reduces every signal to one mark per session
in a fixed priority — draft < unread < background < needs-input < working, with stalled refining working
and attention last (`:140-205`) — keyed under every lineage alias so a rotated id still matches (`:1-12`),
and the titlebar badge excludes cron runs, which are unwatched by design (`:218-228`).

**Our state:** the durable half is better than HA's and the outward half does not exist. The host is the
single writer of one latest-only `da.session-status` document per conversation, with six outcomes and a
`completionUnread` reminder cleared by an explicit `acknowledgeRun`
(`da:packages/host-session/src/session-status.ts:8-38`), and the note states the position: "Chord opens a
Session's view resource on any handle fetch, so the host cannot honestly observe who is looking"
(`:22-29`). The row paints the six durable marks and draws `completed` only while `completionUnread`
(`da:apps/web/app/features/ai/ui/chat-session-status.tsx:38-108`). Missing: no `new Notification` and no
`Notification.requestPermission` anywhere in `apps/web` or `packages` (grep → no match), no unread count,
and `document.title` is `heading · Durable agents` with no mark.

## 5. The settings surface

**Contract: panes and rows are data, and one search serves everything.** View ids are a closed union that
still carries a legacy alias so old deep links resolve (`app/settings/index.tsx:69-94`); each pane is one
nav entry with optional subpages, so a setting's home is data and not a route file (`:420-470`). A config
row is generated from the backend's schema — switch, select, combobox or text chosen from the field type —
so a new key appears with no UI edit (`app/settings/config-field.tsx:24-33`). Search is one catalogue of
three entry kinds (config fields, appearance controls, stored credentials), each carrying a deep-link
target of `view` plus optional `subpage`/`field`/`key` (`app/settings/settings-search.ts:14-33`), and the
same catalogue feeds both the Settings surface and the palette
(`app/settings/use-settings-search.ts:1-40`, `app/command-palette/index.tsx:1056-1075`).

**Contract: the Settings page has no search field of its own.** A decorative pill rides the card's top
edge and opens ⌘K scoped to settings, wearing the palette's live chord (`app/settings/index.tsx:504-535`);
any printable key outside a field opens that same scoped palette seeded with the character, the search
twin of the chat surface's type-to-focus (`:480-501`). Export, Import and Reset are footer actions with
their own failure copy (`:223-243`).

**Our state:** seven hand-written pages behind a hub of cards
(`da:apps/web/app/features/settings/sections.ts:40-77`), each page a draft with one explicit Save and an
inline `role="alert"` refusal beside it (`da:apps/web/app/features/settings/ui/settings-save.tsx:14-38`).
That failure placement beats a toast that scrolls away and should be kept. Missing is the other half: no
search over settings, no field-level deep link (a route is the finest address), and hand-written copy
rather than schema-derived rows. `already queued: D3` covers the performance/usage row, overridden/reset
behaviour, the settings-document action and `sessionReferences` bounds — not search.

## 6. The session list and workspace lanes

**Contract: a bounded window that grows on request, and lanes for one repo.** The rail holds 50 sessions
per bump and 300 when a filter is active, resetting to 50 when a filter changes, with a "show all
sessions" override (`store/layout.ts:43-47,1043-1063`); long lists virtualize
(`app/chat/sidebar/index.tsx:1455-1474`). The section header's search replaces the body with a flat result
list and the query survives a collapse, so a sidebar gesture never silently drops a filter. The filter
menu carries status marks and an unread count and a **Mark all as read** item, disabled at zero
(`app/chat/sidebar/filter-menu.tsx:158,183,450`). A repository splits into lanes — one per worktree,
primary checkout first, then trunk, then branches/worktrees, and last one read-only aggregate for every
kanban task worktree (`app/chat/sidebar/projects/workspace-groups.ts:128-135,190-210`).

**Our state:** the rail owns a richer *tree* than HA's list — durable workspace rows, nesting, drag order
written to the host rather than the browser, and cross-session search that merges the loaded page with the
host's ranked content hits, dedupes by session and caps at 20 so an exact title is never buried
(`da:apps/web/app/features/ai/ui/session-list-groups.ts:1-46`,
`da:apps/web/app/features/ai/ui/chat-session-search.tsx:12-33`). It has one filter family — archived: hide
/ show / only (`da:apps/web/app/features/ai/ui/chat-view-options-menu.tsx:38-43`) — no status filter and
no bulk acknowledgement; `acknowledgeRun` fires once, when a session opens
(`da:apps/web/app/features/ai/hooks/use-session-view.ts:125`). The rail still reads the whole
`Directory.sessions` array every frame; QW5 closed unwired (cursor page oldest-first): [`R-QW5-A`](https://github.com/yotamelkaslasy/durable-agents/issues).

## 7. Attachments and paste

**Contract: paste lands where the reader is looking, and size changes the shape.** A ⌘V on non-editable
chrome routes the clipboard into the active composer — images attach, text inserts with the same link/path
chipping a focused paste applies, and the composer takes focus
(`app/chat/composer/paste-to-focus.ts:1-12,26-51`). A plain-text paste over 3,000 characters becomes a
`.txt` chip instead of flooding the input, and the instruction the user was typing stays in the input
(`app/chat/composer/large-paste.ts:4-11,22-27`, `app/chat/composer/index.tsx:631-648`). A pasted URL lands
as a typed chip rather than a wall of text, and a paste inside an open `@url:`/`@file:` scope consumes it
(`app/chat/composer/index.tsx:655-664`). A chip is one of five kinds — file, folder, image, terminal, url
— with a per-chip `uploading`/`error` state, a lightbox for images, and image bytes read by path on click
instead of kept in state (`app/chat/composer/attachments.tsx:52-70`).

**Our state:** two kinds (text, image) with explicit wire caps — file count, image bytes and edge, text
bytes, total bytes (`da:packages/client-chat/src/composer/chat-attachments.ts:1-22`) — a drag overlay that
states those caps before a drop (`da:packages/client-chat/src/ui/chat-drop-overlay.tsx:16-18`), and
refusals as per-file toasts naming the file and the reason plus a "limit reached: N not added" count
(`da:packages/client-chat/src/hooks/use-chat-attachment-behavior.ts:41-62`). Absent: any paste handler at
all (`grep -rn onPaste packages/client-chat/src` finds one comment), the large-paste rule, and the
url/folder/terminal kinds. Large-paste-to-attachment is candidate UIX-8 below; the content-addressed
reference store is `already queued: D8`.

## 8. Worktrees and Open In

**Contract: two chords and a dialog that names its verb per branch.** ⌘⇧B opens a worktree dialog on the
active repo and lists branches with one verb each — a checked-out branch opens its existing worktree, a
remote branch tracks it, anything else creates a worktree from a chosen base
(`app/chat/sidebar/projects/worktree-dialog.tsx:1-60`). ⌘O opens a folder as a project as an upsert (enter
the owning project, else create one) and lands on a fresh session there
(`lib/keybinds/actions.ts:214-218`). "Open In" is in-app: a session opens in a new tab, a split, or a new
window from its row menu (`app/chat/sidebar/session-actions-menu.tsx:170-180,299-320`), and a preview
opens in the system browser. The per-worktree lanes are §6's lane model.

**Our state:** absent. `grep -rn worktree apps/web packages` matches only the git porcelain parser
(`da:packages/host-workspace/src/git.ts:117-132`). `already queued: D8` — worktrees, the attachment
reference store and Open In.

## 9. Windows, connections, and where preferences live

**Contract: an explicit shared/local split, merged per key.** One machine store per computer holds the
shared display preferences, and the key list is written down: theme, sidebar grouping/ordering/density/
row meta, transcript display, keybinds, saved layouts, completion sound and the onboarding/tips dismissal
record are shared; credentials, grants and connection config are not; per-window runtime state (layout
tree, open tiles and tabs, last route and session, scroll, zoom, popout geometry) and drafts, queues,
journals and caches are not (`lib/ui-preferences/keys.ts:1-30`). Writes ride an outbox with one write in
flight, a generation-join before a window may prune, exponential retry, and an outright refusal that keeps
the value in that window instead of blocking later changes (`lib/ui-preferences/sync.ts:19-33,296-325`). A
store that read an older value rebases its edit onto the newer machine value — list additions and removals
both apply, changed record properties win — so one window's edit cannot drop another's entries
(`lib/ui-preferences/merge.ts:1-12`).

**Contract: connections are a registry scoped to a hierarchy.** Each connection has a unique device name,
exactly one is Primary, duplicates are rejected on the normalized URL or `user@host:port`, Test probes
both the HTTP and the WebSocket leg, and the sidebar reads gateway → profile → sessions with an instant
switch that leaves running sessions untouched; the list, messaging, cron, settings and files are scoped to
the active `(gateway, profile)` (`website/docs/user-guide/multi-connection-desktop.md:35-90,217-275`).

**Our state:** one local host, one window. Preferences are per-key localStorage behind a guarded seam that
degrades to memory (`da:packages/client-store/src/store-storage.ts:1-19`), with per-session records capped
by `savedAt` eviction (rail layout keeps 20 sessions,
`da:packages/client-store/src/rail-layout-store.ts:23-30`). No cross-tab propagation: `grep -rn
'addEventListener("storage"' apps/web packages` → no match. Two tabs of one origin therefore share the
stored values but not the live ones: tab B keeps its stale in-memory rail layout or theme until reload,
and its next write flattens whatever tab A changed in a list-valued preference. Drafts are stored per
session in localStorage (`da:packages/client-chat/src/composer-drafts-store.ts:1-22`), so two tabs edit
the **same** draft key; HA deliberately keeps drafts window-local. Multi-connection is out of scope for
this product, so §9 contributes only the sharing half.

## 10. First run

**Contract: three doors, one of which is a machine-level fact.** Onboarding has an agent-led chat, a
provider-setup overlay with "Choose provider later", and a skip that is a machine-level preference
honoured by every browser and origin of that computer (`store/onboarding.ts:162-172`). It is a real
session, so it resumes after a reconnect, and Skip is an RPC that ends the run rather than a local flag
(`components/onboarding/skip-setup.tsx:10-40`). A provider sign-in failure collapses to one plain sentence
across start, poll and code exchange with the raw text as `detail` (`store/onboarding.ts:199-212`);
polling is bounded by the flow's own `expires_in` (`:229-235`); and a missing credential inside the
post-boot hydration window is treated as a boot race, not a verdict (`:262-283`).

**Our state:** absent. `grep -rn onboard apps/web packages` → no match. Nothing needs configuring either:
first use creates the default workspace under Documents and the model pin lives in the repo (`AGENTS.md`),
so the provider half of first run has no referent.

## Candidates

1. **UIX-1 Attention in the tab title.** *Difference:* a reader in another tab sees `(2) ⚠ Fix the flaky
   test · Durable agents`, not a bare title, so a finished run and a parked approval are visible.
   *Evidence:* HA `store/browser-tab-title.ts:44-50`, `store/browser-tab-attention.ts:102-126`; DA
   `da:apps/web/app/components/layout/document-title.tsx:11` has no mark, and the facts already exist
   (`da:packages/host-session/src/session-status.ts:8-38`,
   `da:apps/web/app/features/ai/ui/chat-session-status.tsx:52-70`). *Lands:* the title writer plus a small
   selector over the rail's sessions; a favicon dot is optional. *Effort:* S. *Risk:* low — a title is
   disposable state, but a draft's text must never name the tab (HA's rule, `:13-16`). **Adopt.**
2. **UIX-2 Refuse an unknown slash command instead of sending it.** *Difference:* a typo becomes one
   sentence naming the command and the escape hatch, instead of a model turn that may invent tool calls.
   *Evidence:* HA `gateway/run_inbound.py:1097-1115` and `locales/en.yaml:835`; DA
   `da:apps/web/app/features/ai/hooks/use-session-submit.ts:274-300` intercepts three shapes and forwards
   the rest. *Lands:* `da:packages/client-chat/src/composer/chat-commands.ts` (a `refuseUnknownCommand`
   shape test), the submit hook, and a notice row or toast with the copy. *Effort:* S. *Risk:* low–medium
   — a reader may genuinely want to send `/etc/hosts`-like text, which is why the copy must offer
   resending without the slash. **Adopt.**
3. **UIX-3 A needs-input filter and Mark all as read.** *Difference:* after a restart with eight finished
   runs, one control filters to what needs the reader and one clears the rest, instead of opening each
   session to clear its reminder. *Evidence:* HA `app/chat/sidebar/filter-menu.tsx:158,183,450`; DA has
   only the archived filter (`da:apps/web/app/features/ai/ui/chat-view-options-menu.tsx:38-43`) and
   acknowledges on open only (`da:apps/web/app/features/ai/hooks/use-session-view.ts:125`). *Lands:* a
   status facet in the view-options menu, a bulk ack over the listed ids through `acknowledgeRun`, and the
   count already available from `completionUnread`. *Effort:* S–M. *Risk:* low; a bulk ack must not clear
   a session whose turn started after the list was read. **Adopt.**
4. **UIX-4 Cross-tab preference sharing with an explicit shared/local key list.** *Difference:* flipping
   the rail view or theme in one tab reaches the other within a tick, and a list-valued preference is
   merged instead of last-write-wins. *Evidence:* HA `lib/ui-preferences/keys.ts:1-30`,
   `lib/ui-preferences/sync.ts:296-325`, `lib/ui-preferences/merge.ts:1-12`; DA
   `da:packages/client-store/src/store-storage.ts:1-19` writes per key with no `storage` listener (grep →
   no match), so a second tab is stale and can overwrite. *Lands:* an announce hook in the store seam, a
   `da.shared.*` key classification beside the existing per-session prefixes, and a listener that
   rehydrates on a peer write. *Effort:* M. *Risk:* medium — start with rehydrate-on-event, add the
   three-way rebase only for list-valued preferences. **Improve.**
5. **UIX-5 Settings search over one catalogue.** *Difference:* a reader finds "reasoning", "shell timeout"
   or "LSP" by typing, from the hub or from the rail, and lands with the row in view, instead of guessing
   which of seven cards owns it. *Evidence:* HA `app/settings/settings-search.ts:14-33`,
   `use-settings-search.ts:1-40`, the search-less page with a palette-seeded pill
   (`app/settings/index.tsx:480-535`); DA has seven cards and no query path
   (`da:apps/web/app/features/settings/sections.ts:40-77`). *Lands:* a `search` field per row in
   `da:apps/web/app/features/settings/sections.ts`, a hub filter, and — once D2 lands — palette rows
   carrying a `?field=` target. *Effort:* M. *Risk:* low; the copy must stay the page's own words rather
   than derived names. **Adopt.**
6. **UIX-6 A browser notification for a background settle.** *Difference:* a run that finishes while the
   reader is in another app reaches the OS instead of waiting for a return to the tab. *Evidence:* HA
   `store/native-notifications.ts:26-40,128-170` and the 4s post-connect quiet window
   (`store/notify-baseline.ts:1-26`); DA has no `Notification` use at all. *Lands:* a permission prompt, a
   kind toggle page, and a gate on `document.hidden`/`hasFocus` plus the focused session. *Effort:* M.
   *Risk:* medium — the permission is per-origin and the focus gate is the same client heuristic that
   `da:packages/host-session/src/session-status.ts:22-29` refuses to make durable. **Decide** — does one
   local user want the permission, and is a display-time focus gate consistent with that note?
7. **UIX-7 Named interaction areas instead of shell edits.** *Difference:* a new surface (a board, a files
   tab) declares itself into `routes`, `sidebar nav`, `statusbar`, `palette`, `keybinds` instead of
   editing the shell, so the palette and the shortcut panel see it for free. *Evidence:* HA
   `plugins/kanban/plugin.tsx:108-160` registers five areas from one module with no core edit; DA's slot
   registry is typed and disposable but declares one slot
   (`da:packages/client-ui-slots/src/registry.ts:1-30`,
   `da:packages/client-conversation/src/registry.ts:6-28`). *Lands:* new `SlotMap` keys for the palette
   and keybind areas, with the rail's own nav as the first consumer. *Effort:* M. *Risk:* medium —
   declarations with one consumer can be the wrong seam; this is not a plugin loader and should not become
   one. **Decide** — now, or after D2 proves the shape?
8. **UIX-8 Large paste becomes an attachment.** *Difference:* a paste above a size threshold lands as one
   attachment row with a preview and a removable chip, while the instruction being typed stays in the
   input, instead of flooding the composer. *Evidence:* HA keeps one shared 3,000-character threshold
   (`apps/desktop/src/app/chat/composer/large-paste.ts:11,22-27`) and converts the paste on the spot,
   falling back to inline insertion when the chip cannot be created
   (`apps/desktop/src/app/chat/composer/index.tsx:631-648`); the chip is the normal attachment pill, with
   preview and remove (`attachments.tsx:41,163-168,200-204`). DA has no paste handler (a repo-wide
   `onPaste` grep matches only the intake comment at
   `da:packages/client-chat/src/ui/chat-panel.types.ts:142`), so a paste in the web composer is the
   browser's own insertion. *Lands:* an `onPaste` on the composer mounted in
   `da:apps/web/app/features/ai/`, one threshold at the intake seam, and the attachment row reused
   unchanged. *Effort:* S. *Risk:* low — a wrong threshold costs a chip, not the text, and the fallback
   must insert inline when the attach call fails. **Adopt.**
9. **UIX-9 First-run copy that names what a new install cannot guess.** *Difference:* the first screen
   says where the data will live, which model route will serve it and what the app is about to ask,
   instead of an empty rail the reader has to interpret. *Evidence:* `website/docs/user-guide/desktop.md`
   §How it works states that first launch installs the runtime into `HERMES_HOME` (`~/.hermes`) and runs
   `hermes gateway ensure`; §Settings & onboarding states that first-run onboarding reaches a first
   message and lets the reader defer provider setup, and the overlay names the serving route and its model
   before use (`apps/desktop/src/components/onboarding/index.tsx:476-510`). `unverified`: the "one
   permission" half — the page documents TCC grants for computer use (§macOS permissions and local
   rebuilds), not a prompt shown during first run. DA's first run is the empty rail: first use creates
   `<Documents>/durable-agents/default-workspace` and the model pin lives in the repo (`AGENTS.md`).
   *Lands:* copy in the rail's empty state naming the workspace path, the pinned model route and the one
   host boundary the app owns. *Effort:* XS. *Risk:* low — copy only; it must not become a wizard.
   **Adopt.**

Verdict tally: **Adopt 6** (UIX-1, UIX-2, UIX-3, UIX-5, UIX-8, UIX-9), **Improve 1** (UIX-4), **Decide 2**
(UIX-6, UIX-7), **Diverge 4** (the last four entries under Rejected), **Reject 7**.

## Landed since pass 1

No pass-1 page existed for this scope, so no candidate was carried over and none is claimed as landed. The
composer mechanics DA gained meanwhile — parked queue, send journal — are `ui-desktop-and-web.md`'s.

## Rejected

- **Cmd+P as a second palette chord** (`lib/keybinds/actions.ts:242`): one chord, one muscle memory.
- **Palette pages for a theme marketplace or a pet gallery** (`app/command-palette/index.tsx:1374-1481`):
  there is no market to browse.
- **A profile or fleet rail** (`website/docs/user-guide/multi-connection-desktop.md:230-250`): a single
  local user with one host needs no profile dimension, and profiles are out of scope.
- **Multi-window surfaces** (splits, new windows, HUD mode): Electron-only; DA is one window.
- **A board surface in core.** HA's board is a bundled plugin with its own REST namespace
  (`plugins/kanban/plugin.tsx:1-10`); the board's semantics are `delegation-and-orchestration.md`'s.
- **The folder/terminal chip kinds** (`app/chat/composer/attachments.tsx:52-60`): the wire carries files
  and images only; a folder chip needs a host read path B15 already scopes.
- **`flashFrame`, haptics and the pet overlay.** Desktop-shell behaviour with no browser equivalent.
- **Onboarding (Diverge, not reject).** HA's wizard exists because a provider must be configured; DA
  creates its workspace and inherits the repo's model pin, so a wizard would be theatre. Its one
  transferable piece — first-run copy naming what a new install cannot guess — is candidate UIX-9 below.
- **Diverge: the rail's durable mark ladder.** Six host-recorded outcomes plus `completionUnread` beat
  HA's client-derived dot states; do not "fix" DA toward a client-side claim.
- **Diverge: settings save placement.** DA's inline `role="alert"` refusal beside the draft beats a toast
  (`da:apps/web/app/features/settings/ui/settings-save.tsx:14-38`); adopt the search, keep Save.
- **Diverge: session search.** DA's merged local-page + host-content search with a 20 cap and dedupe
  (`da:apps/web/app/features/ai/ui/chat-session-search.tsx:12-33`) beats HA's palette-only recent-window
  search.

## Open questions

- **UIX-2 copy and shape.** Refuse with HA's sentence, or refuse with a one-click "send as text"? The
  sentence already names the escape hatch, so the cheaper option is likely right — confirm.
- **UIX-4 ordering.** Is the three-way rebase worth landing before a second window exists? The cheap 80%
  is a `storage` listener plus rehydrate; the rebase only earns its keep for list-valued preferences (rail
  order, pins).
- **UIX-6 consistency.** Does a display-time `document.hasFocus()` gate contradict
  `da:packages/host-session/src/session-status.ts:22-29`? That note refuses a *durable* watching fact, not
  a page-local gate — confirm before building.
- **UIX-7 seam.** Declare palette and keybind slot keys now with one consumer, or after D2 shows the
  shape? One consumer proves a shape, not a seam.
- **D2's shape.** Should the shortcut registry and the palette be one action list, with each palette row
  rendering its live binding (HA's `action` field)? If yes, D2 lands first and the palette is one view.

## Where HA's docs and code disagree

- **`website/docs/user-guide/desktop.md:550`** lists "Custom zoom shortcuts — zoom the interface in
  half-step increments" among the keyboard set. No zoom action exists in
  `lib/keybinds/actions.ts:137-280`, the shortcut panel cannot surface or bind one, and the string
  "half-step" appears nowhere in the tree (grep). Zoom is a store with percentage presets
  (`app/settings/appearance-settings.tsx:547-549`) plus an Electron-persisted level
  (`electron/main.ts:3348-3369`).
- **`website/docs/user-guide/desktop.md:548`** says the palette can "switch model/theme/color mode". Theme
  and colour mode have rows; the model does not — the palette module's only "model" hits are keyword
  strings (`app/command-palette/index.tsx:421,1144`), and model switching is the ⌘⇧M pill picker
  (`lib/keybinds/actions.ts:144`) or Settings → Model. The palette reaches the Model *section*, not a live
  switch, which is what the sentence reads as.
- No other disagreement was measured at this pin.

## Sources

| Path | Lines | What it proves |
| --- | --- | --- |
| `apps/desktop/src/app/command-palette/index.tsx` | 180-303, 794-812, 1056-1100, 1629-1665 | ranking ladder, AND semantics, deferred rows, modifier verb, deep catalogue, nested-page stepping |
| `apps/desktop/src/app/command-palette/contrib.ts` | 10-65 | the `palette` area, live keybind hint, `detail`, `keepOpen` |
| `apps/desktop/src/store/command-palette.ts` | 5-59 | open/seed/page atoms, focus returned on close |
| `apps/desktop/src/app/contrib/controller.tsx` | 307-330 | one contribution registers keybind + palette row |
| `apps/desktop/src/plugins/kanban/plugin.tsx` | 1-10, 108-160 | five areas from one module, no core edit |
| `apps/desktop/src/lib/keybinds/actions.ts` | 1-70, 84-110, 137-280, 326-345, 403-433 | single metadata list, browser chords, passthrough, contributed actions, read-only rows |
| `apps/desktop/src/lib/keybinds/combo.ts` | 3-15, 91-116, 297-304 | canonical combos, layout-aware base key, input gating |
| `apps/desktop/src/store/keybinds.ts` | 15-48, 68-118, 149-165, 191-252 | overrides as a diff, default-move guard, conflicts, capture |
| `apps/desktop/src/app/settings/keybind-settings.tsx` | 141-145, 186-202, 245-256 | reset all, read-only rows, conflict copy |
| `gateway/run_inbound.py` | 1097-1115 | unknown-command refusal and its reason |
| `locales/en.yaml` | 835 | the refusal copy |
| `tui_gateway/methods_complete.py` | 284-295 | `complete.slash` scoping |
| `tui_gateway/command_discovery.py` | 50-75 | 30-per-kind cap, browse pruning, ranking |
| `apps/desktop/src/store/native-notifications.ts` | 26-40, 110-190, 226-262 | kinds, throttle, gate, titled prompts |
| `apps/desktop/src/store/notify-baseline.ts` | 1-26 | post-connect quiet window |
| `apps/desktop/src/store/browser-tab-attention.ts` | 1-14, 102-126 | title flash + favicon dot |
| `apps/desktop/src/store/browser-tab-title.ts` | 1-17, 44-50 | the title's shape |
| `apps/desktop/src/store/session-dot-state.ts` | 1-22, 140-228 | one mark per session, priority order, badge exclusions |
| `apps/desktop/src/app/settings/index.tsx` | 69-94, 420-470, 480-535 | view union, nav registry, type-to-search, palette pill |
| `apps/desktop/src/app/settings/settings-search.ts` | 14-33 | deep-link target shape |
| `apps/desktop/src/app/settings/use-settings-search.ts` | 1-40 | schema-driven catalogue |
| `apps/desktop/src/app/settings/config-field.tsx` | 24-33 | one row generated from schema |
| `apps/desktop/src/store/ui-preferences/keys.ts` | 1-30 | shared vs window-local keys |
| `apps/desktop/src/lib/ui-preferences/sync.ts` | 19-33, 296-325 | generation join, refusal, retry |
| `apps/desktop/src/lib/ui-preferences/merge.ts` | 1-12 | why a three-way rebase |
| `apps/desktop/src/store/layout.ts` | 43-47, 1043-1063 | 50/300 page sizes, bump and reset |
| `apps/desktop/src/app/chat/sidebar/filter-menu.tsx` | 158, 183, 450 | status marks, unread count, mark all read |
| `apps/desktop/src/app/chat/sidebar/index.tsx` | 1455-1474 | virtualization gate |
| `apps/desktop/src/app/chat/sidebar/projects/workspace-groups.ts` | 128-135, 190-210 | kanban aggregate lane, lane tiers |
| `apps/desktop/src/app/chat/composer/paste-to-focus.ts` | 1-12, 26-51 | window paste routing |
| `apps/desktop/src/app/chat/composer/large-paste.ts` | 4-11, 22-27 | 3,000-character threshold |
| `apps/desktop/src/app/chat/composer/index.tsx` | 583-664 | image/link/large-paste branches, `@url:` chips |
| `apps/desktop/src/app/chat/composer/attachments.tsx` | 52-70 | five chip kinds, upload state |
| `apps/desktop/src/app/chat/sidebar/projects/worktree-dialog.tsx` | 1-60 | per-branch worktree verbs |
| `apps/desktop/src/store/onboarding.ts` | 162-172, 199-235, 262-283 | machine-level skip, failure copy, poll bound, boot race |
| `website/docs/user-guide/desktop.md` | 548-556 | palette, shortcuts, zoom, session-list claims |
| `website/docs/user-guide/multi-connection-desktop.md` | 35-90, 217-275 | registry rules, gateway → profile → sessions |
| `da:apps/web/app/components/layout/document-title.tsx` | 11 | bare title |
| `da:apps/web/app/components/layout/sidebar.tsx` | 152-161 | the only global chord |
| `da:apps/web/app/features/ai/hooks/use-session-submit.ts` | 274-300 | three typed commands, rest forwarded |
| `da:packages/client-chat/src/composer/chat-commands.ts` | 1-70 | three rows, prefix match |
| `da:packages/client-chat/src/composer/compact-command.ts` | 14-25 | argument refusal copy |
| `da:packages/host-session/src/session-status.ts` | 8-38 | single writer, six states, `completionUnread` |
| `da:apps/web/app/features/ai/ui/chat-session-status.tsx` | 12-70 | mark table, completion reminder |
| `da:apps/web/app/features/ai/ui/chat-session-list.tsx` | 57-70 | rail ownership and its named deviations |
| `da:apps/web/app/features/ai/ui/session-list-groups.ts` | 1-46 | tree derivation, recency order |
| `da:apps/web/app/features/ai/ui/chat-session-search.tsx` | 12-33 | merge order, 20 cap |
| `da:apps/web/app/features/ai/ui/chat-view-options-menu.tsx` | 38-43 | archived filter only |
| `da:apps/web/app/features/ai/hooks/use-session-view.ts` | 125 | acknowledge on open |
| `da:apps/web/app/features/settings/sections.ts` | 40-77 | seven hand-written cards |
| `da:apps/web/app/features/settings/ui/settings-save.tsx` | 14-38 | inline refusal |
| `da:packages/client-store/src/store-storage.ts` | 1-19 | guarded per-key storage |
| `da:packages/client-store/src/rail-layout-store.ts` | 23-30 | 20-session cap, eviction |
| `da:packages/client-ui-slots/src/registry.ts` | 1-30 | typed slot catalogue |
| `da:packages/client-chat/src/composer-drafts-store.ts` | 1-22 | per-session draft key |
| `da:packages/client-chat/src/composer/chat-attachments.ts` | 1-22 | wire caps |
| `da:packages/client-chat/src/hooks/use-chat-attachment-behavior.ts` | 41-62 | per-file refusal toasts |
