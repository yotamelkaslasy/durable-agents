import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatComposerPlanToggle } from "./chat-composer-plan-toggle.tsx";

/**
 * The reference's own PlanToggle suite (`chat-composer-controls.test.tsx:60-96`),
 * retyped onto the host fact: the chip renders only while `SessionView.planMode` says
 * on, and its one click is the off switch. The component never keeps a flag of its own,
 * so an off frame is a rerender with `enabled={false}` — never an internal toggle.
 */
describe("ChatComposerPlanToggle", () => {
  it("renders nothing while plan mode is off — the typed command is the way in", () => {
    const onTurnOff = vi.fn();
    const { container } = render(<ChatComposerPlanToggle enabled={false} onTurnOff={onTurnOff} />);

    expect(container.innerHTML).toBe("");
    expect(screen.queryByRole("button", { name: /plan/i })).toBeNull();
    expect(onTurnOff).not.toHaveBeenCalled();
  });

  it("is pressed, default, and carries the reference copy while plan mode is on", () => {
    render(<ChatComposerPlanToggle enabled onTurnOff={vi.fn()} />);

    const button = screen.getByRole("button", { name: "Turn plan mode off" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.getAttribute("data-variant")).toBe("default");
    expect(button.hasAttribute("data-plan-mode")).toBe(true);
    expect(button.textContent).toContain("Plan · writes held");
    // The rest glyph and the hover/focus glyph both ride the button.
    expect(button.querySelectorAll("svg")).toHaveLength(2);
  });

  it("asks the host to turn the mode off, and never flips itself", () => {
    const onTurnOff = vi.fn();
    render(<ChatComposerPlanToggle enabled onTurnOff={onTurnOff} />);

    fireEvent.click(screen.getByRole("button", { name: "Turn plan mode off" }));

    expect(onTurnOff).toHaveBeenCalledTimes(1);
    // The host frame is the only writer: with no new frame the switch is still on.
    expect(screen.getByRole("button", { name: "Turn plan mode off" })).toBeDefined();
  });

  it("stands down when the host frame says off", () => {
    const { rerender } = render(<ChatComposerPlanToggle enabled onTurnOff={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Turn plan mode off" })).toBeDefined();

    rerender(<ChatComposerPlanToggle enabled={false} onTurnOff={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "Turn plan mode off" })).toBeNull();
  });

  it("carries no click while disabled", () => {
    const onTurnOff = vi.fn();
    render(<ChatComposerPlanToggle enabled disabled onTurnOff={onTurnOff} />);

    fireEvent.click(screen.getByRole("button", { name: "Turn plan mode off" }));

    expect(onTurnOff).not.toHaveBeenCalled();
  });
});
