# @durable-agents/host-skills

## Overview
Skill discovery, frontmatter parsing, the filesystem provider, the batch write seam and the deterministic curator. A skill is a `SKILL.md` file with YAML frontmatter discovered from three roots; the package renders the model catalog and one canonical `<skill_content>` block, writes skill files through an all-or-nothing batch, and maintains the `.usage.json` sidecar and the host-owned `.archive/`. No model runs during curation.

## Interface
- `createFileSystemSkills({ dataDir, userAgentsHome?, dataDirSkillsDir?, signal? })` → `Skills` (`src/registry.ts`) — the one provider the host constructs and passes to `host-tools`.
- `Skills`: `snapshot(options?)`, `get(name, options?)`, optional `write: SkillWriter` and optional `usage: SkillUsageRecorder`. Types `Skills`, `SkillDefinition`, `SkillSummary`, `SkillCatalogSnapshot` (`skills`, `complete`), `SkillLookupOptions` (`cwd?`, `signal?`), `SkillSource`, `SkillInvocationPolicy`, `SkillResourceBase` (`src/definition.ts`), plus `SKILL_DESCRIPTION_MAX_LENGTH` 500 and `SKILL_CWD_CACHE_LIMIT` 128.
- Render helpers shared with `host-tools`: `renderSkillContent`, `renderCatalogSectionText`, `normalizeCatalogDescription`, `isSkillName` (`src/render.ts`).
- `src/write.ts` — `applySkillOperations(policy, operations)`, the closed `SkillOperation` union (`create`, `patch`, `write_file`, `remove_file`, `delete`), `SkillWritePolicy` and the typed `SkillWriteError` with stable codes.
- `src/usage.ts` and `src/curator.ts` — the `.usage.json` sidecar (`useCount`, `lastUsedAt`, `firstSeenAt`, `pinned`, `locked`, `state`) and the deterministic pass: `runSkillCurator`, `restoreArchivedSkill`, `setSkillUsageFlag`, `readSkillLibrary`, `SKILL_STALE_AFTER_DAYS` 14, `SKILL_ARCHIVE_AFTER_DAYS` 30.
- Code home: [./src/README.md](./src/README.md).

## Invariants
- One batch is validated before the first write and rolled back as a whole on failure. `create` always lands in the data-directory root; an edit follows a skill to the user root it lives in; a project-root skill is refused unless the policy opts in per write, and `delete` never touches the project root. Supporting files stay under `references/`, `scripts/` or `templates/`, and a symlink is never followed out of the tree (`src/write.ts:applyBatch`, `src/write.ts:requireWritableRoot`, `src/write.ts:confinedTarget`).
- Discovery reads the session cwd's `.agents/skills` root and the two user roots (agents home and data dir) in rank order, one level deep, dedupes by name (lower rank wins) and sorts by name; a missing root is confirmed empty, while another root failure makes the observation incomplete without hiding candidates — and an incomplete observation is never cached (`src/discovery.ts:skillRoots`, `src/discovery.ts:discoverSkills`).
- Frontmatter requires exactly `---` on the first line and a whole `---` line to close; `name` and `description` are required and the name is lowercase kebab-case. Malformed files are a result value, so discovery warns and skips them instead of failing a turn (`src/frontmatter.ts:parseSkillFrontmatter`).
- The deterministic pass moves a skill `active → stale` at 14 idle days and `archived` at 30, with a never-used grace floor, and a pinned (or locked) entry skips every transition. Only a host-owned skill is moved, into `<dataDir>/skills/.archive/`; a skill in another root only changes its sidecar state. Nothing is deleted, and `restore` moves a host-owned copy back (`src/usage.ts:nextSkillState`, `src/curator.ts:runSkillCurator`, `src/curator.ts:restoreArchivedSkill`).
- Config: none. The package depends on Node builtins, `yaml` and `@durable-agents/shared`; the write seam and the curator take the same roots as a `SkillWritePolicy`, with `cwd` supplied per call (`src/write.ts:SkillWritePolicy`, `src/registry.ts:createFileSystemSkills`).
- Extension points: the `Skills` interface is the seam. Its `write` and `usage` properties are optional: `host-tools` installs `skill_manage` only over `write`, and the `skill` tool reports a model-initiated load through `usage.recordUse` (`packages/host-tools/src/index.ts`, `packages/host-tools/src/skill-tool.ts:recordUse`).
- Exclusions: the model-facing `skill` and `skill_manage` tools live in `host-tools`; the catalog context that commits the rendered list lives in `host-session` (`skill-catalog-context.ts`); the browser catalog UI lives in `apps/web`; the operator verbs (`list`, `curator`, `restore`, `pin`, `lock`) live in `apps/backend/src/skills-cli.ts`.

## Side Effects
- Reads and writes files under `<dataDir>/skills`, `<cwd>/.agents/skills` and `<agentsHome>/skills`; `applySkillOperations` mutates only roots the policy allows, journaling every touched path and replaying undo in reverse on failure (`src/write.ts:applyBatch`).
- Rewrites `.usage.json` atomically (sibling temp file then rename); the curator moves a host-owned skill directory into `.archive/` with `rename` on a non-dry run and writes nothing on `dryRun` (`src/usage.ts:writeSkillUsage`, `src/curator.ts:archiveOne`).
- Discovery and the curator report authoring-only warnings through an injected sink (`console.warn` by default), never a model-visible channel; nothing here writes settings or reads an environment variable (`src/discovery.ts:DiscoverSkillsOptions`).

## Verification
- Run: `pnpm --filter @durable-agents/host-skills test`
