# Task-derived worktree names

Status: draft
Date: 2026-11-22
Author: Yotam Elkaslasy

Tracking: [issue #195](https://github.com/yotamelkaslasy/durable-agents/issues). This design **revises, not reverses**, Decision 2 of [New-session worktree control](2026-11-18-new-session-worktree.md) (lines 153–154). It is a draft for `/egm-review`; no implementation is authorized, and neither #195 nor this design authorizes Continue in this worktree → New session.

## Overview

A requested first-submit checkout is named `<slug>-<suffix>` instead of `wt-<8 hex>`. The slug is at most five lower-case ASCII words from the first prompt text; the suffix is twelve lower-case hex digits of the public session UUID; empty or unusable text yields `wt-<suffix>`. Branch and directory remain `<root>/.agents/worktrees/<name>`. The admission, approval, recorded-directory ownership, failure retention and submission receipt are unchanged.

## The Problem

- The name comes only from the public session UUID at `apps/backend/src/open/session-checkout.ts:103`; the request (`SessionCheckoutRequest`, `:65-70`) has no task text, and both binder call sites pass only the conversation id, call context and flag (`apps/backend/src/wire/session.ts:71`, `:92`). A reader gets `wt-1a2b3c4d`, not a name they recognise.
- Decision 2 fixed that name (`docs/designs/2026-11-18-new-session-worktree.md:153-154`). Its neighbours—one admission before the journal, the approved card, the recorded directory as the only ownership proof, no adoption, retained failure, receipt—must survive (`:150-160`, `:465-540`, `:645-703`).
- A suffix appended only when the base slug is taken cannot be retry-stable: after a creation whose directory commit failed, the branch exists, so the same request recomputes a different name, defeats the own-directory comparison (`session-checkout.ts:105`, `:131`) and can allocate a second checkout. The suffix must not depend on repository state or any other read.
- An attachment-only submit is legitimate (`packages/host-gateway/src/gateway.ts:852-857`), so "the first prompt is text" is not an invariant.

## Goals

1. A created name is recognisable from the first prompt and unique to its session.
2. Derivation is pure over the public session id and first prompt text: no repository read, clock, random source, title or attachment.
3. The name is bounded, Git-safe and collision-resistant; an exact existing branch or path refuses instead of being adopted.
4. Every existing admission fact remains: one first-submit admission, the same order, the approval card showing the name, a recorded own path continuing, another recorded path refusing, failure retention and the receipt unchanged.
5. Naming stays inside the checkout admission; `create_worktree` and the separate Continue in this worktree capability are untouched.

## Non-Goals

- **Implementation in this change.** Documentation only: no code, test, dependency, configuration or theme edit, and no behaviour change.
- **A branch-name input, base menu or pre-submit preview.** The approval card and the existing checkout branch surface are where the name is seen.
- **Renaming or migrating existing `wt-*` checkouts.** A recorded `da.working-directory` path stays authoritative; the new name never re-identifies an old checkout.
- **Adoption, numeric probing, cleanup or a discard verb.** An exact collision refuses; the reader removes the checkout or uses another session.
- **Deriving from attachments, the generated title, transcript text, directory names or model output.**
- **A wire, approval-broker, permission-preset, refusal-vocabulary, `SessionView.checkout`, `create_worktree` or Continue-in-this-worktree change.** No new dependency, setting, host read or theme token.

## Relationship to Decision 2 (revision, not reversal)

**Stays.** The admission is still the first submit's host operation before the journal; the in-flight guard, the subagent/read-only/first-turn/root checks, the `ask` card with `Create branch <name> from HEAD`, the post-approval rechecks, the exact recorded-directory ownership test, `CHECKOUT_ALREADY_SET`, failure retention (`CHECKOUT_DIRECTORY_FAILED`, `retained`) and the `SessionView.submission` receipt keep their shipped semantics (`session-checkout.ts:74-202`, `:246-261`; `2026-11-18-new-session-worktree.md:465-540`).

**Changes.** Decision 2's name source and shape; the approval summary's name; the `wt-<8 hex>` fixtures in the checkout, integration and gateway tests. The name is still generated, never entered or adopted.

**Does not change.** No new durable document or field, no change to the submit wire, `create_worktree`, failure retention or receipts; existing checkouts are not renamed.

## Naming rule

Inputs are the public session id (the store bridge's `session-<uuid>`, read at `session-checkout.ts:91`) and the raw first-prompt `text` passed by the binder. The name is `<slug>-<suffix>`, or `wt-<suffix>` when the slug is empty.

**Suffix.** The twelve lower-case hex digits after removing the `session-` prefix and UUID hyphens, as the shipped code does at `session-checkout.ts:103` but with 12 digits instead of 8. Twelve hex is 48 bits and fixed, so no repository state enters the name.

**Slug.** NFKD, lower-case, remove combining marks (`\p{M}`), then walk code points: keep `[a-z0-9]`, make every other code point a separator, collapse runs, trim both ends. Keep at most five tokens, joined with `-`, adding a token only while the slug stays at most 40 characters; cut an oversized first token to 40 and trim a trailing separator. If nothing remains, the slug is empty. This is a **drop policy**: CJK, Cyrillic, Hebrew and Arabic text is dropped, not transliterated; Latin diacritics survive decomposition (`Café` → `cafe`), and non-decomposing Latin letters such as `ß` are separators, not `ss`.

**Bound.** `40 + 1 + 12 = 53` characters; starts alphanumeric; only `[a-z0-9-]`; no leading or trailing hyphen, path separator or `.`/`..`. The primitive's grammar is `^[a-z0-9][a-z0-9._-]{0,63}$` (`packages/host-workspace/src/git.ts:350`) and it re-checks with `git check-ref-format --branch` (`:351-355`); this rule is stricter, so the name is valid by construction.

| First prompt | Generated name |
| --- | --- |
| `Fix the login redirect loop in OAuth` | `fix-the-login-redirect-loop-<12 hex>` |
| `Café über alles` | `cafe-uber-alles-<12 hex>` |
| `feat: add --force /\ path` | `feat-add-force-path-<12 hex>` |
| `修复登录重定向`, `!! 🚀`, empty text | `wt-<12 hex>` |

## Where the name comes from

`SessionCheckoutRequest` gains one optional `firstPromptText?: string`. The binder already holds the raw `text` in both submit methods (`apps/backend/src/wire/session.ts:63-100`) and passes it at the two `sessionCheckout` calls (`:71`, `:92`). No wire or gateway change is needed: the text already crosses `packages/contracts/src/wire/index.ts:359-372` and `apps/backend/src/host-contract.ts:220-237`. The admission derives after `boundRoot` (`session-checkout.ts:95`) and before the recorded-directory check (`:105`); a `checkout: false` submit returns at `:86` and derives nothing.

- **Attachment-only.** `text` is empty, so the name is the fallback. Attachments are never read for naming; the fold happens later, inside `sessions.submit` (`packages/host-session/src/submit.ts:53`).
- **Opening or continue.** The submit contract has no separate opening-message field. Only the two submit methods call the admission; `continueRun` (`wire/session.ts:117`) and recovered-input replay (`:109-113`) never do. A future caller that requests a checkout without text gets the fallback; it must pass text through the same field to name from text.
- The page does not derive, predict or display the name before submit. The approval card and `SessionView.checkout.branch` after creation are the surfaces.

## Retry, deduplication and collision contract

- The name is pure over `(publicId, firstPromptText)`: the same session and journaled text produce the same name in any repository state.
- A retry reuses the outbox entry's `requestId` and text and never carries the checkout intent (`apps/web/app/features/ai/hooks/use-session-submit.ts:363-378`); the binder defaults the flag to false (`wire/session.ts:69`, `:89`) and the false arm returns before reads (`session-checkout.ts:86`), so it allocates nothing. Even a retry carrying `checkout: true` recomputes the same name and returns at `:105` or `:131` when the recorded own directory matches, before approval and git.
- Request-id deduplication of the submit itself is unchanged (implemented record `2026-11-18-new-session-worktree.md:529`); this design touches no submit code.
- Another recorded directory refuses `CHECKOUT_ALREADY_SET` (`session-checkout.ts:246-261`). An unrecorded checkout is never adopted, and a branch is never reused because its name looks similar.
- Different sessions with the same prompt normally get different suffixes; a 48-bit prefix collision is handled by the same exact-collision refusal. An exact existing branch or destination refuses `WORKTREE_EXISTS` from the primitive (`packages/host-workspace/src/git.ts:265-285`; `session-checkout.test.ts:457-470`); the admission does not probe for another name. A changed prompt after an unrecorded creation is a new submission, not a retry; see Open Question 5.

## Open Questions

For `/egm-review`; five at most.

1. **Suffix authority.** The public session UUID (proposed, already the checkout's owner identity at `session-checkout.ts:91`) or the submit's `requestId`? A request id adds a second identity for no ownership gain.
2. **Suffix length.** Twelve hex is proposed. Eight keeps today's short shape; thirty-two makes cross-session collision impossible but dominates the slug. Confirm 12.
3. **Non-Latin scripts.** Drop and fall back (`修复登录` → `wt-<suffix>`, proposed) or transliterate, which needs a language table and new behaviour.
4. **Exact collision.** Refuse `WORKTREE_EXISTS` (proposed) or add a deterministic numeric fallback, which cannot be retry-stable once a failed first attempt left the branch.
5. **Changed prompt after an unrecorded creation.** Refuse when any branch ends with the session's `-<suffix>` (a new ref read and ownership tag), or keep the outbox retry—same `requestId` and text—as the whole contract? Proposed: the latter, with the old branch retained for manual removal.

## Critical User Journeys (CUJs)

1. **Automatic creation.** Blank session, `auto`, first prompt `Fix the login redirect loop in OAuth`, `New worktree` checked. The host creates `fix-the-login-redirect-loop-<12 hex>`, records it and submits; the first turn runs there and the receipt retires the outbox entry.
2. **Approval.** On `ask`, the card reads `Create branch fix-the-login-redirect-loop-<12 hex> from HEAD`. Deny leaves the draft and creates nothing; approve creates that exact name.
3. **Unusable text.** An attachment-only, emoji-only or CJK-only prompt creates `wt-<12 hex>`; an attachment-only submit still journals its attachments.
4. **Retry.** A silently admitted creation leaves a recorded directory; the outbox Retry under the same `requestId` and text recomputes the same name, returns at the recorded-own-path check, and neither approves nor writes git again.
5. **Collision.** A branch with the exact generated name exists: `WORKTREE_EXISTS` names it, the draft stays, and nothing is adopted or renamed.
6. **Another directory.** A recorded different `da.working-directory` refuses `CHECKOUT_ALREADY_SET` naming that path, whatever the new name would be.

## Technical Plan (Architecture)

One pure helper owns the derivation: `deriveWorktreeName({ publicId, firstPromptText })` in `apps/backend/src/open/worktree-name.ts`. `session-checkout.ts` remains the one admission owner and calls it at the shipped name line (`:103`); the path join (`:104`), recorded check (`:105`), approval (`:117-132`), creation (`:159-165`) and directory write (`:180-197`) keep their order. The approval summary therefore carries the derived name through the existing `approvalSummary("create_worktree", { name, from: "HEAD" })`. The helper adds no read, process, dependency or state.

Compatibility: an existing checkout made under the uuid-only rule is still identified only by its exact recorded path (`:246-261`). A blank session whose recorded path was made by the old rule refuses `CHECKOUT_ALREADY_SET` if a client requests a checkout rather than renaming or adopting it; the shipped page does not send that flag once `view.checkout` is present (`apps/web/app/features/ai/hooks/use-session-worktree.ts:20`; `apps/web/app/routes/dashboard/chat/$sessionId.tsx:120`).

## Alternatives Considered

- **Keep the uuid-only name.** Rejected: the issue's request is a task-recognisable name.
- **Use the generated session title.** Rejected: the title is written inside submission, after the checkout admission (`wire/session.ts:71` precedes `sessions.submit`; `packages/host-session/src/submit.ts:75-76`), and a later title change would not re-identify the checkout.
- **Use attachment names or folded attachment text.** Rejected: attachment-only prompts have no task words, and reading content for a filesystem name adds sensitivity and work.
- **Append a suffix only on collision, or probe `-2`, `-3`.** Rejected: both depend on repository state, so a retry after a failed creation computes a different name and can allocate a second checkout.
- **Transliterate every script.** Rejected: a language table is new behaviour with no dependency-free general solution; dropping to the fallback is explicit.
- **Rename existing `wt-*` checkouts.** Rejected: destructive, and the recorded directory is the only ownership proof.
- **Derive the name in the browser or preview it.** Rejected: two owners, and the page does not know the host's final fallback.
- **Use `requestId` as the suffix.** Not chosen; Open Question 1.

## Detailed Implementation Plan

Not authorized by this draft; after `/egm-review` approval and a separate implementation go-ahead:

1. Add `deriveWorktreeName` and its unit test beside it; pin every rule in §Naming rule.
2. Add `firstPromptText?: string` to `SessionCheckoutRequest`; pass `text` at both binder calls; leave the wire, gateway and host contract unchanged.
3. Replace the name expression at `session-checkout.ts:103` with the helper; do not move it relative to the root and recorded-directory checks.
4. Update the checkout, integration and gateway fixtures from `wt-<8 hex>` to text-bearing fixtures, keeping a no-text fixture that pins the fallback; update `apps/backend/src/open/README.md`'s admission sentence.
5. Run the focused suites, then `pnpm verify` once; run `pnpm run verify-designs` and `pnpm run verify-md-links` for the record.
6. Do not modify the old design's body. This record owns the revision; the old design remains `implemented`.

## Verification Plan

- **This design change:** `pnpm run verify-designs` (header, sitemap, tier budget), `pnpm run verify-md-links` and `pnpm run verify-docs-index`.
- **Future implementation:** the helper's unit test; `session-checkout.test.ts` for text, fallback, collision, recorded-own-path and approval; `host-workspace.test.ts` for branch/path and retry; `gateway.test.ts` for the name crossing a refusal; then the full gate.

## Risks and Mitigations

- **Prompt text becomes branch and directory metadata.** The first five words are visible in git and on disk; that is the requested benefit, and no redaction or setting is added.
- **Non-Latin prompts fall back to a UUID name.** Explicit and deterministic; stated in the rule and CUJ 3.
- **An exact collision refuses rather than disambiguates.** Safe by design; the refusal names the branch or path and keeps the draft.
- **A changed prompt after an unrecorded creation can allocate a second checkout.** A new submit, not the outbox retry; the old branch remains for manual removal. Open Question 5 asks whether to close it.
- **Name churn breaks fixtures.** Mechanical: the three `wt-` expectations (`session-checkout.test.ts:37`, `host-workspace.test.ts:712`, `gateway.test.ts:281`) and their assertions.

## Acceptance Criteria

1. With public id `session-1a2b3c4d-1111-4222-8333-444444444444` and prompt `Fix the login redirect loop in OAuth`, the name is `fix-the-login-redirect-loop-1a2b3c4d1111`.
2. The slug never exceeds five tokens or 40 characters, ends without a separator, and the name never exceeds 53 characters; a single token longer than 40 is cut to 40, and a later token that would exceed the cap is omitted.
3. `Café über alles` yields `cafe-uber-alles-<12 hex>`; `修复登录重定向`, `!!!`, control-only whitespace and empty text yield `wt-<12 hex>`.
4. Every name passes the primitive's grammar and `git check-ref-format --branch`; none contains `/`, `\`, `:`, `~`, `^`, `?`, `*`, `[`, a space, a leading `-`, a leading `.` or `..`.
5. A checkout submit with a first prompt creates a branch and directory with the derived name; the approval card shows that name; `SessionView.checkout` carries it; the first turn's cwd is the checkout.
6. A submit without `firstPromptText` (direct factory call, attachment-only, opening path) creates `wt-<12 hex>` deterministically on repeated invocation.
7. After a recorded checkout exists, a repeated admission with the same session and text returns before approval and git; a different recorded directory refuses `CHECKOUT_ALREADY_SET`.
8. An existing branch or destination with the exact generated name refuses `WORKTREE_EXISTS`, retains the draft and leaves no recorded directory; nothing is adopted.
9. Existing admission, approval, failure-retention and receipt tests keep passing after their branch expectations are updated; no new refusal code, durable field, wire member or git read is added.
