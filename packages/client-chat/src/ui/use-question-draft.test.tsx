import { act, renderHook } from "@testing-library/react";
import type { QuestionView } from "@durable-agents/contracts";
import { createElement, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  EMPTY_QUESTION_DRAFT,
  questionDraftKey,
  useQuestionDraftsStore,
} from "../question-drafts-store.ts";
import { useQuestionDraft } from "./use-question-draft.ts";

const STORAGE_KEY = "da.chat.question-drafts.v1";
const SESSION = "sess-1";

const Q1: QuestionView = {
  id: "qst-1",
  prompt: "Which surface should take the composer seat?",
  options: [
    { id: "opt-1", label: "Plan review" },
    { id: "opt-2", label: "Approval" },
  ],
  multiple: false,
};

const Q2: QuestionView = { ...Q1, id: "qst-2", prompt: "And the second question?" };

const KEY1 = questionDraftKey(SESSION, Q1.id);
const KEY2 = questionDraftKey(SESSION, Q2.id);

type StoredEntry = { selected: string[]; own: string; at: number };

const store = () => useQuestionDraftsStore.getState();

function seed(record: Record<string, StoredEntry>): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
}

function storedRecord(): Record<string, Partial<StoredEntry>> | null {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  return raw === null ? null : (JSON.parse(raw) as Record<string, Partial<StoredEntry>>);
}

beforeEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  store().clearAll();
});

describe("useQuestionDraft hydration", () => {
  it("hydrates the pending question's draft from storage", () => {
    seed({ [KEY1]: { selected: ["opt-2"], own: "saved words", at: 1 } });

    const { result } = renderHook(() => useQuestionDraft(SESSION, Q1));

    expect(result.current.key).toBe(KEY1);
    expect(result.current.draft).toEqual({ selected: ["opt-2"], own: "saved words" });
    // A mount is not a resolution: the entry stays for the next mount.
    expect(storedRecord()?.[KEY1]?.own).toBe("saved words");
  });

  it("writes an edit through the setter and follows it back", () => {
    const { result } = renderHook(() => useQuestionDraft(SESSION, Q1));
    expect(result.current.draft).toEqual(EMPTY_QUESTION_DRAFT);

    act(() => result.current.setDraft({ selected: ["opt-1"], own: "typed" }));

    expect(result.current.draft).toEqual({ selected: ["opt-1"], own: "typed" });
    expect(storedRecord()?.[KEY1]).toMatchObject({ selected: ["opt-1"], own: "typed" });
  });

  it("keeps a live draft typed before hydration over the stored one", () => {
    // The live write lands first (the store is not hydrated yet), then an older record is
    // seeded behind it, bypassing the store, so a naive hydrate would replace the live draft.
    store().setDraft(KEY1, { selected: ["opt-1"], own: "typed before hydration" });
    seed({
      [KEY1]: { selected: ["opt-2"], own: "stored", at: 1 },
      [KEY2]: { selected: ["opt-2"], own: "other question", at: 2 },
    });

    const { result } = renderHook(() => useQuestionDraft(SESSION, Q1));

    expect(result.current.draft).toEqual({ selected: ["opt-1"], own: "typed before hydration" });
    // Hydration still read the rest of the record.
    expect(store().drafts[KEY2]?.own).toBe("other question");
  });
});

describe("useQuestionDraft resolution", () => {
  it("clears the previous draft when the pending question changes", () => {
    const { result, rerender } = renderHook(
      (props: { question: QuestionView | undefined }) => useQuestionDraft(SESSION, props.question),
      { initialProps: { question: Q1 as QuestionView | undefined } },
    );
    act(() => result.current.setDraft({ selected: ["opt-1"], own: "answered partly" }));
    expect(storedRecord()?.[KEY1]).toBeTruthy();

    rerender({ question: Q2 });

    expect(store().drafts[KEY1]).toBeUndefined();
    expect(storedRecord()?.[KEY1]).toBeUndefined();
    expect(result.current.key).toBe(KEY2);
    expect(result.current.draft).toEqual(EMPTY_QUESTION_DRAFT);

    // A settled question that the host republishes starts clean, not with the old answer.
    rerender({ question: Q1 });
    expect(result.current.draft).toEqual(EMPTY_QUESTION_DRAFT);
  });

  it("clears the previous draft when the pending question disappears", () => {
    const { result, rerender } = renderHook(
      (props: { question: QuestionView | undefined }) => useQuestionDraft(SESSION, props.question),
      { initialProps: { question: Q1 as QuestionView | undefined } },
    );
    act(() => result.current.setDraft({ selected: ["opt-1"], own: "half made" }));

    rerender({ question: undefined });

    expect(result.current.key).toBeNull();
    expect(result.current.draft).toEqual(EMPTY_QUESTION_DRAFT);
    expect(Object.keys(store().drafts)).toEqual([]);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();

    // After resolution there is nowhere to write: the draft handle is inert.
    act(() => result.current.setDraft({ selected: ["opt-1"], own: "" }));
    expect(Object.keys(store().drafts)).toEqual([]);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});

describe("useQuestionDraft lifetime", () => {
  it("keeps the draft when the hook unmounts and restores it on the next mount", () => {
    const first = renderHook(() => useQuestionDraft(SESSION, Q1));
    act(() => first.result.current.setDraft({ selected: ["opt-1"], own: "half made" }));

    first.unmount();

    expect(store().drafts[KEY1]?.own).toBe("half made");
    expect(storedRecord()?.[KEY1]?.own).toBe("half made");

    // Drop the memory copy and re-hydrate, the way a reload would: the storage entry is the
    // thing that has to have survived the unmount.
    useQuestionDraftsStore.setState({
      drafts: Object.create(null) as Record<string, never>,
      hasHydrated: false,
    });
    const second = renderHook(() => useQuestionDraft(SESSION, Q1));

    expect(second.result.current.draft).toEqual({ selected: ["opt-1"], own: "half made" });
  });

  it("does not clear a draft when the session changes, and restores it on return", () => {
    const { result, rerender } = renderHook(
      (props: { sessionId: string; question: QuestionView | undefined }) =>
        useQuestionDraft(props.sessionId, props.question),
      {
        initialProps: { sessionId: SESSION, question: Q1 as QuestionView | undefined },
      },
    );
    act(() => result.current.setDraft({ selected: ["opt-1"], own: "session one" }));

    // Navigation with no question in the destination: the source session's draft stays.
    rerender({ sessionId: "sess-2", question: undefined });
    expect(store().drafts[KEY1]?.own).toBe("session one");
    expect(storedRecord()?.[KEY1]?.own).toBe("session one");

    // Another session's pending question does not forget the first session's draft either.
    rerender({ sessionId: "sess-2", question: Q2 });
    expect(store().drafts[KEY1]?.own).toBe("session one");

    rerender({ sessionId: SESSION, question: Q1 });
    expect(result.current.draft).toEqual({ selected: ["opt-1"], own: "session one" });
  });

  it("reads the frozen empty draft and writes nothing without a pending question", () => {
    const { result } = renderHook(() => useQuestionDraft(undefined, Q1));
    expect(result.current.key).toBeNull();
    expect(result.current.draft).toBe(EMPTY_QUESTION_DRAFT);

    act(() => result.current.setDraft({ selected: ["opt-1"], own: "" }));
    expect(Object.keys(store().drafts)).toEqual([]);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();

    const noQuestion = renderHook(() => useQuestionDraft(SESSION, undefined));
    expect(noQuestion.result.current.key).toBeNull();
    expect(noQuestion.result.current.draft).toBe(EMPTY_QUESTION_DRAFT);
  });

  it("renders the empty draft on the server without reading storage", () => {
    seed({ [KEY1]: { selected: ["opt-2"], own: "stored", at: 1 } });
    const getItem = vi.spyOn(Storage.prototype, "getItem");

    function DraftProbe(): ReactElement {
      const { draft } = useQuestionDraft(SESSION, Q1);
      return createElement("p", null, `${draft.selected.length}/${draft.own.length}`);
    }

    expect(renderToString(createElement(DraftProbe))).toContain("0/0");
    expect(getItem).not.toHaveBeenCalled();
  });
});
