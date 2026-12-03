# Session Tree root summary

Status: draft
Date: 2026-11-23
Author: Yotam Elkaslasy

## Overview

The second split design. Add one textual summary per display root on top of the approved Session Tree
lineage. This record owns the family counting domain, labels, unread/fork/worker/schedule counts, and
ordering by active family; it does not own the tree model, rows, reveal, or acknowledgement.

## The Problem

- A reader cannot tell from a collapsed rail whether a workflow has running, waiting, or unread work
  deep in its tree.

## Goals

- One summary per display root with descendants, visible collapsed and expanded.
- Nonzero execution counts, unread, forks, workers, and live schedules; no tokens or progress.
- Active families sort first so their summaries are visible.

## Non-Goals

- New lineage rules, row actions, reveal mechanics, or acknowledgement.
- A second attention predicate or a row-level workflow mark.

## Open Questions

- The counting domain (display subtree including the root) and the missing-status/archived-root
  rules must be stated exactly.

## Dependency

Requires the approved lineage design. It must not change the lineage model's inclusion or display
rules.
