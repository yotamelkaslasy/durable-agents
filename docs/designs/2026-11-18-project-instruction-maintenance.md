# Project instruction maintenance
Status: draft
Date: 2026-11-18
Author: Yotam Elkaslasy

## Overview
Create a manual, review-first project skill for keeping contributor instructions accurate and useful. It will compare claims in `AGENTS.md`, the relevant README contracts, and project skills with their owning source and checks; show the reader specific, evidenced corrections before editing; and make approved edits on `main`. The first use will be a small maintenance pass, not a repository-wide rewrite.

## The Problem
The project already has an orientation skill (`durable-agents-elephant`) and documentation ownership rules, but no repeatable way to learn from changed code and verification results, correct stale instructions, and remove advice that slows future work. A broad sweep can create duplicate rules or overwrite another session's changes. Unattended edits or merges would make that risk harder to see.

## Goals
1. Give a future maintainer a discoverable, concise procedure to spot factual drift and ineffective instructions, with each finding tied to a re-readable source or reproducible check.
2. Review findings and proposed edits before changing the owning documents; distinguish observed facts from suggested process changes that need a design and the user's approval.
3. Keep one owner per fact: root and subtree `AGENTS.md` for standing rules, READMEs for contracts, and project skills for reusable workflows. Remove stale or duplicated guidance rather than accumulating new instructions.
4. Operate on the primary `main` checkout only in this first version. Do not switch branches, create worktrees, merge, or overwrite unrelated in-progress edits as part of the skill.
5. Exercise the skill once against a bounded set of relevant documents and report what changed and what remains uncertain; run the documentation gates and the full project gate before claiming completion.

## Non-Goals
- No schedule, CI job, background automation, or automatic merge in this version.
- No unattended documentation edits, wholesale README regeneration, or speculative fixes without source evidence.
- No change to runtime skill discovery, instruction loading, or the product's scheduler.
- No new source-code behavior or dependency; a process change beyond this approved design requires its own decision.
