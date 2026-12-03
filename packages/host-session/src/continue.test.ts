import assert from "node:assert/strict";
import test from "node:test";
import {
  ConversationBusy,
  type Conversation,
  type ConversationId,
} from "@earendil-works/pi-durable";
import type { SessionContext, SessionPublisher } from "./definition.js";
import { continueConversation } from "./continue.js";
import { ConversationBusyError } from "./errors.js";

const CONVERSATION = 7 as ConversationId;
const CTX = {} as SessionContext;

/** The conversation surface this module uses: its id and its submission call. */
function conversationOf(
  submit: (draft: unknown) => Promise<{ readonly id: number }>,
): Conversation {
  return { id: CONVERSATION, submit } as unknown as Conversation;
}

function publisherOf(refreshes: string[]): SessionPublisher {
  return {
    refreshSession: (id: ConversationId) => {
      refreshes.push(String(id));
    },
  } as unknown as SessionPublisher;
}

test("a continue admits the harness's continue submission and re-presents the conversation", async () => {
  const drafts: unknown[] = [];
  const refreshes: string[] = [];
  await continueConversation(
    conversationOf(async (draft) => {
      drafts.push(draft);
      return { id: 1 };
    }),
    CTX,
    publisherOf(refreshes),
  );
  // The harness's own shape: a continue carries no content and places no entry, which is
  // exactly why the page needs no message and the reader retypes nothing.
  assert.deepEqual(drafts, [{ type: "continue" }]);
  assert.deepEqual(refreshes, ["7"]);
});

test("a busy conversation is refused as the page's own input and writes nothing", async () => {
  const refreshes: string[] = [];
  await assert.rejects(
    continueConversation(
      conversationOf(async () => {
        throw new ConversationBusy(CONVERSATION);
      }),
      CTX,
      publisherOf(refreshes),
    ),
    (error: unknown) =>
      error instanceof ConversationBusyError && error.message.includes(String(CONVERSATION)),
  );
  // The refusal wrote nothing, so no presented fact changed.
  assert.deepEqual(refreshes, []);
});
