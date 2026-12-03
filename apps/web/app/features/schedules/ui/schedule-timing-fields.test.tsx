import { fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { emptyTiming, TIMING_KINDS } from "../schedule-timing-input.ts";
import { ScheduleTimingFields } from "./schedule-timing-fields.tsx";
describe("schedule timing fields", () => {
  it("offers all seven timing kinds and requires an offset for Once", async () => {
    const onChange = vi.fn();
    render(<ScheduleTimingFields value={emptyTiming()} onChange={onChange} />);
    expect(screen.getByLabelText("Once instant (explicit UTC offset)")).toBeTruthy();
    fireEvent.click(screen.getByRole("combobox", { name: "Timing kind" }));
    expect(await screen.findAllByRole("option")).toHaveLength(TIMING_KINDS.length);
    const weekly = screen.getByRole("option", { name: "Weekly" });
    fireEvent.pointerDown(weekly, { pointerType: "mouse" });
    fireEvent.click(weekly);
    expect(onChange).toHaveBeenCalledWith({ ...emptyTiming(), kind: "weekly" });
  });
  it("supports keyboard timing selection", async () => {
    const onChange = vi.fn();
    render(<ScheduleTimingFields value={emptyTiming()} onChange={onChange} />);
    const trigger = screen.getByRole("combobox", { name: "Timing kind" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const interval = await screen.findByRole("option", { name: "Interval" });
    interval.focus();
    fireEvent.keyDown(interval, { key: "Enter" });
    fireEvent.keyUp(interval, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith({ ...emptyTiming(), kind: "every" });
  });
  it.each([
    ["after", "Delay seconds (minimum 1)"],
    ["every", "Interval seconds (minimum 60)"],
    ["daily", "Time (HH:mm)"],
    ["weekly", "Weekdays (1–7, Monday–Sunday)"],
    ["cron", "Cron expression"],
    ["rrule", "RRULE with explicit-zone or UTC DTSTART"],
  ] as const)("keeps %s timing fields editable", (kind, label) => {
    const onChange = vi.fn();
    render(<ScheduleTimingFields value={{ ...emptyTiming(), kind }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(label), {
      target: { value: kind === "daily" ? "12:00" : "12" },
    });
    expect(onChange).toHaveBeenCalled();
  });
  it("does not inspect the platform zone during server rendering", () => {
    const platform = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(() => {
      throw new Error("server zone must not be read");
    });
    try {
      const html = renderToString(
        <ScheduleTimingFields value={{ ...emptyTiming(), kind: "daily" }} onChange={() => {}} />,
      );
      expect(html).not.toContain("Browser zone suggestion");
      expect(platform).not.toHaveBeenCalled();
    } finally {
      platform.mockRestore();
    }
  });

  it("shows inspectable calendar zone suggestion without selecting it", () => {
    render(
      <ScheduleTimingFields value={{ ...emptyTiming(), kind: "daily" }} onChange={() => {}} />,
    );
    expect((screen.getByLabelText("IANA time zone") as HTMLInputElement).value).toBe("");
    expect(screen.getByText(/Browser zone suggestion/)).toBeTruthy();
  });
});
