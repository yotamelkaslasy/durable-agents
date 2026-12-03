# HA desktop app, web UI, transcript and design system

How Hermes Agent (HA) builds the surfaces a person touches: the token sheet, the shell and its panes, composer
mechanics, transcript rows and rendering, inline widgets and the preview driver, and accessibility. Measured
against this repository (DA). HA citations are repo-relative to the HA checkout; `da:` citations are this
repository.

**Boundary.** The palette and slash commands, the keyboard map, notifications and attention, the settings UI,
the session list and board, attachments and paste, worktrees/Open In and onboarding are
`ui-interactions-and-surfaces.md`; the four pass-1 candidates in those areas are transferred, not re-proposed.

Scope note, corrected from pass 1: HA ships a **fourth** client. The gateway serves the desktop workspace itself
to a browser ("the Webapp", `desktop.md:37-45`), and the browser-only deviations in the renderer are test-pinned
(`apps/desktop/src/touch-styles.test.ts:73-95`). That variant — not Electron — is DA's nearest analogue, and it
is where HA's browser-shaped rules live.

## Headline

1. **UI-11 One forced-colors focus treatment.** HA collapses a high-contrast user's focus indicator to one
   `Highlight` outline per focused control (`apps/desktop/src/styles.css:1571-1578`, `DESIGN.md:596-598`). DA has
   zero `forced-colors` rules (grep: no match under `da:packages/ui-theme`, `da:apps/web/app/styles`,
   `da:packages/ui-primitives/src`), so a flattened themed ring is all a high-contrast reader gets. **Adopt, S.**
2. **UI-14 A row that throws takes its turn, not the app.** HA wraps every turn in an error boundary that
   resets on a *structural* signature (ids/roles/count, never per-token) and retries a known transient five
   times (`apps/desktop/src/components/assistant-ui/message-render-boundary.tsx:1-60`). DA's rows are keyed
   but unguarded: a throw unwinds to the single route boundary and replaces the conversation
   (`da:apps/web/app/root.tsx:179`). **Adopt, S–M.**
3. **UI-15 A bound on rendering one enormous message.** Past 200,000 characters HA stops parsing markdown and
   paints line-chunked plain text with `content-visibility: auto`
   (`apps/desktop/src/components/assistant-ui/markdown-text.tsx:565,818`). DA has no bound for transcript prose —
   its only cap is 20k for JSON (`da:packages/ui-primitives/src/json-block.tsx:9`) — so one pasted log can make a
   session unusable. **Adopt, S.**

## 1. Design tokens and theming

**Contract — the palette is computed, the layer above it is named, and both are enforced.** The palette is
computed per theme in TypeScript and written to the root as `--dt-*`
(`apps/desktop/src/themes/context.tsx:294-380`); Tailwind sees it only through `@theme inline`
(`apps/desktop/src/styles.css:127-160`). Feature code reads `--ui-*`, `--stroke-nous` and `--shadow-nous`, and
the stroke ladder is semantic rather than numeric — `--ui-stroke-tertiary` is "the default in-panel divider /
list hairline — and every bordered surface in the transcript" (`DESIGN.md:150-163`). Elevation is two named
pairs (panels on `shadow-nous` + `border-(--stroke-nous)`, menus on `shadow-md` + `--ui-stroke-secondary`, every
list through one module, `apps/desktop/src/components/ui/menu.ts`) and the shell's layers are a named ladder
with a raw `z-10` legal only *within* one component (`DESIGN.md:80-127,455-462`; values at
`styles.css:282-290`). The only sanctioned literals are `BrandMark`'s two fixed tiles (`DESIGN.md:159-163`).

**Our state:** DA holds the same two-tier split with a harder gate: a test fails a literal colour outside
`--da-static-*`, an alias that does not resolve to a declared static, a second dark block, and a
`prefers-reduced-motion` query repeated outside `motion.css`
(`da:packages/ui-theme/src/theme-contract.test.ts:52-141`,
`da:packages/ui-theme/src/stylesheets.test.ts:63-75`). Tier 1 has since split into a generated per-flavor sheet
(`da:packages/ui-theme/src/themes/catppuccin.css`, asserted at `theme-contract.test.ts:98-104`) and the z-ladder
is pinned the same way (`da:packages/ui-theme/src/z-ladder.test.ts`). Coverage is narrower than it looks: the
gates read only `ui-theme`'s own sheets, so two local reduced-motion blocks survive in `apps/web`
(`da:apps/web/app/features/ai/ui/chat-session-status.module.css:45`, `.../chat-session-list.module.css:331`),
and the "looping animation" gate `motion.css:12-14` names — `apps/web/src/lib/design-system-contract.test.ts` —
exists nowhere in the tree (`find . -name 'design-system-contract*'`: no match).

**Contract — OS accessibility signals are one global gate each.** `prefers-reduced-motion` zeroes every
animation and transition on `*` (`apps/desktop/src/styles.css:24-33`); `prefers-reduced-transparency` drops
every `backdrop-filter`, with the reason recorded — a frosted surface re-samples on each animated frame and
strobes on a translucent window (`styles.css:36-65`). Glass is a default with one owner: 29% tint, sidebar only,
fade zero in both appearances, resolved by the code the renderer and Electron's first paint share, and a saved
choice always wins (`apps/shared/src/translucency.ts:129-141`, `DESIGN.md:139-146`).

**Our state:** DA's glass is rebind-only by construction — no literals, no app class names, so one rule repaints
menus, dialogs, the composer and the right panel — and bounded to surfaces that do not scroll
(`da:packages/ui-theme/src/glass.css:1-26`, asserted at `da:packages/ui-theme/src/glass.test.ts:11-21,51`). Its
reduced-transparency block is stricter than HA's: it zeroes the frost, sets `--da-menu-blur: none`, moves menu
and composer fills to the opaque card and kills every `backdrop-filter`, with a test that fails any blur left in
it (`glass.css:53-63`, `glass.test.ts:39-44`).

**Contract — an accent is contrast-repaired, not clamped.** Eight swatches plus `custom:#rrggbb`, resolved
against the rendered mode at the moment of the pick (`apps/desktop/src/themes/accents.ts:1-30`). Any importer —
a skin, a VS Code theme, a re-tint — repairs its seed against the surface it paints by walking **OKLCH lightness
only**, because sRGB mixing toward white "drags chroma down with it" and a brand blue reads washed
(`apps/desktop/src/themes/color.ts:289-330`); the floor is 4.5 at all three importers (`retint.ts:42,128`,
`skin.ts:26,70`, `vscode.ts:27,291`) and again on the primary/solid pair (`themes/context.tsx:372`).

**Our state:** absent. No accent token, no repair: `--da-primary` is a static per flavor
(`da:packages/ui-theme/src/tokens.css`), the appearance surface holds exactly Theme + Glass
(`da:apps/web/app/features/settings/ui/appearance-settings-page.tsx:22-32`), and grep for `oklch` outside
`tokens.css`/`themes/` finds no lightness walk. Token changes need an explicit decision (`AGENTS.md`), so §7
keeps this a **Decide**.

**Contract — two independent type scales.** Window zoom (UI Scale, 100%) and chat text size (110%, transcript
and composer editors only) are separate; conversation size and line-height derive *inside* the transcript from
root base tokens, so the sidebar, settings and pane geometry never move and CSS zoom is never nested
(`DESIGN.md:370-378`).

**Our state:** DA has the second half only — the size and line-height tokens are consumed inside the markdown
surface (`da:packages/ui-primitives/src/markdown/MarkdownText.module.css`) — and no UI-scale control (grep
`UI Scale` under `da:apps/web`: no match). A browser already zooms the window, so the missing half is the
*chat-only* multiplier.

## 2. The shell and its panes

**Contract — four surface classes, one job each; a pane is a pane.** Chat is home; pages are durable
destinations; route overlays are short tasks that return to the previous route; panes are working context whose
state survives hiding and chat switches (`DESIGN.md:46-64`). Navigation must preserve context: a background
completion, a tool result or a project refresh may move badges and caches but must not replace the foreground
transcript or steal focus (`DESIGN.md:76-78`). A new pane kind joins the shell's own tab strip rather than
bringing a second one — when previews became layout-tree panes, the rail's private strip (its own height, close
menu, label casing) was deleted (`apps/desktop/src/app/chat/preview-tile.tsx:1-13`).

**Our state:** the shell is sidebar + conversation + a right rail with exactly one tab, Changes
(`da:apps/web/app/components/layout/right-rail-tabs.ts:1-20`), whose comment records why: no browser file-read
surface, the plan lives in the composer, jobs moved to the header popover. There are no tabs, splits, windows or
layout modes and no preview, files or terminal pane, so the pane rules have no subject. B15 (files service +
rail tab) is queued and is the prerequisite for UI-9.

**Contract — Hide is not Close for a stateful pane.** A zone holding a browser/HTML preview or the terminal
offers Hide: the body stays mounted and inert, keeping unsaved form input, timers, scroll position and the
agent's `drive_preview` automation target; only the tab's × releases the page or shell (`desktop.md:234`). A
layout says what is on screen — applying one opens every pane it places and closes the ones it leaves resting
(`desktop.md:325-336`) — and `Cmd/Ctrl+W` closes the focused tab except over an interactive terminal
(`desktop.md:320`).

**Our state:** nothing to hide: one route per session, one rail, and no pane a layout could place.

**Contract — the browser build is a first-class variant with enumerated deviations.** Composer controls keep
44px targets on coarse pointers, and below the two-target width budget the context menu and Send take separate
rows rather than clipping (`DESIGN.md:271-279`). Every coarse-pointer block in `styles.css` must be scoped to
`html[data-hermes-desktop-host='browser']`, and a test enforces both that scoping and that clickable-row text
selection is browser-only (`apps/desktop/src/touch-styles.test.ts:73-95`). What a browser cannot do is stated
rather than faked: global shortcuts, always-on-top overlays, OS-window inspection, external-terminal launch and
the updater stay in Electron (`desktop.md:127`), and a plain-HTTP origin loses microphone, clipboard reads and
system notifications, with the surfaces saying so instead of opening (`desktop.md:100-105`).

**Our state:** DA is browser-only, so the rule transfers and the list inverts — with no native tier to fall back
to, a missing browser capability here is silent rather than announced. Responsiveness is container-driven: the
composer card is a size container collapsing at 750px
(`da:packages/client-chat/src/ui/chat-composer.module.css:23-25,95`) and the deliverables grid drops to one
column below 620px (`da:packages/client-chat/src/ui/chat-deliverables-card.tsx:16-18`). Clipboard is the one
place DA already tells the truth — `writeClipboard` never claims success on a denied permission
(`da:packages/ui-primitives/src/clipboard.ts:1-23`).

## 3. Composer mechanics

**Contract — what a send while busy does is a backend policy.** The owner's configuration names one of
`interrupt | queue | steer`, read as a backend config snapshot rather than a persisted desktop preference
(`apps/desktop/src/store/busy-input-mode.ts:1-16`). Steering is gated to text-only, non-empty, non-slash input
with no server-side status, because attachments cannot ride a redirect and a slash command executes rather than
steers (`apps/desktop/src/store/composer-queue.ts:176-183`).

**Our state:** DA has the three verbs on the wire — `remove | steer | edit` with typed refusals
(`queue-item-not-found`, `steer-unavailable`) at `da:packages/contracts/src/wire/index.ts:325-331` — and no
*mode*: which verb a bare send takes is not configurable, so a reader cannot ask for queue-by-default. D2 owns
the model picker that would sit beside such a control; the mode itself is not queued.

**Contract — the queue drains level-triggered, and a park is the one exception.** A reconnect remounts the
composer and swallows the busy→idle edge, so draining is level-triggered on
`!busy && !parked && queueLength > 0`, with one drain lock serializing sends
(`apps/desktop/src/store/composer-queue.ts:703-733`,
`apps/desktop/src/app/chat/composer/hooks/use-composer-queue.ts:196,492-552`). `parked` is the deliberate
exception: an explicit Stop/Esc means halt, so nothing auto-fires and entries stay until the reader resumes,
sends, edits or deletes them; the park re-homes with its entries if the backend re-mirrors the queue to another
key (`composer-queue.ts:657-666`). Four failed auto-drains toast and leave the entry queued, and the count
persists so a restart does not replay the ladder (`composer-queue.ts:59-64,733`). The panel mirrors the state
machine in its props: resume, a discard for a turn the gateway lost across a restart, and a steer affordance
that is *absent* — not disabled — when the host has no steer path
(`apps/desktop/src/app/chat/composer/queue-panel.tsx:12-35`).

**Our state:** the queue lives on the host with the same three verbs, and the dock carries copy for each plus a
typed notice for a non-text row (`da:packages/client-chat/src/ui/chat-queue-dock.tsx:24-53`). Stop still calls
`session.abort`, and abort still **withdraws every queued input** (`da:packages/host-session/src/lifecycle.ts`),
so the page captures the view's queue and its own unacknowledged echoes *before* the call and parks them
client-side (`da:apps/web/app/features/ai/hooks/use-session-commands.ts:143-205`;
`da:packages/client-chat/src/composer-parked-store.ts:1-18`). The park is memory-only by decision: the owner
withdrew the rows, so a reload loses nothing the host still had. Resume walks rows in order and stops at the
first refusal, leaving the rest parked (`da:apps/web/app/features/ai/hooks/use-session-submit.ts:313-315`). Not
carried: the auto-drain attempt counter and its toast.

**Contract — a send is journaled at Enter, before anything async, and never re-sent on its own.** The gap is
between "the composer cleared" and "`prompt.submit` was written" (session resume or create, attachment sync);
closing the window inside it lost the words entirely. Each send is written synchronously at Enter and retired
when its outcome is known; an entry no live page holds is restored as the draft with its retry identity under
the same submission id, a seven-day TTL bounds it, a Web Lock marks the owning page so a second window does not
offer the same send, and a send the owner already admitted is dropped rather than shown twice
(`apps/desktop/src/store/composer-outbox.ts:1-26,25,41`).

**Our state:** journaled at Enter as its own store beside the draft
(`da:packages/client-chat/src/composer-outbox-store.ts:1-40`), written before the call
(`da:apps/web/app/features/ai/hooks/use-session-submit.ts:183-224`), restored behind a one-line "Not sent"
notice with Retry and Dismiss (`da:packages/client-chat/src/ui/chat-composer-outbox-notice.tsx`). Two mechanisms
are declined with reasons in the file: no seven-day TTL (one entry exists only between an Enter and its answer)
and no Web Lock (one local user, one tab; `AGENTS.md` rules out a second client). The journal also stops being
durable once the request is dispatched, because the wire's `submit` answers when the *run* settles — otherwise a
placed send would offer itself back as "Not sent".

**Contract — the status stack above the composer has one disclosure rule.** Groups start collapsed except todos;
progress updates and queue pause/resume preserve the reader's choice; error banners meet the stack's top edge
without a blank strip; file and preview links stay at the bottom below the queue; one centred ridge hides and
reveals the whole stack with a drawer slide, persisted per conversation and owner; hidden sections stay mounted
but inert so their disclosure survives; reduced motion is instant (`DESIGN.md:408-433`).

**Our state:** the stack is real and wider than HA's — plan panel and toggle, goal bar, queue dock, outbox
notice, model picker, reasoning control, permission chip, Code Mode strip, stats dock
(`da:packages/client-chat/src/ui/chat-composer-stack.tsx:8-30`) — but it does not persist disclosure: those
components hold component state and reference no storage (grep `localStorage|stored` in
`chat-composer-stack.tsx`, `chat-plan-panel.tsx`, `chat-queue-dock.tsx`: no match), and there is no whole-stack
collapse.

## 4. Transcript rows and rendering

**Contract — the streaming pipeline is bounded at four points.** `tailBoundedRemend` repairs only the unfinished
tail so a partial cannot break the parse (`apps/desktop/src/components/assistant-ui/markdown-text.tsx:116-125`);
KaTeX goes through a memoizing plugin so cost tracks *new* equations rather than equations × tokens-per-second
(`:66-81`); Shiki imports every grammar and theme, so it is loaded on first markdown mount and a fence takes a
plain path until it lands (`:83-110`); past 200,000 characters the text degrades to line-chunked plain text with
`content-visibility` instead of a parse (`:565-586,818`).

**Our state:** `da:packages/client-chat/src/ui/chat-markdown.tsx:9-45` is the equivalent streaming surface — a
50ms coalescing window, a streaming caret, a `compact` tier for reasoning. The fence card is arguably ahead:
three arms, the streaming one re-tokenizing only appended text from saved grammar state behind a stream-stable
key (`da:packages/ui-primitives/src/markdown/code-block.tsx:1-45`). Two gaps: no character cap (UI-15), and no
memoizing math plugin — KaTeX is a dependency with no cache keyed by equation source
(`da:packages/ui-primitives/src/markdown/katex.tsx`, `tex.tsx`).

**Contract — model text is repaired before it is rendered.** A half-arrived reasoning tag (`<thin`) at a block
boundary is held back one frame so the block cannot paint and erase, scoped to prefixes of the known tag names
so `<div` still renders (`apps/desktop/src/lib/markdown-preprocess.ts:19-30`). Private-use citation markers are
stripped whole and never invented into links, while a bare `[3]` survives only when a `Sources` section after
the last header lists it (`:181-215`). `MEDIA:` lines are transformed *before* markdown so the link component
can route them to image/video/audio/file renderers, and `previewOnly` makes media and directives inert for
history written on another machine (`markdown-text.tsx:873-895`).

**Our state:** DA's wire carries reasoning as its own `thinking` field, so HA's think-tag scrub has no
counterpart and is not needed (`da:packages/client-chat/src/ui/chat-message-list.test.tsx:20-23`). There is no
citation-marker repair (grep `citation|citeturn` under `da:packages/ui-primitives/src` and
`da:packages/client-chat/src`: no match) and no foreign-history inertness flag, because DA's client is always
the one that rendered the transcript.

**Contract — a paragraph, one claim.** A paragraph that is exactly one `::name{...}` directive renders as that
plugin's component; unclaimed directives stay prose; the claim check subscribes to the registry, so a hot-loaded
plugin upgrades already-rendered directives in place (`markdown-text.tsx:588-625`).

**Our state:** DA has no directive-claiming channel. `chat-message-list.tsx` is a typed row switch over a
derived row model — command rows, model retries, folds, process groups — anchored by entry id rather than
message index (`da:packages/client-transcript/src/rows.ts:1-10`). That is a stronger typing story than a
markdown-paragraph hook, and it is why UI-8 is a product decision rather than a port.

**Contract — one row cannot take the app down.** `MessageRenderBoundary` wraps each turn: it catches the store's
transient index-out-of-bounds race (a subscriber reading one slot past a shorter list during a session switch or
reconnect replay), retries up to five times on a timer rather than rAF, and resets only on a `resetKey` that
changes with the list's *structure* — not with content length, which was measured at 540 wasted block renders
per sample while two threads streamed
(`apps/desktop/src/components/assistant-ui/message-render-boundary.tsx:1-60`). A second test pins that a new
callback identity does not remount a settled message (`thread-remount.test.tsx:56-63`).

**Our state:** rows are keyed (`da:packages/client-chat/src/ui/chat-message-list.tsx:641-666,851-896`) but
nothing contains a throw: the only boundary in the tree is the route one, which replaces the whole app surface
with "Oops!" (`da:apps/web/app/root.tsx:179`). A malformed tool payload or a component bug in one row therefore
costs the conversation, and the draft in the composer with it.

## 5. Inline widgets and the preview driver

**Contract — a tool result that is a panel wears one shell.** `WIDGET_SHELL_CLASS` is one radius rung above the
composer, one mode-derived fill, no border; the file records the drift it ended — clarify sat on a 2px radius
you could only see by its hairline, the artifact card on a hardcoded 10px over nothing — and actions sit outside
the panel, below it (`apps/desktop/src/components/chat/widget-shell.ts:1-13`, `DESIGN.md:386-390`).

**Our state:** no DA component renders an iframe, and the nearest equivalent is per-card CSS
(`da:packages/client-chat/src/ui/chat-deliverables-card.module.css`) rather than shared geometry. The delivery
card states its own gap: no preview control and no preview destination, because the host has no document-preview
tab (`da:packages/client-chat/src/ui/chat-deliverables-card.tsx:20-33`).

**Contract — `::preview` is a live document with a one-way gate out.** A sandboxed iframe with `allow-scripts`
and deliberately **no** `allow-same-origin`: scripts run, the document cannot reach the app, its cookies,
storage or bridge; the doc arrives by `srcdoc` from a bridge read, so single-file HTML is fully live and
relative siblings do not resolve. Size is content-driven through an injected `postMessage` tagged with a
per-mount token; height tracks within 120–1200px and width is adopted once, so a fixed widget shrink-wraps while
a fluid page stays column-wide. A theme prelude injects the resolved tokens, colour scheme and font first
(`apps/desktop/src/components/assistant-ui/inline-preview-directive.tsx:11-52`). Widgets talk back only through
`window.hermes.send(prompt)` (or `data-hermes-send`), which routes as a user turn typed `display_kind=hidden`:
the row is durable, no bubble renders, the prompt is token-gated, capped and throttled to 1s, and an
over-length, throttled or undeliverable intent resolves `{ ok: false, error }` instead of being truncated
(`:37-47,84-89,531`).

**Our state:** absent, and architecturally so: no agent-facing surface for a live document — `present` produces
a card, not a page — and no sandbox policy to inherit. The two source matches for `iframe` are a CSS reset entry
(`da:apps/web/app/styles/preflight.css:132`) and a clipboard comment. UI-8 is a **Decide**, not a port.

**Contract — the pane is addressable by the agent with stable refs.** `desktop_preview` opens, closes and reads
a page in the pane (`tools/preview_tool.py:1-8,73`, `tools/open_preview_tool.py:1-8`); `drive_preview`
inventories clickable/typable things as legible refs (`btn-sign-in`) that survive re-renders and die only on
navigation — after which the tool says the ref is stale — and answers later calls with a **delta**
(`added`/`changed`/`removed`/`rebound`) rather than the whole list (`tools/drive_preview_tool.py:1-8,67-90`).
`annotate_preview` puts *lasting* marks on it, bound to elements rather than coordinates, so they ride scrolls
and vanish with their element (`tools/annotate_preview_tool.py:1-18`). All three are `desktop_ui`-only and open
the pane for the window that asked without stealing focus from a background session.

**Our state:** no pane, no ref vocabulary, no tool. The transferable parts are the ref/delta protocol and
"annotations bind to elements, not coordinates" — not the Electron bridge, which DA's single transport replaces
with its own request/respond pair. `unverified`: HA's human-side "Add N comments" pipeline (a cropped screenshot
per pin, redaction of password/secret-shaped attributes, grouping by DOM subtree — `desktop.md:235`) lives in
the renderer. Not measured: no file proves the redaction or grouping order; the Electron main-process
side was not read.

## 6. Accessibility

**Contract — one focus treatment per control, and forced colors gets one system outline.** Each control has one
ring, outline or field border; a native outline is suppressed only when a visible replacement exists; in
forced-colors mode one system-colour outline goes on the focused control (or its field wrapper) and never on
unfocused rows or containers; a picker's input and selected-row outlines stay inset so clipping cannot cut them
(`DESIGN.md:588-603`). The renderer implements it once for the field chrome, adorned inputs included, and leaves
independent trailing buttons their own indicator (`apps/desktop/src/styles.css:1571-1578`).

**Our state:** DA has the first half: `focus.css` declares one ring width, one `:focus-visible` fallback naming
the alias rather than a literal, and a pointer-modality suppression that zeroes only ring paint, never elevation
or a selected border (`da:packages/ui-theme/src/focus.css:1-27`, asserted at `stylesheets.test.ts:36-51`). It
has none of the second half: no `forced-colors` block anywhere, so UI-11 stands.

**Contract — coarse pointers get real targets, and keyboard ownership follows focus.** Touch surfaces get 44px
targets and the composer's collapse stages budget the real control size, dropping to two rows rather than
clipping (`DESIGN.md:271-279`); the focused surface wins its keys and shell shortcuts may not steal a terminal's
or editor's bindings (`DESIGN.md:526-530`); `Esc` closes every dismissable overlay (`DESIGN.md:606-607`).

**Our state:** DA's composer collapses on its own size container rather than a global pointer query
(`da:packages/client-chat/src/ui/chat-composer.module.css:23-25,95`) — a stronger rule, because a narrow desktop
window gets the same treatment as a phone. There is no global keybinding layer to police, so focus ownership has
no subject yet (D2 owns the shortcut registry).

## 7. Candidates

Ranked by severity × frequency ÷ effort. Ids are stable from pass 1. Four pass-1 ids left this page
for `ui-interactions-and-surfaces.md`: UI-3 (palette) is queued as D2 and covered in §1 there; UI-4
(background-completion attention) is carried as UIX-1 and UIX-6; UI-7 (large paste) is carried as UIX-8;
UI-12 (first-run copy) is carried as UIX-9.

1. **UI-11 A forced-colors focus treatment.** *Difference:* a high-contrast reader sees one system-colour
   outline on the focused control instead of a themed ring the OS palette has flattened. *Evidence:*
   `apps/desktop/src/styles.css:1571-1578`, `DESIGN.md:596-598`; zero `forced-colors` matches under
   `da:packages/ui-theme`, `da:apps/web/app/styles`, `da:packages/ui-primitives/src`. *Lands:* a block in
   `da:packages/ui-theme/src/focus.css`, one rule per primitive that suppresses a native outline, one assertion
   beside the pointer-modality test. **S**, risk low. **Adopt.**
2. **UI-14 One render boundary per transcript row.** *Difference:* a component throw or a malformed row costs
   that row, not the conversation and the draft in it. *Evidence:*
   `apps/desktop/src/components/assistant-ui/message-render-boundary.tsx:1-60` (structural `resetKey`, five
   timed retries, transient-error matcher), `thread-remount.test.tsx:56-63`; DA's only boundary is the route's
   (`da:apps/web/app/root.tsx:179`). *Lands:* a small class boundary in `da:packages/client-chat/src/ui/`
   wrapping each row in `chat-message-list.tsx`, keyed on the derived row's structural signature. **S–M**, risk
   low. **Adopt.** Carry the bounded retry; DA has no indexed lookup to special-case.
3. **UI-15 A bound on rendering one enormous message.** *Difference:* a 300k-character dump renders as chunked
   plain text in bounded time instead of re-parsing markdown on every paint. *Evidence:*
   `apps/desktop/src/components/assistant-ui/markdown-text.tsx:565-586,818`; DA's only cap is 20k for JSON
   (`da:packages/ui-primitives/src/json-block.tsx:9`), nothing for prose (grep `200_000|content-visibility`
   under `da:packages/ui-primitives/src`, `da:packages/client-chat/src`: no match). *Lands:* a threshold arm in
   `da:packages/ui-primitives/src/markdown/MarkdownText.tsx` reusing the plain renderer. **S**, risk low.
   **Adopt.**
4. **UI-16 The composer stack's disclosure is per conversation and survives hiding the stack.** *Difference:*
   a reader who collapses the plan block keeps it collapsed through a progress update, a queue pause and a
   whole-stack hide; today every group resets with its component. *Evidence:* `DESIGN.md:408-433`; DA's stack
   stores nothing (`da:packages/client-chat/src/ui/chat-composer-stack.tsx`, `chat-plan-panel.tsx`,
   `chat-queue-dock.tsx`: no storage reference) and has no stack-level hide. *Lands:* one store beside
   `da:packages/client-chat/src/chat-scroll-position-store.ts`, keyed by session, plus the ridge control on
   the composer's top edge. **S**, risk low. **Improve.**
5. **UI-10 A contrast-repaired accent seed.** *Difference:* a user accent (or imported palette) stays readable
   on the surface it paints without losing its chroma. *Evidence:*
   `apps/desktop/src/themes/color.ts:289-330`, `ACCENT_MIN_CONTRAST = 4.5` at three importers plus
   `themes/context.tsx:372`; DA has no accent and no lightness walk. *Lands:* `da:packages/ui-theme/src/tokens.css`
   plus a small `oklch` helper and one test walking each flavor's primary against its surface. **S**, risk
   medium — **Decide:** it changes tokens (`AGENTS.md`), and it only pays off with an accent picker, a second
   decision.
6. **UI-8 A transcript widget channel: sandboxed live HTML with a governed talk-back.** *Difference:* a tool
   result can be an interactive form, chart or small app, and can send one prompt back with an ack or a typed
   failure. *Evidence:* `apps/desktop/src/components/assistant-ui/inline-preview-directive.tsx:11-52` (opaque
   origin, `srcdoc`, size protocol, theme prelude, `{ ok: false, error }` intents); DA renders no iframe and has
   no directive claim (§4). *Lands:* one more row arm in `chat-message-list.tsx`, a new `chat-html-widget.tsx`,
   a directive shape in `da:packages/contracts`, and a sandbox decision. **L**, risk high. **Decide:** does DA
   want model-authored UI inside the transcript, and is `allow-scripts` with an opaque origin the envelope?
7. **UI-9 An agent-addressable preview pane.** *Difference:* the agent opens a page, inventories it by ref,
   clicks and types, and gets a delta back — the difference between "here is the code" and "I checked the
   form". *Evidence:* `tools/drive_preview_tool.py:1-8,67-90`, `desktop.md:234` (a hidden pane keeps its
   automation target); DA has no pane and no agent-facing surface (§5). *Lands:* after B15, a second pane kind
   plus a tool in `da:packages/host-tools` and a wire request/respond pair. **L**, risk high. **Decide:** B15
   is the prerequisite; carry the ref/delta and element-bound annotations, not the bridge.
8. **UI-13 Diverge: the transcript stays a component tree, never a painted terminal.** HA's *dashboard* chat
   tab embeds the real TUI behind a PTY and paints its ANSI cells through xterm, because HA already had a TUI
   to reuse (`website/docs/user-guide/features/web-dashboard.md:142-153`). DA's rows are typed, keyed and
   tested per kind (`da:packages/client-transcript/src/rows.ts`, `layout.ts`); copying the PTY path would trade
   that for a renderer. Recorded so a later session does not "unify" them. **Diverge.**

Verdict tally: **Adopt 3** (UI-11, UI-14, UI-15), **Improve 1** (UI-16), **Decide 3** (UI-8, UI-9, UI-10),
**Diverge 1** (UI-13), **Reject 10** (the Rejected list).

Already queued, never re-proposed: the files service and rail tab (B15); the team board (DSR-D5); the shortcut
registry with its reference dialog and the `/model` and `/permission` composer rows (D2); settings parity (D3);
the DPR-aware hairline (DSR-15); the tool-row status dot (DSR-17); the exit capsule's signal (DSR-18); the
Turn-status duplicate summary (TR-1). The archive Undo toast and double-Escape stop (QW4) and the 100-turn tail
cap (DSR-16) landed on 2026-11-10
(retired notes corpus, git history).

## Landed since pass 1

| Id | Commit | The contract it now honours |
| --- | --- | --- |
| UI-1 | `c8d6647` | Stop parks instead of discarding: the page captures the view's queue and its own echoes *before* `session.abort`, holds them in a paused strip with Resume, per-row Edit and Delete, and nothing auto-fires (`da:apps/web/app/features/ai/hooks/use-session-commands.ts:143-205`, `da:packages/client-chat/src/composer-parked-store.ts:1-18`). No wire change: `updateQueue` gained no pause/resume arm. |
| UI-2 | `c8d6647` | A send is journaled at Enter, before the call, and restored as the draft behind a "Not sent" notice with Retry; never re-sent on its own (`da:packages/client-chat/src/composer-outbox-store.ts:1-40`, `da:apps/web/app/features/ai/hooks/use-session-submit.ts:183-224`). TTL and Web Lock declined, with reasons in the file. |
| UI-5 | `c8d6647` | Reading position is distance from the tail, stored per session and restored when that session opens (the scrollport keys its restore effect on the conversation id), so only a session left at the bottom keeps following (`da:packages/client-chat/src/chat-scroll-position-store.ts`; consumed at `da:packages/client-chat/src/ui/use-chat-scrollport.ts:70-85`). |
| UI-6 | `c8d6647` | Up/down in an empty composer walks a per-session ring of twenty prompts; the trigger menu keeps the arrows and a modifier stays with the caret (`da:packages/client-chat/src/composer-history-store.ts`). |

## Rejected

- **VS Code Marketplace theme import** (`desktop.md:457`): a network marketplace, a converter and a third palette
  source for one user. Two flavours are a decision, not a gap.
- **CLI skins as desktop palettes** (`features/skins.md`): a terminal palette plus ASCII banners; DA has no TUI.
- **HUD, Quick Entry, tray, global hotkeys, tap-to-summon** (`desktop.md:338-420`): window-manager integration; a
  browser tab cannot own a global chord.
- **Multi-window, pop-out sessions, pane splits, the layout editor** (`desktop.md:315-336`): one window, one
  conversation; a layout tree with no second surface to justify it.
- **Bot Mode's roster and group rooms** (`desktop.md:490-545`): a multi-profile product surface.
- **i18n across six catalogues with RTL** (`DESIGN.md:557-569`, `desktop.md:551`): a per-string tax to pay only
  when there is a second language requirement.
- **A custom find bar** (`desktop.md:240`): the browser's own find already searches the rendered DOM; HA needs
  one because Electron's menu has no find affordance.
- **The Memory Graph / Star Map** (`desktop.md:376-378`): a second visualization product over memory data DA
  does not model.
- **`/rollback` and its diff preview** (`checkpoints-and-rollback.md`): a shadow-git snapshot with an
  agent-write ledger that preserves hand-edits — a checkpoint store first, a UI second. DA's `checkpoint`
  vocabulary already means a compaction checkpoint (`da:packages/contracts/src/session/index.ts:120-123`).
- **Voice, wake word, pets, HUD ambient surfaces** (`features/voice-mode.md`, `features/wake-word.md`):
  microphone ownership, provider keys and a full-duplex model — a product decision, not a UI port.
- **The dashboard's chat tab** is recorded as the **Diverge** in UI-13, so a later session does not reopen it.

## Open questions

- **Accents (UI-10):** is one accent colour worth a token change plus a picker, or do two fixed flavours stay?
  The `AGENTS.md` token rule makes this the user's call, not a patch.
- **Widgets (UI-8):** does model-authored HTML belong in a local single-user transcript, and if so is
  `allow-scripts` with an opaque origin the accepted envelope?
- **Preview (UI-9):** B15 delivers a document preview for humans. Does the agent get an addressable pane in the
  same change, or is that a decision after B15?
- **A human terminal pane:** DA has six `terminal_*` tools and no terminal surface. Is a human shell in the
  browser wanted, or is the agent's PTY the whole requirement?

## Where HA's docs and code disagree

Measured at `109fd8161a`; everything else this page cites reproduced.

1. **Queue ownership is stated unconditionally.** `desktop.md:236` says "the queue itself lives on the gateway,
   so it survives an app or gateway restart and every window … sees the same list", but
   `apps/desktop/src/store/composer-queue.ts:11-28` keeps the queue in the renderer whenever the owner did not
   negotiate the canonical wire (`serverOwnsComposerQueue`), and the panel's props are written for both
   (`apps/desktop/src/app/chat/composer/queue-panel.tsx:22-27`: "Absent on non-canonical hosts").
2. **The preview pane is documented as a human surface only.** `desktop.md:235` describes the Annotate flow
   (click, note, numbered pins, **Add N comments**), while the code also exposes agent-side marks —
   `annotate_preview` with `add`/`hold`/`remove`/`clear` over the same refs
   (`tools/annotate_preview_tool.py:1-18`) — which no page documents.

## Sources

| HA file | Lines | What it establishes |
| --- | --- | --- |
| `apps/desktop/DESIGN.md` | 25-78 | principles; surface classes; no focus steal; one action one home |
| | 80-163 | elevation pairs, the one menu painter, z ladder; glass; stroke tokens and the two literals |
| | 271-279, 370-433 | coarse-pointer targets and collapse stages; two type scales; widget shell; stack disclosure |
| | 484-530, 557-607 | motion; keyboard ownership; i18n; focus, forced colors, Esc |
| `apps/desktop/src/styles.css` | 24-65, 127-160, 282-290, 1571-1578 | blanket motion and transparency gates; `@theme inline`; z values; the forced-colors outline |
| `apps/desktop/src/themes/context.tsx`, `accents.ts`, `color.ts` | 294-380, 1-30, 289-330 | palette computed to `--dt-*`; eight swatches; the OKLCH repair |
| `apps/desktop/src/themes/retint.ts`, `skin.ts`, `vscode.ts`, `presets.ts` | 42/128, 26/70, 27/291, 1-24, 68-435 | the 4.5 floor at three importers; twelve palettes |
| `apps/shared/src/translucency.ts` | 129-141 | 29% tint, sidebar only, one resolver |
| `apps/desktop/src/store/busy-input-mode.ts` | 1-16 | interrupt/queue/steer as a backend snapshot |
| `apps/desktop/src/store/composer-queue.ts` | 11-28, 59-64, 176-183, 657-666, 676-733 | ownership; the persisted attempt count; the steer gate; park re-homing; `shouldAutoDrain` |
| `apps/desktop/src/store/composer-outbox.ts` | 1-26, 25, 41 | the send journal, its TTL and its Web Lock |
| `apps/desktop/src/app/chat/composer/hooks/use-composer-queue.ts`, `queue-panel.tsx` | 196, 492-552; 12-35 | the drain lock; resume, discard-lost, steer hidden when absent |
| `apps/desktop/src/app/chat/preview-tile.tsx` | 1-13 | a preview is a layout-tree pane, one tab strip |
| `apps/desktop/src/components/assistant-ui/markdown-text.tsx` | 66-125, 565-625, 818, 873-895 | math memo; lazy Shiki; tail-bounded remend; cap and fallback; directive claims; MEDIA and `previewOnly` |
| `apps/desktop/src/lib/markdown-preprocess.ts` | 19-30, 181-215 | tag hold-back; citation markers and the Sources anchor |
| `apps/desktop/src/components/assistant-ui/message-render-boundary.tsx`, `thread-remount.test.tsx` | 1-60, 56-63 | per-turn boundary, structural reset, five retries; mount stability |
| `apps/desktop/src/components/chat/widget-shell.ts` | 1-13 | `WIDGET_SHELL_CLASS` |
| `apps/desktop/src/components/assistant-ui/inline-preview-directive.tsx` | 11-52, 84-89, 531 | opaque origin, size protocol, theme prelude, intents, sandbox |
| `apps/desktop/src/touch-styles.test.ts` | 73-95 | browser-host scoping of coarse-pointer and selection rules |
| `tools/preview_tool.py`, `open_preview_tool.py`, `drive_preview_tool.py`, `annotate_preview_tool.py` | 1-8, 73; 1-8; 1-8, 67-90; 1-18 | the pane's verbs, refs and deltas, element-bound marks |
| `website/docs/user-guide/desktop.md` | 37-45, 100-105, 127 | the Webapp variant; secure-context losses; native-only list |
| | 222-240 | chat surfaces; Hide vs Close; comment mode; queue and history; reading position |
| | 315-336, 443-478, 546-552 | tabs, panes, modes, layouts; settings; palette and shortcuts |
| `website/docs/user-guide/features/web-dashboard.md` | 142-153 | TUI-in-PTY chat |
| `website/docs/user-guide/features/skins.md`, `voice-mode.md`, `wake-word.md`; `user-guide/checkpoints-and-rollback.md` | — | the rejected surfaces |
| `da:packages/ui-theme/src/theme-contract.test.ts`, `stylesheets.test.ts` | 52-141, 36-75 | tiers, literals, one motion block; the focus sheet |
| `da:packages/ui-theme/src/focus.css`, `motion.css`, `glass.css`, `glass.test.ts`, `z-ladder.test.ts` | 1-27, 1-33, 1-63, 11-21, 39-44 | the focus rule; durations; glass rebind; zero blur; the ladder |
| `da:packages/ui-theme/src/index.ts` | 13-16 | two flavours and the legacy fold |
| `da:apps/web/app/components/layout/right-rail-tabs.ts` | 1-20 | one rail tab, and why |
| `da:apps/web/app/features/ai/hooks/use-session-commands.ts`, `use-session-submit.ts` | 143-205; 183-224, 313-315 | Stop captures then parks; the journal at Enter and the resume walk |
| `da:packages/client-chat/src/composer-parked-store.ts`, `composer-outbox-store.ts` | 1-18, 1-40 | the park is a client fact; the journal and its declined arms |
| `da:packages/client-chat/src/ui/chat-queue-dock.tsx`, `chat-composer-stack.tsx` | 24-53, 8-30 | the dock's verbs and paused copy; the stack's surfaces |
| `da:packages/client-chat/src/ui/chat-markdown.tsx`, `chat-message-list.tsx` | 9-45, 641-666, 851-896 | the 50ms window; keyed rows with no boundary |
| `da:packages/ui-primitives/src/markdown/code-block.tsx`, `clipboard.ts` | 1-45, 1-23 | three fence arms; the honest clipboard fallback |
| `da:apps/web/app/root.tsx`, `settings/ui/appearance-settings-page.tsx` | 179, 22-32 | the only error boundary; Theme + Glass |
| `da:packages/client-chat/src/ui/chat-deliverables-card.tsx`, `chat-composer.module.css` | 16-33, 23-25, 95 | no preview destination; the size container |
