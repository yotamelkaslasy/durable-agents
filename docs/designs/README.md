# Design rules

This index owns the operative summary of the design tier. The record was reset on 2026-11-15: the
records before the reset are in git history under the tag `design-record-archive-2026-11-15`. Changing
these rules requires a design reviewed under them.

## When a design is required

A change needs a design when it alters behavior, architecture, a contract shared across files or
packages, process or tooling, a testing strategy, an on-disk, wire, or configuration format, or another
decision a maintainer may reasonably revisit. A typo, a comment correction, or a pure rename with no
behavior or contract change does not.

## Header

The file is `yyyy-mm-dd-topic.md`; the date is the first proposed date. The header block begins at the
first non-blank line after the H1, has no blank lines inside, and carries `Status`, `Date`, `Author`,
then the optional `Supersedes`, `Superseded by` and `Reviewed`, all under the H1.

## Statuses

`draft`, `proposed`, `approved`, `implemented`, `superseded`, `archived`, `rejected`. A new design is
`draft` then `proposed`; implementation starts only after the user approves it. A reversal is a new
design that names the old file in its `Supersedes`; the old file becomes `superseded` with
`Superseded by`. `archived` compacts to the header plus `## Summary`, at most 15 lines, with no
Markdown link destinations.

## Required sections

`draft` needs the header only. Every other status except `archived` needs, in order: Overview, The
Problem, Goals, Non-Goals, Open Questions, Critical User Journeys (CUJs), Technical Plan (Architecture),
Alternatives Considered, Detailed Implementation Plan, Verification Plan, Risks and Mitigations.
Non-Functional Requirements is required when a critical non-functional risk exists. Extra sections may
appear anywhere among the required ones.

## Review gate

The user runs `/egm-review <design path>` with the consolidated preset; that review is the single gate
for every design. A design gets one review cycle; a further cycle runs only when the user directs one.
For a design review the reports go to `docs/designs/reviews/<design-stem>/<cycle>/`.

## Review artifacts

A cycle folder holds the six EGM reports (five stage reports plus the consolidated report), `intake.md`,
and `resolution.md`. An interactive working mode may also leave `goldfish_review_report.md` there; it
is a raw artifact removed at approval. The EGM mapping (`.agents/egm/ADAPTER.md`) owns what a review
writes; this section owns which of it the tier retains. Two commits close a cycle: the review-evidence commit (the full folder) and the
approval commit (the retained set, `Status`, `Reviewed:`, raw reports removed from the tree but kept in
git). While a design is `draft` or `proposed` the in-flight folders and raw reports stay in the tree;
the approval or rejection commit keeps the latest cycle's retained set only (`intake.md`,
`consolidated_review_report.md`, `resolution.md`) and removes earlier cycles. `verify-designs` enforces
that retention once the design leaves `draft` or `proposed`.

## Sitemap

[SITEMAP.md](SITEMAP.md) is generated from the design headers; run `pnpm run update-design-sitemap` and
never edit it by hand. `verify-designs` fails when it is stale.

## Supersession

A new design owns the new decision and cross-references the old file. Neither file moves, so every link
still resolves, and the old design's body is never rewritten into its opposite.

## Archived designs

An archived design is complete and unlikely to guide. Compact it to the header plus `## Summary` (at
most 15 lines), with no link destinations, so a retired target cannot force an edit; the body is frozen
by that cap and by review.

## Tier budget

`verify-designs` enforces at most 200 files and 60,000 lines under `docs/designs/`, excluding this file
and `SITEMAP.md`; a line is a newline. Review folders count. When the budget is reached,
archive designs before adding more.

## Memory

Project decisions and rationale go in `docs/designs/`, never in `.mnemon`. The gitignored Mnemon store
is a session working store; the migration archives its active project documents. host-memory stays a
product capability.

## Gates

Run `pnpm run verify-designs` for design changes, and `pnpm run update-design-sitemap` after editing a
design header.
