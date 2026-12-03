import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import type { ChatAttachment } from "../composer/chat-attachments.ts";
import { ChatAttachmentRail } from "./chat-attachment-rail.tsx";

/** jsdom applies no CSS: the sheet is where the mixed rail's shapes are visible. */
const sheet = readFileSync(join(import.meta.dirname, "chat-attachment-rail.module.css"), "utf8");

const notes: ChatAttachment = {
  id: "notes",
  name: "notes.txt",
  kind: "text",
  size: 1229,
  text: "# hi",
};
const cat: ChatAttachment = {
  id: "cat",
  name: "cat.png",
  kind: "image",
  size: 1536,
  dataUrl: "data:image/png;base64,iVBORw0KGgo=",
};

describe("ChatAttachmentRail", () => {
  it("renders nothing without attachments", () => {
    const { container } = render(<ChatAttachmentRail attachments={[]} />);

    expect(container.innerHTML).toBe("");
  });

  it("renders a file as a card carrying its uppercase extension and byte size", () => {
    const { container } = render(<ChatAttachmentRail attachments={[notes]} />);

    const card = container.querySelector('[data-attachment-kind="file"]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("notes.txt");
    expect(card?.textContent).toContain("TXT · 1.2 KB");
    // jsdom does not apply the module sheet, so the 240x64 shape is read there.
    expect(sheet).toMatch(/\.card \{[^}]*width: 240px[^}]*height: 64px/s);
  });

  it("renders an image as a 64px square that opens the original, with no meta line", () => {
    const { container } = render(<ChatAttachmentRail attachments={[cat]} />);

    const item = container.querySelector('[data-attachment-kind="image"]');
    expect(item).not.toBeNull();
    expect(container.querySelector("img")?.getAttribute("src")).toBe(cat.dataUrl);
    expect(screen.queryByText(/PNG/)).toBeNull();
    expect(sheet).toMatch(/\.imageButton \{[^}]*width: 64px[^}]*height: 64px/s);

    fireEvent.click(screen.getByRole("button", { name: "View cat.png full size" }));
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download image" })).toBeTruthy();
  });

  it("shows the file glyph instead of a thumbnail for a text file", () => {
    const { container } = render(<ChatAttachmentRail attachments={[notes]} />);

    expect(container.querySelector("img")).toBeNull();
  });

  it("shows the extension alone when the attachment carries no size", () => {
    render(
      <ChatAttachmentRail
        attachments={[{ id: "r", name: "readme.md", kind: "text", text: "x" }]}
      />,
    );

    expect(screen.getByText("MD")).toBeTruthy();
  });

  it("removes by id, and drops the control while the composer is busy", () => {
    const onRemove = vi.fn();
    const { rerender } = render(<ChatAttachmentRail attachments={[notes]} onRemove={onRemove} />);

    fireEvent.click(screen.getByRole("button", { name: "Remove notes.txt" }));
    expect(onRemove).toHaveBeenCalledWith("notes");

    rerender(<ChatAttachmentRail attachments={[notes]} onRemove={onRemove} disabled />);
    expect(screen.queryByRole("button", { name: "Remove notes.txt" })).toBeNull();
  });

  it("hides the square control until hover or focus", () => {
    render(<ChatAttachmentRail attachments={[cat]} onRemove={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Remove cat.png" })).toBeTruthy();
    expect(sheet).toMatch(/\.imageItem \.remove \{[^}]*opacity: 0/s);
    expect(sheet).toMatch(/\.imageItem:hover \.remove,[\s\S]*?opacity: 1/);
    expect(sheet).not.toMatch(/pointer: coarse/);
  });

  it("reads the shared duration token instead of repeating the reduced-motion query", () => {
    render(<ChatAttachmentRail attachments={[cat]} onRemove={vi.fn()} />);

    // packages/ui-theme/src/motion.css owns the one reduced-motion block and zeroes
    // the duration tokens; verify-sheets fails a local query with no looping animation.
    expect(sheet).toMatch(
      /transition: opacity var\(--da-transition-duration\) var\(--da-ease-in-out\)/,
    );
    expect(sheet).not.toMatch(/@media \(prefers-reduced-motion/);
  });

  it("renders the upload states a carrier would report", () => {
    const { container, rerender } = render(
      <ChatAttachmentRail attachments={[notes]} uploadState="uploading" progress={0.4} />,
    );

    const bar = container.querySelector<HTMLElement>('[class*="progressBar"]');
    expect(screen.getByText("Uploading…")).toBeTruthy();
    expect(bar?.style.width).toBe("40%");
    expect(
      container.querySelector('[data-attachment-kind="file"]')?.getAttribute("data-upload-state"),
    ).toBe("uploading");

    rerender(<ChatAttachmentRail attachments={[notes]} uploadState="error" />);
    expect(screen.getByText("Upload failed")).toBeTruthy();
  });
});
