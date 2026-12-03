# Session Tree acknowledgement

Status: draft
Date: 2026-11-23
Author: Yotam Elkaslasy

## Overview

The third split design. Add the worker Mark-as-read exception on top of the approved Session Tree
lineage. It owns the row/menu change and the host-acknowledgement contract; it does not own the tree
model, summary, or reveal.

## The Problem

- A reader must open a worker session to clear an unread completion even when they only want to
  acknowledge the reminder from the rail.

## Goals

- Eligible completed-unread workers show Mark as read in the existing read-only menu.
- Reuse `markSessionRead`; no local unread mirror, no new mutation suite.
- Keep the existing completed/unread/archive/refusal/runtime guards.

## Non-Goals

- Root summary, lineage changes, reveal changes, or new row actions.
- A pending guard, new skipped copy, or a second acknowledgement path.

## Open Questions

- The exact read-only-branch change (add the item and keep `!readOnly`) and the roster revision that
  clears the reminder must be stated.
- The test owner is the list suite, not the status suite.

## Dependency

Requires the approved lineage design. Independent of the summary design.
