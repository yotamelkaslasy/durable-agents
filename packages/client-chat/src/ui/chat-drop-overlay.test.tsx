import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  ATTACHMENT_MAX_FILES,
  ATTACHMENT_MAX_IMAGE_BYTES,
  ATTACHMENT_MAX_TEXT_BYTES,
  appendAttachments,
  formatFileSize,
  readFilesAsAttachments,
  type ChatAttachment,
} from "../composer/chat-attachments.ts";
import { ChatComposer } from "./chat-composer.tsx";
import { ChatDropOverlay, type ChatDropOverlayProps } from "./chat-drop-overlay.tsx";

/** The real composer publishes the surface the overlay accepts a drop on. */
function renderOverlay(
  onFiles: (files: FileList) => void,
  extra: Partial<ChatDropOverlayProps> = {},
) {
  const view = render(
    <>
      <ChatComposer value="" onChange={vi.fn()} onSubmit={vi.fn()} onStop={vi.fn()} />
      <ChatDropOverlay onFiles={onFiles} {...extra} />
    </>,
  );
  const surface = view.container.querySelector("[data-composer-surface]");
  if (!surface) throw new Error("the composer surface must be rendered");
  return { surface, view };
}

/** jsdom carries no drag data transfer; the handlers read types, files, items and dropEffect. */
function fileTransfer(files: File[] = [], types: string[] = ["Files"], items: unknown[] = []) {
  return { types, files, dropEffect: "none", items };
}

/** One `DataTransferItem` whose entry API reports a directory (drop-events.ts:9-20). */
function directoryItem() {
  return { kind: "file", webkitGetAsEntry: () => ({ isDirectory: true }) };
}

function plainItem() {
  return { kind: "file", webkitGetAsEntry: () => ({ isDirectory: false }) };
}

const textFile = (name = "notes.md") => new File(["# hi"], name, { type: "text/markdown" });

const overlay = () => screen.queryByRole("status");

describe("ChatDropOverlay", () => {
  it("shows nothing until a file drag arrives", () => {
    renderOverlay(vi.fn());

    expect(overlay()).toBeNull();
    fireEvent.dragEnter(document.body, { dataTransfer: fileTransfer([], ["text/plain"]) });
    expect(overlay()).toBeNull();
  });

  it("announces the drop target and the limits while files are dragged", () => {
    const { surface } = renderOverlay(vi.fn());

    fireEvent.dragEnter(surface, { dataTransfer: fileTransfer([textFile()]) });

    const status = overlay();
    expect(status).not.toBeNull();
    expect(status?.textContent).toContain("Drop files onto the composer");
    expect(status?.textContent).toContain(`Up to ${ATTACHMENT_MAX_FILES} files`);
    expect(status?.textContent).toContain(formatFileSize(ATTACHMENT_MAX_IMAGE_BYTES));
    expect(status?.textContent).toContain(formatFileSize(ATTACHMENT_MAX_TEXT_BYTES));
  });

  it("marks the composer as the copy target and anywhere else as refused", () => {
    const { surface } = renderOverlay(vi.fn());

    const overComposer = fileTransfer([textFile()]);
    fireEvent.dragOver(surface, { dataTransfer: overComposer });
    expect(overComposer.dropEffect).toBe("copy");

    const elsewhere = fileTransfer([textFile()]);
    fireEvent.dragOver(document.body, { dataTransfer: elsewhere });
    expect(elsewhere.dropEffect).toBe("none");
  });

  it("adds a dropped batch through the intake and closes the overlay", () => {
    const onFiles = vi.fn();
    const { surface } = renderOverlay(onFiles);
    const file = textFile();

    fireEvent.dragEnter(surface, { dataTransfer: fileTransfer([file]) });
    fireEvent.drop(surface, { dataTransfer: fileTransfer([file]) });

    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0]?.[0]).toEqual([file]);
    expect(overlay()).toBeNull();
  });

  it("cannot bypass the cap: the whole batch reaches the intake, which rejects the overflow", async () => {
    const onFiles = vi.fn();
    const { surface } = renderOverlay(onFiles);
    const files = Array.from({ length: ATTACHMENT_MAX_FILES + 1 }, (_, index) =>
      textFile(`notes-${index}.md`),
    );
    const current: ChatAttachment[] = Array.from({ length: ATTACHMENT_MAX_FILES }, (_, index) => ({
      id: `kept-${index}`,
      name: `kept-${index}.md`,
      kind: "text",
      size: 4,
      text: "# hi",
    }));

    fireEvent.dragEnter(surface, { dataTransfer: fileTransfer(files) });
    fireEvent.drop(surface, { dataTransfer: fileTransfer(files) });

    // The drop hands over the whole batch: no file is sliced off here, so the
    // shared append (the controller's only append path, whose overflow toasts
    // "Attachment limit reached") is what enforces the 5-file cap.
    const handed = onFiles.mock.calls[0]?.[0] as unknown as File[];
    expect(handed).toHaveLength(ATTACHMENT_MAX_FILES + 1);
    const read = await readFilesAsAttachments(handed);
    const { next, dropped } = appendAttachments(current, read.accepted);
    // The cap is on the batch, not on the drop: with the rail already full every
    // dropped file is the overflow the toast names.
    expect(next).toHaveLength(ATTACHMENT_MAX_FILES);
    expect(dropped).toHaveLength(ATTACHMENT_MAX_FILES + 1);
  });

  it("ignores a drop beside the composer but still cancels the browser default", () => {
    const onFiles = vi.fn();
    const { surface } = renderOverlay(onFiles);

    fireEvent.dragEnter(surface, { dataTransfer: fileTransfer([textFile()]) });
    const elsewhere = document.createElement("p");
    document.body.append(elsewhere);

    // A false return means the handler cancelled the event: without that the
    // browser would navigate to the dropped file.
    expect(fireEvent.drop(elsewhere, { dataTransfer: fileTransfer([textFile()]) })).toBe(false);
    expect(onFiles).not.toHaveBeenCalled();
    expect(overlay()).toBeNull();
    elsewhere.remove();
  });

  it("keeps the overlay while the drag moves between elements", () => {
    const { surface } = renderOverlay(vi.fn());

    fireEvent.dragEnter(document.body, { dataTransfer: fileTransfer([textFile()]) });
    fireEvent.dragEnter(surface, { dataTransfer: fileTransfer([textFile()]) });
    fireEvent.dragLeave(surface, {
      dataTransfer: fileTransfer([textFile()]),
      clientX: 200,
      clientY: 200,
    });
    expect(overlay()).not.toBeNull();

    fireEvent.dragLeave(document.body, {
      dataTransfer: fileTransfer([textFile()]),
      clientX: 200,
      clientY: 200,
    });
    expect(overlay()).toBeNull();
  });

  it("hides the overlay when the drag ends, including off-window", () => {
    const { surface } = renderOverlay(vi.fn());

    fireEvent.dragEnter(surface, { dataTransfer: fileTransfer([textFile()]) });
    fireEvent.dragEnd(document.body, { dataTransfer: fileTransfer([textFile()]) });
    expect(overlay()).toBeNull();

    // Leaving through the window edge ends the drag without a document dragleave.
    fireEvent.dragEnter(surface, { dataTransfer: fileTransfer([textFile()]) });
    fireEvent.dragLeave(document.body, {
      dataTransfer: fileTransfer([textFile()]),
      clientX: 0,
      clientY: 0,
    });
    expect(overlay()).toBeNull();
  });

  // UIREV-2: the mask must leave the composer visible and ring it, so the
  // instruction "drop files onto the composer" points at something on screen.
  it("rings the composer instead of masking it", () => {
    const box = { top: 412, left: 224, width: 812, height: 96 };
    const rect = {
      ...box,
      right: 1036,
      bottom: 508,
      x: 224,
      y: 412,
      toJSON: () => box,
    } as DOMRect;
    const measure = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(rect);
    try {
      const { surface } = renderOverlay(vi.fn());
      fireEvent.dragEnter(surface, { dataTransfer: fileTransfer([textFile()]) });

      const target = document.querySelector<HTMLElement>("[data-chat-drop-target]");
      expect(target?.style.top).toBe("412px");
      expect(target?.style.left).toBe("224px");
      expect(target?.style.width).toBe("812px");
      expect(target?.style.height).toBe("96px");
      // The whole-viewport scrim is the fallback, not what rings a target that exists.
      expect(document.querySelector("[data-chat-drop-overlay]")?.textContent).toContain(
        "Drop files onto the composer",
      );
    } finally {
      measure.mockRestore();
    }
  });

  it("dims the viewport when there is no composer to ring", () => {
    render(<ChatDropOverlay onFiles={vi.fn()} />);

    fireEvent.dragEnter(document.body, { dataTransfer: fileTransfer([textFile()]) });

    expect(document.querySelector("[data-chat-drop-target]")).toBeNull();
    expect(overlay()).not.toBeNull();
  });

  it("ignores a text drag entirely", () => {
    const onFiles = vi.fn();
    const { surface } = renderOverlay(onFiles);

    expect(fireEvent.drop(surface, { dataTransfer: fileTransfer([], ["text/plain"]) })).toBe(true);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("names the owner's refusal and drops the limits line while blocked", () => {
    const { surface } = renderOverlay(vi.fn(), {
      canAccept: { ok: false, reason: "A run is in flight — wait for it to settle" },
    });

    fireEvent.dragEnter(surface, { dataTransfer: fileTransfer([textFile()]) });

    const status = overlay();
    expect(status).not.toBeNull();
    expect(status?.textContent).toContain("A run is in flight");
    expect(status?.textContent).not.toContain(`Up to ${ATTACHMENT_MAX_FILES} files`);
  });

  it("refuses the drop itself while blocked instead of intaking it", () => {
    const onFiles = vi.fn();
    const onRejected = vi.fn();
    const { surface } = renderOverlay(onFiles, {
      canAccept: { ok: false, reason: "A run is in flight" },
      onRejected,
    });
    const file = textFile();

    fireEvent.dragEnter(surface, { dataTransfer: fileTransfer([file]) });
    fireEvent.drop(surface, { dataTransfer: fileTransfer([file]) });

    expect(onFiles).not.toHaveBeenCalled();
    expect(onRejected.mock.calls[0]?.[1]).toBe("blocked");
    expect(overlay()).toBeNull();
  });

  it("refuses a dropped directory with a message instead of intaking an empty file", () => {
    const onFiles = vi.fn();
    const onRejected = vi.fn();
    const { surface } = renderOverlay(onFiles, { onRejected });
    const dropped = textFile("src");

    fireEvent.dragEnter(surface, {
      dataTransfer: fileTransfer([dropped], ["Files"], [directoryItem()]),
    });
    fireEvent.drop(surface, {
      dataTransfer: fileTransfer([dropped], ["Files"], [directoryItem()]),
    });

    expect(onFiles).not.toHaveBeenCalled();
    expect(onRejected.mock.calls[0]?.[1]).toBe("directory");
  });

  it("keeps ordinary drops working now that the entry API is read", () => {
    const onFiles = vi.fn();
    const { surface } = renderOverlay(onFiles);
    const file = textFile();

    fireEvent.dragEnter(surface, { dataTransfer: fileTransfer([file], ["Files"], [plainItem()]) });
    fireEvent.drop(surface, { dataTransfer: fileTransfer([file], ["Files"], [plainItem()]) });

    expect(onFiles).toHaveBeenCalledTimes(1);
  });

  it("reads no entry API on a browser that does not ship one", () => {
    const onFiles = vi.fn();
    const { surface } = renderOverlay(onFiles);
    const file = textFile();

    fireEvent.dragEnter(surface, {
      dataTransfer: fileTransfer([file], ["Files"], [{ kind: "file" }]),
    });
    fireEvent.drop(surface, { dataTransfer: fileTransfer([file], ["Files"], [{ kind: "file" }]) });

    expect(onFiles).toHaveBeenCalledTimes(1);
  });
});
