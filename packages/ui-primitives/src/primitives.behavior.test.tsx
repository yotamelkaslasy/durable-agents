import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { Button } from "./button.tsx";
import { IconPanelLeftRegular, IconSendRegular } from "./icons/index.ts";
import { Input, Textarea } from "./input.tsx";
import { Label } from "./label.tsx";
import { Spinner } from "./spinner.tsx";

describe("controls", () => {
  it("publishes variant and size as data attributes", () => {
    render(
      <Button variant="ghost" size="sm">
        Save
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Save" });
    expect(button.getAttribute("data-variant")).toBe("ghost");
    expect(button.getAttribute("data-size")).toBe("sm");
    expect(button.getAttribute("data-slot")).toBe("button");
  });

  it("calls the click handler", () => {
    let clicks = 0;
    render(<Button onClick={() => (clicks += 1)}>Send</Button>);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(clicks).toBe(1);
  });

  it("keeps typed field values", () => {
    render(
      <Label>
        Prompt
        <Textarea defaultValue="" />
      </Label>,
    );
    const field = screen.getByRole("textbox", { name: "Prompt" });
    fireEvent.change(field, { target: { value: "hello" } });
    expect((field as HTMLTextAreaElement).value).toBe("hello");
  });

  it("renders an input", () => {
    render(<Input aria-label="Name" defaultValue="ada" />);
    expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("ada");
  });

  it("exposes a spinner status only when a label is passed", () => {
    const { rerender } = render(<Spinner />);
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<Spinner label="Working" />);
    expect(screen.getByRole("status", { name: "Working" })).toBeTruthy();
  });

  it("renders send and panel icons as hidden svg", () => {
    const { container } = render(
      <div>
        <IconSendRegular />
        <IconPanelLeftRegular />
      </div>,
    );
    const icons = container.querySelectorAll("svg");
    expect(icons).toHaveLength(2);
    for (const icon of icons) expect(icon.getAttribute("aria-hidden")).toBe("true");
  });
});
