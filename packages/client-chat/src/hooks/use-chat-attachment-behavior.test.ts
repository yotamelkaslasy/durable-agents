import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ATTACHMENT_MAX_FILES, ATTACHMENT_MAX_TOTAL_BYTES } from "@durable-agents/contracts";
import { toast } from "sonner";

import type { AttachmentReadResult, ChatAttachment } from "../composer/chat-attachments.ts";
import { readFilesAsAttachments } from "../composer/chat-attachments.ts";
import { useChatAttachmentBehavior } from "./use-chat-attachment-behavior.ts";

// The hook's own carrier: the reference toasts through sonner, and a test that mounted a
// Toaster would assert on rendered chrome instead of on the sentence the product owns.
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

// Only the read is spied: the cap, the dedupe and the budget stay the real module's.
vi.mock("../composer/chat-attachments.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../composer/chat-attachments.ts")>();
  return { ...actual, readFilesAsAttachments: vi.fn(actual.readFilesAsAttachments) };
});

const readSpy = vi.mocked(readFilesAsAttachments);
const toastError = vi.mocked(toast.error);

/** `addFiles` takes a `FileList`; jsdom has no constructor for one, so an array stands in. */
const fileList = (files: File[]): FileList => files as unknown as FileList;

const textFile = (name: string, body = "# hi"): File =>
  new File([body], name, { type: "text/plain" });

const imageFile = (name: string, bytes: number): File =>
  new File([new Uint8Array(bytes)], name, { type: "image/png" });

const held = (index: number): ChatAttachment => ({
  id: `kept-${index}.md-4`,
  name: `kept-${index}.md`,
  kind: "text",
  size: 4,
  text: "# hi",
});

/** An attachment a held read returns, with an id the assertion can name. */
const readAttachment = (id: string, text = "# hi"): ChatAttachment => ({
  id,
  name: `${id}.txt`,
  kind: "text",
  size: text.length,
  text,
});

/** A payload-sized text attachment whose decoded byte count is exactly `bytes`. */
const payloadAttachment = (id: string, bytes: number): ChatAttachment => ({
  id,
  name: `${id}.txt`,
  kind: "text",
  size: bytes,
  text: "x".repeat(bytes),
});

type SetAttachments = (attachments: ChatAttachment[]) => void;

/** The draft list the last `setAttachments` call wrote. */
function lastWritten(setAttachments: ReturnType<typeof vi.fn>): ChatAttachment[] {
  const calls = setAttachments.mock.calls;
  return (calls[calls.length - 1]?.[0] ?? []) as ChatAttachment[];
}

type ResolveRead = (result: AttachmentReadResult) => void;

/** Hold the next read: the promise the hook awaits, settled by the test. */
function holdNextRead(): ResolveRead {
  let resolve!: ResolveRead;
  const read = new Promise<AttachmentReadResult>((settle) => {
    resolve = settle;
  });
  readSpy.mockReturnValueOnce(read);
  return resolve;
}

/** Settle a held read and flush its continuation plus the append queue's turn. */
async function settleRead(resolve: ResolveRead, result: AttachmentReadResult): Promise<void> {
  await act(async () => {
    resolve(result);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

type HarnessProps = {
  attachments: ChatAttachment[];
  setAttachments: SetAttachments;
  sessionId?: string;
  canAccept?: boolean;
};

function useIntake(props: HarnessProps) {
  return useChatAttachmentBehavior({
    attachments: props.attachments,
    setAttachments: props.setAttachments,
    sessionId: props.sessionId ?? "session-1",
    ...(props.canAccept === undefined ? {} : { canAccept: props.canAccept }),
  });
}

function harness(props: HarnessProps) {
  return renderHook(useIntake, { initialProps: props });
}

beforeEach(() => {
  readSpy.mockClear();
  toastError.mockClear();
});

describe("useChatAttachmentBehavior", () => {
  it("reports a refused file as `<name>: <reason>`, in the reader's own words", async () => {
    const setAttachments = vi.fn();
    const { result } = harness({ attachments: [], setAttachments });

    await act(async () => {
      result.current.addFiles(
        fileList([new File([new Uint8Array(4)], "scan.pdf", { type: "application/pdf" })]),
      );
    });

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith("scan.pdf: unsupported file type (application/pdf)");
    expect(setAttachments).toHaveBeenCalledWith([]);
  });

  it("counts the draft already on the rail against the per-submission total", async () => {
    const setAttachments = vi.fn();
    const kept: ChatAttachment = {
      id: "kept.png-3",
      name: "kept.png",
      kind: "image",
      size: 3,
      dataUrl: "data:image/png;base64,AQID",
    };
    const { result } = harness({ attachments: [kept], setAttachments });

    await act(async () => {
      result.current.addFiles(fileList([textFile("notes.md")]));
    });

    // The reader receives the draft's decoded bytes, so the total spans one submission.
    expect(readSpy.mock.calls[0]?.[1]).toEqual({ existingBytes: 3 });
    expect(toastError).not.toHaveBeenCalled();
  });

  it("reports an over-limit text file against its own limit", async () => {
    const setAttachments = vi.fn();
    const { result } = harness({ attachments: [], setAttachments });

    await act(async () => {
      result.current.addFiles(fileList([textFile("notes.txt", "x".repeat(60_000))]));
    });

    expect(toastError).toHaveBeenCalledWith("notes.txt: too large (59KB > 49KB limit)");
  });

  it("reports the overflow with the reference's plural rule", async () => {
    const setAttachments = vi.fn();
    const attachments = [0, 1, 2, 3, 4].map(held);
    const { result } = harness({ attachments, setAttachments });

    await act(async () => {
      result.current.addFiles(fileList([textFile("one.md"), textFile("two.md")]));
    });

    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith("Attachment limit reached: 2 files not added");
    expect(setAttachments).toHaveBeenCalledWith(attachments);
  });

  it("says `file` for a single overflowed file", async () => {
    const setAttachments = vi.fn();
    const { result } = harness({ attachments: [0, 1, 2, 3, 4].map(held), setAttachments });

    await act(async () => {
      result.current.addFiles(fileList([textFile("one.md")]));
    });

    expect(toastError).toHaveBeenCalledWith("Attachment limit reached: 1 file not added");
  });

  it("refuses intake while the owner says a run is in flight, reading nothing", async () => {
    const setAttachments = vi.fn();
    const { result } = harness({ attachments: [], setAttachments, canAccept: false });

    await act(async () => {
      result.current.addFiles(fileList([imageFile("huge.png", 300_000), textFile("notes.md")]));
    });

    expect(readSpy).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
    expect(setAttachments).not.toHaveBeenCalled();
  });

  it("appends an accepted batch, dropping a duplicate id instead of reporting it", async () => {
    const setAttachments = vi.fn();
    const { result } = harness({ attachments: [], setAttachments });

    await act(async () => {
      result.current.addFiles(
        fileList([textFile("a.md"), textFile("a.md"), textFile("b.md", "# x")]),
      );
    });

    expect(setAttachments).toHaveBeenCalledTimes(1);
    const next = setAttachments.mock.calls[0]?.[0] as ChatAttachment[];
    // The id is `<name>-<size>`, so the second identical pick is the same attachment.
    expect(next.map((file) => file.id)).toEqual(["a.md-4", "b.md-3"]);
    expect(next.every((file) => file.kind === "text")).toBe(true);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("keeps an attachment the rail already holds rather than adding it twice", async () => {
    const setAttachments = vi.fn();
    const already: ChatAttachment = {
      id: "a.md-4",
      name: "a.md",
      kind: "text",
      size: 4,
      text: "# hi",
    };
    const { result } = harness({ attachments: [already], setAttachments });

    await act(async () => {
      result.current.addFiles(fileList([textFile("a.md")]));
    });

    expect(setAttachments).toHaveBeenCalledWith([already]);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("does nothing for an empty batch", async () => {
    const setAttachments = vi.fn();
    const { result } = harness({ attachments: [], setAttachments });

    await act(async () => {
      result.current.addFiles(fileList([]));
    });

    expect(readSpy).not.toHaveBeenCalled();
    expect(setAttachments).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("keeps both picks when two concurrent reads finish in arrival order", async () => {
    const setAttachments = vi.fn();
    const resolveFirst = holdNextRead();
    const resolveSecond = holdNextRead();
    const { result } = harness({ attachments: [], setAttachments });

    await act(async () => {
      result.current.addFiles(fileList([textFile("a.md")]));
      result.current.addFiles(fileList([textFile("b.md", "# x")]));
    });
    await settleRead(resolveFirst, { accepted: [readAttachment("a.md-4")], rejected: [] });
    await settleRead(resolveSecond, { accepted: [readAttachment("b.md-3")], rejected: [] });

    // The second completion appends against the first one's draft, not the empty one it saw.
    expect(setAttachments).toHaveBeenCalledTimes(2);
    expect(lastWritten(setAttachments).map((file) => file.id)).toEqual(["a.md-4", "b.md-3"]);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("keeps both picks when two concurrent reads finish in reverse order", async () => {
    const setAttachments = vi.fn();
    const resolveFirst = holdNextRead();
    const resolveSecond = holdNextRead();
    const { result } = harness({ attachments: [], setAttachments });

    await act(async () => {
      result.current.addFiles(fileList([textFile("a.md")]));
      result.current.addFiles(fileList([textFile("b.md", "# x")]));
    });
    await settleRead(resolveSecond, { accepted: [readAttachment("b.md-3")], rejected: [] });
    await settleRead(resolveFirst, { accepted: [readAttachment("a.md-4")], rejected: [] });

    expect(setAttachments).toHaveBeenCalledTimes(2);
    expect(lastWritten(setAttachments).map((file) => file.id)).toEqual(["b.md-3", "a.md-4"]);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("keeps an attachment removed during intake removed, and still adds the new pick", async () => {
    const setAttachments = vi.fn();
    const removed = held(0);
    const remaining = held(1);
    const resolveRead = holdNextRead();
    const view = harness({ attachments: [removed, remaining], setAttachments });

    await act(async () => {
      view.result.current.addFiles(fileList([textFile("new.md")]));
    });
    view.rerender({ attachments: [remaining], setAttachments });
    await settleRead(resolveRead, { accepted: [readAttachment("new.md-4")], rejected: [] });

    // The read appends against the draft as it is now: the removed file stays removed and
    // the file read while it was there still lands.
    expect(lastWritten(setAttachments).map((file) => file.id)).toEqual([remaining.id, "new.md-4"]);
  });

  it("discards intake the reader emptied, instead of resurrecting the removed attachment", async () => {
    const setAttachments = vi.fn();
    const resolveRead = holdNextRead();
    const view = harness({ attachments: [held(0)], setAttachments });

    await act(async () => {
      view.result.current.addFiles(fileList([textFile("new.md")]));
    });
    // Removing the last attachment is indistinguishable from a send or a clear here; the
    // deliberate choice is to drop the pending batch (the reader can pick again).
    view.rerender({ attachments: [], setAttachments });
    await settleRead(resolveRead, { accepted: [readAttachment("new.md-4")], rejected: [] });

    expect(setAttachments).not.toHaveBeenCalled();
  });

  it("discards a read that lands after the draft was sent or cleared", async () => {
    const setAttachments = vi.fn();
    const resolveRead = holdNextRead();
    const view = harness({ attachments: [held(0)], setAttachments });

    await act(async () => {
      view.result.current.addFiles(fileList([textFile("new.md")]));
    });
    view.rerender({ attachments: [], setAttachments, canAccept: false });
    await settleRead(resolveRead, { accepted: [readAttachment("new.md-4")], rejected: [] });

    expect(setAttachments).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("discards a read whose session changed while it was in flight", async () => {
    const setAttachments = vi.fn();
    const resolveRead = holdNextRead();
    const view = harness({ attachments: [], setAttachments });

    await act(async () => {
      view.result.current.addFiles(fileList([textFile("new.md")]));
    });
    view.rerender({ attachments: [], setAttachments, sessionId: "session-2" });
    await settleRead(resolveRead, { accepted: [readAttachment("new.md-4")], rejected: [] });

    expect(setAttachments).not.toHaveBeenCalled();
  });

  it("discards a read that lands after unmount", async () => {
    const setAttachments = vi.fn();
    const resolveRead = holdNextRead();
    const view = harness({ attachments: [], setAttachments });

    await act(async () => {
      view.result.current.addFiles(fileList([textFile("new.md")]));
    });
    view.unmount();
    await settleRead(resolveRead, { accepted: [readAttachment("new.md-4")], rejected: [] });

    expect(setAttachments).not.toHaveBeenCalled();
  });

  it("rechecks the byte total at append time and drops only the second batch's overflow", async () => {
    const setAttachments = vi.fn();
    const resolveFirst = holdNextRead();
    const resolveSecond = holdNextRead();
    const { result } = harness({ attachments: [], setAttachments });

    await act(async () => {
      result.current.addFiles(fileList([textFile("first.txt", "a")]));
      result.current.addFiles(fileList([textFile("second.txt", "b")]));
    });
    // Each batch is acceptable against the total on its own; together they are not.
    const firstBatch = payloadAttachment("first", Math.floor(ATTACHMENT_MAX_TOTAL_BYTES / 2));
    const secondFits = payloadAttachment("second-fits", ATTACHMENT_MAX_TOTAL_BYTES / 2 - 200_000);
    const secondOverflow = payloadAttachment("second-overflow", 400_000);
    await settleRead(resolveFirst, { accepted: [firstBatch], rejected: [] });
    await settleRead(resolveSecond, { accepted: [secondFits, secondOverflow], rejected: [] });

    // The first batch and the second batch's part that fits stay; only its overflow is dropped.
    expect(lastWritten(setAttachments).map((file) => file.id)).toEqual(["first", "second-fits"]);
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith("Attachment limit reached: 1 file not added");
  });

  it("rechecks the five-file cap at append time, never dropping what the draft holds", async () => {
    const setAttachments = vi.fn();
    const resolveFirst = holdNextRead();
    const resolveSecond = holdNextRead();
    const kept = Array.from({ length: ATTACHMENT_MAX_FILES }, (_, index) => held(index));
    const view = harness({ attachments: kept, setAttachments });

    await act(async () => {
      view.result.current.addFiles(fileList([textFile("a.md")]));
      view.result.current.addFiles(fileList([textFile("b.md", "# x")]));
    });
    await settleRead(resolveFirst, { accepted: [readAttachment("a.md-4")], rejected: [] });
    await settleRead(resolveSecond, { accepted: [readAttachment("b.md-3")], rejected: [] });

    // The draft stays exactly the five it held; both picks are the overflow the reader hears about.
    expect(lastWritten(setAttachments).map((file) => file.id)).toEqual(kept.map((file) => file.id));
    expect(lastWritten(setAttachments)).toHaveLength(ATTACHMENT_MAX_FILES);
    expect(toastError).toHaveBeenCalledTimes(2);
    expect(toastError).toHaveBeenCalledWith("Attachment limit reached: 1 file not added");
  });

  it("fills the last slot once when two concurrent picks race for it", async () => {
    const setAttachments = vi.fn();
    const resolveFirst = holdNextRead();
    const resolveSecond = holdNextRead();
    const kept = Array.from({ length: ATTACHMENT_MAX_FILES - 1 }, (_, index) => held(index));
    const view = harness({ attachments: kept, setAttachments });

    await act(async () => {
      view.result.current.addFiles(fileList([textFile("a.md")]));
      view.result.current.addFiles(fileList([textFile("b.md", "# x")]));
    });
    await settleRead(resolveFirst, { accepted: [readAttachment("a.md-4")], rejected: [] });
    await settleRead(resolveSecond, { accepted: [readAttachment("b.md-3")], rejected: [] });

    // One slot, one winner: the first completion fills it and the second is the overflow.
    expect(lastWritten(setAttachments).map((file) => file.id)).toEqual([
      ...kept.map((file) => file.id),
      "a.md-4",
    ]);
    expect(toastError).toHaveBeenCalledWith("Attachment limit reached: 1 file not added");
  });
});
