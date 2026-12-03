import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  CREATION_STORAGE_KEY,
  decodeCreationRecord,
  draftInput,
  emptyDraft,
  useCreationDraftStore as store,
} from "./creation-draft-store.ts";
const id = "11111111-1111-4111-8111-111111111111";
const draft = () => ({
  ...emptyDraft(),
  title: "Task",
  prompt: "Instruction",
  targetKind: "new" as const,
  workspaceId: "workspace",
  timing: { ...emptyDraft().timing, kind: "after" as const, seconds: "60" },
});
beforeEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  store.setState({
    record: { version: 1, revision: 0, draft: emptyDraft(), attempt: null },
    hasHydrated: false,
    storageError: null,
    corrupt: false,
  });
});
describe("tab-owned creation draft", () => {
  it("refuses a persisted JSON null rather than treating it as a missing record", () => {
    sessionStorage.setItem(CREATION_STORAGE_KEY, "null");
    store.getState().hydrate();
    expect(store.getState().corrupt).toBe(true);
    expect(store.getState().freeze(draftInput(draft(), id))).toBe(false);
  });
  it("strictly rejects extra request fields and malformed terminal phases", () => {
    const input = draftInput(draft(), id);
    const record = {
      version: 1,
      revision: 1,
      draft: draft(),
      attempt: { phase: "unknown", input },
    };
    expect(decodeCreationRecord(record)).not.toBeNull();
    expect(decodeCreationRecord({ ...record, attempt: { phase: "accepted", input } })).toBeNull();
    expect(
      decodeCreationRecord({
        ...record,
        attempt: {
          phase: "unknown",
          input: {
            ...input,
            target: { kind: "new", workspaceId: "workspace", sessionId: "reserved-browser-id" },
          },
        },
      }),
    ).toBeNull();
    expect(decodeCreationRecord({ ...record, extra: true })).toBeNull();
  });
  it("does not access storage before explicit hydration", () => {
    const read = vi.spyOn(Storage.prototype, "getItem");
    expect(store.getState().hasHydrated).toBe(false);
    expect(read).not.toHaveBeenCalled();
    store.getState().hydrate();
    expect(store.getState().hasHydrated).toBe(true);
  });
  it("recovers exact frozen request on same-tab reload and copied records", () => {
    store.getState().hydrate();
    store.getState().edit(draft());
    const input = draftInput(draft(), id);
    expect(store.getState().freeze(input)).toBe(true);
    const encoded = sessionStorage.getItem(CREATION_STORAGE_KEY)!;
    store.setState({
      hasHydrated: false,
      record: { version: 1, revision: 0, draft: emptyDraft(), attempt: null },
    });
    store.getState().hydrate();
    expect(store.getState().record.attempt?.input).toEqual(input);
    expect(decodeCreationRecord(JSON.parse(encoded))?.attempt?.input).toEqual(input);
    store.getState().edit({ ...draft(), title: "replacement" });
    expect(store.getState().record.attempt?.input.title).toBe("Task");
  });
  it("requires explicit discard of damaged pending data", () => {
    sessionStorage.setItem(
      CREATION_STORAGE_KEY,
      JSON.stringify({ version: 1, attempt: { input: { requestId: id } } }),
    );
    store.getState().hydrate();
    expect(store.getState().corrupt).toBe(true);
    expect(store.getState().freeze(draftInput(draft(), id))).toBe(false);
    expect(store.getState().discard()).toBe(true);
    expect(store.getState().corrupt).toBe(false);
  });
  it("retains the minted attempt when checked persistence fails", () => {
    store.getState().hydrate();
    store.getState().edit(draft());
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(store.getState().freeze(draftInput(draft(), id))).toBe(false);
    expect(store.getState().record.attempt?.input.requestId).toBe(id);
    expect(store.getState().storageError).not.toBeNull();
  });
  it("retains accepted reconciliation when cleanup fails and fences stale cleanup", () => {
    store.getState().hydrate();
    store.getState().edit(draft());
    store.getState().freeze(draftInput(draft(), id));
    const revision = store.getState().record.revision;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(store.getState().complete(id, revision, "accepted", "task")).toBe(false);
    expect(store.getState().record.attempt?.phase).toBe("accepted");
    vi.restoreAllMocks();
    store.getState().discard();
    store.getState().edit(draft());
    expect(store.getState().complete(id, revision, "accepted", "task")).toBe(false);
    expect(store.getState().record.draft.title).toBe("Task");
  });
  it("clears only after acknowledged refusal cleanup", () => {
    store.getState().hydrate();
    store.getState().edit(draft());
    store.getState().freeze(draftInput(draft(), id));
    const revision = store.getState().record.revision;
    store.getState().refuse(id, revision);
    expect(store.getState().record.attempt).toBeNull();
    expect(store.getState().record.draft.prompt).toBe("Instruction");
  });
});
