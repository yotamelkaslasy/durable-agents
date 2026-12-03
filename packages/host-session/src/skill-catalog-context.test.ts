import assert from "node:assert/strict";
import { test } from "node:test";
import type { SkillCatalogSnapshot, SkillSummary, Skills } from "@durable-agents/host-skills";
import type { Conversation } from "@earendil-works/pi-durable";
import type { SourcedContextDraft, SourcedContextWriter } from "./admission.js";
import { SkillCatalogContext } from "./skill-catalog-context.js";

function summary(name: string, description: string, modelInvocable = true): SkillSummary {
  return {
    name,
    description,
    invocation: { modelInvocable, userInvocable: true },
    source: "project-agents",
    provider: "filesystem",
    path: "/ws/.agents/skills/" + name + "/SKILL.md",
    resourceBase: { kind: "directory", path: "/ws/.agents/skills/" + name },
  };
}

function fakeSkills(snapshots: readonly SkillCatalogSnapshot[]): Skills {
  let index = 0;
  return {
    async snapshot() {
      const snapshot = snapshots[Math.min(index, snapshots.length - 1)];
      index += 1;
      if (snapshot === undefined) throw new Error("no snapshot");
      return snapshot;
    },
    async get() {
      return undefined;
    },
  };
}

/**
 * The subset of the writer the catalog uses. An admission lands immediately in the active
 * surface, which is how an idle session commits; admissions are recorded for assertions.
 */
function fakeWriter(
  initial: readonly {
    readonly kind: string;
    readonly data?: unknown;
    readonly model?: readonly { readonly content: unknown }[];
  }[] = [],
) {
  const admitted: SourcedContextDraft[] = [];
  const visible = [...initial];
  const writer = {
    async visible() {
      return visible;
    },
    async admit(_conversation: Conversation, draft: SourcedContextDraft) {
      admitted.push(draft);
      visible.push({
        kind: "da.context",
        data: {
          source: draft.source,
          producer: draft.producer,
          timestamp: 0,
          ...(draft.data ?? {}),
        },
        model: [{ content: draft.text }],
      });
      return { submissionId: "admission-1", settled: Promise.resolve() };
    },
    pendingEntries() {
      return [];
    },
    pendingDraft() {
      return undefined;
    },
  } as unknown as SourcedContextWriter;
  return { writer, admitted };
}

function conversation(id = 7): Conversation {
  return { id } as unknown as Conversation;
}

function catalogEntry(text: string) {
  return {
    kind: "da.context",
    data: { source: "skill-catalog", producer: "host", form: "catalog" },
    model: [{ content: text }],
  };
}

test("an incomplete observation keeps the last complete catalog and never erases it", async () => {
  const skills = fakeSkills([
    { complete: true, skills: [summary("alpha", "Alpha")] },
    { complete: false, skills: [] },
  ]);
  const { writer, admitted } = fakeWriter();
  const context = new SkillCatalogContext({ skills, writer });
  const first = await context.ensure(conversation(), "/ws");
  assert.ok(first);
  assert.match(first, /`alpha`/);
  assert.equal(admitted.length, 1);
  assert.equal(await context.ensure(conversation(), "/ws"), first);
  assert.equal(admitted.length, 1, "an unchanged catalog is not re-admitted");
});

test("a partial observation with no last good catalog contributes nothing", async () => {
  const { writer, admitted } = fakeWriter();
  const context = new SkillCatalogContext({
    skills: fakeSkills([{ complete: false, skills: [summary("beta", "Beta")] }]),
    writer,
  });
  assert.equal(await context.ensure(conversation(), "/other"), undefined);
  assert.equal(admitted.length, 0);
});

test("an empty catalog contributes nothing and a changed one is admitted once", async () => {
  const skills = fakeSkills([
    { complete: true, skills: [] },
    { complete: true, skills: [summary("alpha", "Alpha"), summary("hidden", "Hidden", false)] },
  ]);
  const { writer, admitted } = fakeWriter();
  const context = new SkillCatalogContext({ skills, writer });
  assert.equal(await context.ensure(conversation(), "/ws"), undefined);
  const text = await context.ensure(conversation(), "/ws");
  assert.ok(text);
  assert.equal(admitted.length, 1, "the empty observation admits nothing");
  const draft = admitted[0];
  assert.ok(draft);
  assert.equal(draft.source, "skill-catalog");
  assert.equal(draft.producer, "host");
  assert.deepEqual(draft.data?.["skills"], ["alpha"]);
  assert.equal(draft.data?.["form"], "catalog");
  assert.match(text, /<system-reminder>/);
  assert.match(text, /This catalog supersedes earlier skill catalogs/);
  assert.match(text, /A user may also invoke a skill directly/);
  assert.equal(text.includes("hidden"), false);
});

test("a removed catalog is superseded by the empty state, and only a complete observation may", async () => {
  const skills = fakeSkills([
    { complete: true, skills: [summary("alpha", "Alpha")] },
    { complete: true, skills: [] },
    { complete: false, skills: [] },
  ]);
  const { writer, admitted } = fakeWriter();
  const context = new SkillCatalogContext({ skills, writer });
  const first = await context.ensure(conversation(), "/ws");
  assert.ok(first);
  // The list is gone: the model must stop reading the old one, so an empty-state record
  // supersedes it. A partial observation afterwards may not erase anything.
  assert.equal(await context.ensure(conversation(), "/ws"), undefined);
  assert.equal(admitted.length, 2);
  assert.match(admitted[1]?.text ?? "", /No skills are available in this session\./);
  assert.deepEqual(admitted[1]?.data?.["skills"], []);
  assert.equal(await context.ensure(conversation(), "/ws"), undefined);
  assert.equal(admitted.length, 2, "an incomplete observation admits nothing");
});

test("the guard's required text is the newest visible catalog, else the composed one", async () => {
  const skills = fakeSkills([{ complete: true, skills: [summary("alpha", "Alpha")] }]);
  const { writer } = fakeWriter([
    catalogEntry("<system-reminder>\n- `visible-only`: Visible\n</system-reminder>"),
  ]);
  const context = new SkillCatalogContext({ skills, writer });
  assert.equal(
    await context.requiredText(conversation(), "/ws"),
    "<system-reminder>\n- `visible-only`: Visible\n</system-reminder>",
  );
});

test("a catalog past the byte budget is truncated with a notice", async () => {
  const many = Array.from({ length: 120 }, (_, index) =>
    summary("skill-" + String(index).padStart(3, "0"), "d".repeat(500)),
  );
  const { writer } = fakeWriter();
  const context = new SkillCatalogContext({
    skills: fakeSkills([{ complete: true, skills: many }]),
    writer,
  });
  const text = await context.ensure(conversation(), "/ws");
  assert.ok(text);
  assert.ok(Buffer.byteLength(text, "utf8") <= 32_768);
  assert.match(text, /\n\[Skill catalog truncated at the context limit\.\]\n<\/system-reminder>$/);
});
