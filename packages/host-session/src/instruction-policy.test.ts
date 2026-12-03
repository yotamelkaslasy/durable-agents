import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConversationId } from "@earendil-works/pi-durable";
import type { Conversation } from "@earendil-works/pi-durable";
import type { SessionContext, SessionRuntime } from "./definition.js";
import { HostConversationContext } from "./conversation-context.js";
import {
  INSTRUCTION_POLICY_KIND,
  InstructionPolicyInvalidError,
  readInstructionPolicy,
  writeOmitInstructionPolicy,
} from "./instruction-policy.js";

const id = 7 as ConversationId;
const context = {} as SessionContext;

/** A document seam that observes both the registered kind and fork semantics. */
function policyStore() {
  let value: unknown;
  let kind = "";
  let fork = "";
  const runtime = {
    async snapshot(doc: { definition: { kind: string } }) {
      kind = doc.definition.kind;
      return value;
    },
    async commit(
      change: (tx: {
        doc: (doc: {
          definition: { kind: string; fork: string; initial(): { omit: boolean } };
        }) => Promise<{ omit: boolean }>;
      }) => Promise<void>,
    ) {
      await change({
        async doc(doc) {
          kind = doc.definition.kind;
          fork = doc.definition.fork;
          if (value === undefined) value = doc.definition.initial();
          return value as { omit: boolean };
        },
      });
    },
  };
  return {
    runtime: runtime as unknown as SessionRuntime,
    set(valueToSet: unknown) {
      value = valueToSet;
    },
    get value() {
      return value;
    },
    get kind() {
      return kind;
    },
    get fork() {
      return fork;
    },
  };
}

test("absence inherits and an opt-in write stores omission on an initially false fork policy", async () => {
  const store = policyStore();
  assert.equal(await readInstructionPolicy(store.runtime, id, context), "inherit");
  await writeOmitInstructionPolicy(store.runtime, id, context);
  assert.equal(store.kind, INSTRUCTION_POLICY_KIND);
  assert.equal(store.fork, "initial");
  assert.deepEqual(store.value, { omit: true });
  assert.equal(await readInstructionPolicy(store.runtime, id, context), "omit");
  store.set({ omit: false }); // a fork's own initial policy, never a copy of the parent
  assert.equal(await readInstructionPolicy(store.runtime, id, context), "inherit");
});

test("submit, fallback and file-touch refuse a malformed present policy", async () => {
  const conversation = { id } as Conversation;
  const runtime = {
    async snapshot(doc: { definition: { kind: string } }) {
      return doc.definition.kind === INSTRUCTION_POLICY_KIND
        ? { omit: "not a boolean" }
        : { cwd: "/ws" };
    },
    async conversation() {
      return conversation;
    },
  } as unknown as SessionRuntime;
  const reported: unknown[] = [];
  const owner = new HostConversationContext({
    runtime,
    context,
    prompt: {} as ConstructorParameters<typeof HostConversationContext>[0]["prompt"],
    instructions: {
      config: { maxBytes: 1000 } as ConstructorParameters<
        typeof HostConversationContext
      >[0]["instructions"]["config"],
      userGlobalRoots: [],
    },
    windowOf: () => undefined,
    skills: {} as ConstructorParameters<typeof HostConversationContext>[0]["skills"],
    onReport: (error) => reported.push(error),
  });
  for (const action of [
    () => owner.ensureSessionContext(conversation),
    () => owner.requiredUserMessages(String(id)),
    () => owner.onFileTouched(String(id), "/ws/AGENTS.md"),
  ]) {
    await assert.rejects(action, (error: unknown) => {
      assert.ok(error instanceof InstructionPolicyInvalidError);
      assert.equal(error.code, "INSTRUCTION_POLICY_INVALID");
      return true;
    });
  }
  assert.deepEqual(reported, [], "invalid policy must not be swallowed by a report-only catch");
});

test("a no-submit fallback restores catalog and snapshot but not instruction-file text on omit", async () => {
  const entries = [
    {
      kind: "da.context",
      data: { source: "agent-instructions" },
      model: [{ role: "user", content: "AGENTS_CANARY" }],
    },
    {
      kind: "da.context",
      data: { source: "skill-catalog", producer: "host", form: "catalog" },
      model: [{ role: "user", content: "CATALOG" }],
    },
    {
      kind: "da.context",
      data: { source: "runtime-context", producer: "host", form: "snapshot" },
      model: [{ role: "user", content: "SNAPSHOT" }],
    },
  ];
  const conversation = {
    id,
    async context() {
      return { entries };
    },
    async entries() {
      return { items: [], next: undefined };
    },
  } as unknown as Conversation;
  const runtime = {
    async snapshot(doc: { definition: { kind: string } }) {
      return doc.definition.kind === INSTRUCTION_POLICY_KIND ? { omit: true } : { cwd: "/ws" };
    },
    async conversation() {
      return conversation;
    },
  } as unknown as SessionRuntime;
  const owner = new HostConversationContext({
    runtime,
    context,
    prompt: {} as ConstructorParameters<typeof HostConversationContext>[0]["prompt"],
    instructions: {
      config: { maxBytes: 1000 } as ConstructorParameters<
        typeof HostConversationContext
      >[0]["instructions"]["config"],
      userGlobalRoots: [],
    },
    windowOf: () => undefined,
    skills: {} as ConstructorParameters<typeof HostConversationContext>[0]["skills"],
  });
  assert.deepEqual(await owner.requiredUserMessages(String(id)), ["CATALOG", "SNAPSHOT"]);
});

test("a malformed present policy refuses with a typed document-naming diagnostic", async () => {
  const store = policyStore();
  for (const malformed of [{}, { omit: "false" }, { omit: null }, null]) {
    store.set(malformed);
    await assert.rejects(
      () => readInstructionPolicy(store.runtime, id, context),
      (error: unknown) => {
        assert.ok(error instanceof InstructionPolicyInvalidError);
        assert.equal(error.code, "INSTRUCTION_POLICY_INVALID");
        assert.match(error.message, /da\.instruction-policy.*omit/);
        return true;
      },
    );
  }
});
