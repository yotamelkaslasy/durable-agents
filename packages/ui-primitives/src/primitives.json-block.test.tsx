import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { JsonBlock } from "./json-block.tsx";

const payload = JSON.stringify({ ok: true, items: [1, 2, 3] }, null, 2);

describe("JsonBlock", () => {
  it("renders collapsed by default: the label is visible, the body is not", () => {
    render(
      <JsonBlock label="Out" body={payload} truncatedLabel={(total) => `truncated ${total}`} />,
    );
    expect(screen.getByRole("button", { name: "Out", expanded: false })).toBeTruthy();
    // The body is one text node; skipping the normalizer keeps "verbatim" exact.
    expect(screen.queryByText(payload, { normalizer: (text) => text })).toBeNull();
  });

  it("opens on toggle and renders the body verbatim", () => {
    render(
      <JsonBlock label="Out" body={payload} truncatedLabel={(total) => `truncated ${total}`} />,
    );
    const button = screen.getByRole("button", { name: "Out" });
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(payload, { normalizer: (text) => text }).textContent).toBe(payload);
  });

  it("opens by default when asked", () => {
    render(
      <JsonBlock label="Out" body={payload} defaultOpen truncatedLabel={(total) => `t ${total}`} />,
    );
    expect(screen.getByText(payload, { normalizer: (text) => text })).toBeTruthy();
  });

  it("caps a long body and appends the truncation label with the full length", () => {
    const long = "x".repeat(21_000);
    render(
      <JsonBlock label="Out" body={long} defaultOpen truncatedLabel={(total) => `cap ${total}`} />,
    );
    const pre = screen.getByText(/cap 21000/);
    expect(pre.textContent).toContain("cap 21000");
    expect(pre.textContent?.length).toBeLessThan(long.length + 16);
  });
});
