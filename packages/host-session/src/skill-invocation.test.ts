import assert from "node:assert/strict";
import { test } from "node:test";
import type { SkillDefinition, SkillLookupOptions, Skills } from "@durable-agents/host-skills";
import type { Conversation } from "@earendil-works/pi-durable";
import {
  appendSkillInvocations,
  skillGestureNames,
  SKILL_INVOCATION_FORM,
  SKILL_INVOCATION_KIND,
  SKILL_INVOCATION_PRODUCER,
  SKILL_INVOCATION_SOURCE,
} from "./skill-invocation.js";
import type { SessionRuntime } from "./definition.js";

function definition(
  name: string,
  invocation: SkillDefinition["invocation"] = { modelInvocable: true, userInvocable: true },
): SkillDefinition {
  return {
    name,
    description: "The " + name + " skill.",
    invocation,
    source: "project-agents",
    provider: "filesystem",
    resourceBase: { kind: "directory", path: "/skills/" + name },
    content: "Do the " + name + " thing.",
  };
}

/** One entry the fake commit appended, narrowed to the fields this module writes. */
type AppendedEntry = {
  readonly kind: string;
  readonly model: readonly {
    readonly role: string;
    readonly content: string;
    readonly timestamp?: number;
  }[];
  readonly data?: unknown;
};

interface Harness {
  readonly runtime: SessionRuntime;
  readonly conversation: Conversation;
  readonly skills: Skills;
  readonly appended: AppendedEntry[];
  readonly lookups: { name: string; options: SkillLookupOptions | undefined }[];
}

/** One fake host around the module: a commit sink, a conversation id, a skills read. */
function harness(definitions: ReadonlyMap<string, SkillDefinition | undefined>): Harness {
  const appended: AppendedEntry[] = [];
  const lookups: { name: string; options: SkillLookupOptions | undefined }[] = [];
  const skills: Skills = {
    snapshot: () => Promise.resolve({ skills: [], complete: true }),
    get: (name, options) => {
      lookups.push({ name, options });
      return Promise.resolve(definitions.get(name));
    },
  };
  const runtime = {
    commit: (run: (tx: { appendEntry(id: number, entry: AppendedEntry): void }) => void) => {
      run({ appendEntry: (_id, entry) => appended.push(entry) });
      return Promise.resolve(undefined);
    },
  } as unknown as SessionRuntime;
  return {
    runtime,
    conversation: { id: 7 } as unknown as Conversation,
    skills,
    appended,
    lookups,
  };
}

const CONTEXT = {} as never;

test("skillGestureNames finds whitespace-bounded /name tokens and dedupes first-seen", () => {
  assert.deepEqual(skillGestureNames("use /demo-skill please"), ["demo-skill"]);
  assert.deepEqual(skillGestureNames("/first then /second then /first"), ["first", "second"]);
  assert.deepEqual(skillGestureNames("/demo-skill"), ["demo-skill"]);
});

test("skillGestureNames leaves paths, fractions and broken boundaries as prose", () => {
  assert.deepEqual(skillGestureNames("look under /demo-skill/refs for the data"), []);
  assert.deepEqual(skillGestureNames("the odds are 5/8 at best"), []);
  assert.deepEqual(skillGestureNames("see foo/demo-skill too"), []);
  assert.deepEqual(skillGestureNames("/demo-skill,"), []);
});

test("appendSkillInvocations commits one instructions entry per accepted name, in order", async () => {
  const fake = harness(
    new Map([
      ["demo-skill", definition("demo-skill")],
      ["other-skill", definition("other-skill")],
    ]),
  );

  const accepted = await appendSkillInvocations(
    fake.runtime,
    fake.conversation,
    "/demo-skill then /other-skill",
    "/workspace",
    CONTEXT,
    fake.skills,
  );

  assert.deepEqual(accepted, ["demo-skill", "other-skill"]);
  assert.equal(fake.appended.length, 2);
  const [first, second] = fake.appended;
  assert.equal(first?.kind, SKILL_INVOCATION_KIND);
  assert.equal(first?.model[0]?.role, "user");
  assert.match(first?.model[0]?.content ?? "", /^<skill_content name="demo-skill">/);
  assert.match(first?.model[0]?.content ?? "", /Do the demo-skill thing\./);
  assert.deepEqual(first?.data, {
    source: SKILL_INVOCATION_SOURCE,
    producer: SKILL_INVOCATION_PRODUCER,
    name: "demo-skill",
    form: SKILL_INVOCATION_FORM,
  });
  assert.match(second?.model[0]?.content ?? "", /^<skill_content name="other-skill">/);
  // A whole gesture set shares the one observed instant.
  assert.equal(first?.model[0]?.timestamp, second?.model[0]?.timestamp);
  // Discovery resolves against the session's fixed cwd.
  assert.deepEqual(fake.lookups, [
    { name: "demo-skill", options: { cwd: "/workspace" } },
    { name: "other-skill", options: { cwd: "/workspace" } },
  ]);
});

test("appendSkillInvocations skips unknown names and user-disabled definitions", async () => {
  const fake = harness(
    new Map([
      ["user-only", definition("user-only", { modelInvocable: false, userInvocable: true })],
      ["hidden", definition("hidden", { modelInvocable: true, userInvocable: false })],
    ]),
  );

  const accepted = await appendSkillInvocations(
    fake.runtime,
    fake.conversation,
    "/missing /hidden /user-only",
    undefined,
    CONTEXT,
    fake.skills,
  );

  assert.deepEqual(accepted, ["user-only"]);
  assert.equal(fake.appended.length, 1);
  // No cwd is a legacy session: the lookup reads the user-level roots only.
  assert.deepEqual(
    fake.lookups.map((entry) => entry.options),
    [{}, {}, {}],
  );
});

test("appendSkillInvocations writes nothing without a gesture", async () => {
  const fake = harness(new Map());
  const accepted = await appendSkillInvocations(
    fake.runtime,
    fake.conversation,
    "plain prose with no slash command",
    "/workspace",
    CONTEXT,
    fake.skills,
  );
  assert.deepEqual(accepted, []);
  assert.equal(fake.appended.length, 0);
  assert.equal(fake.lookups.length, 0);
});
