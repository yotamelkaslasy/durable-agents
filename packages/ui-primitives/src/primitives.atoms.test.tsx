import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "./alert.tsx";
import { Badge, type BadgeVariant } from "./badge.tsx";
import { writeClipboard } from "./clipboard.ts";
import { DisclosureRow } from "./disclosure-row.tsx";
import { headTailCap } from "./head-tail-cap.ts";
import { PathLabel } from "./path-label.tsx";
import { Pill } from "./pill.tsx";
import { RunningStatus } from "./running-status.tsx";
import { StateDot } from "./state-dot.tsx";
import { Tag, type TagTone } from "./tag.tsx";

const here = dirname(fileURLToPath(import.meta.url));
const sheet = (name: string) => readFileSync(join(here, name), "utf8");

describe("Badge", () => {
  it("renders a span that publishes its variant, defaulting to `default`", () => {
    const { container, unmount } = render(<Badge>3 files</Badge>);
    const span = container.firstElementChild as HTMLSpanElement;
    expect(span.tagName).toBe("SPAN");
    expect(span.getAttribute("data-slot")).toBe("badge");
    expect(span.getAttribute("data-variant")).toBe("default");
    expect(span.textContent).toBe("3 files");
    unmount();
  });

  it("carries every variant as a data attribute the sheet keys on", () => {
    const variants: readonly BadgeVariant[] = [
      "default",
      "secondary",
      "destructive",
      "success",
      "outline",
      "ghost",
      "link",
    ];
    for (const variant of variants) {
      const { container, unmount } = render(<Badge variant={variant}>probe</Badge>);
      expect(container.firstElementChild?.getAttribute("data-variant")).toBe(variant);
      unmount();
    }
  });

  it("keeps a caller class and forwards span props", () => {
    const { container, unmount } = render(
      <Badge className="probe" title="a hint" data-probe="x">
        probe
      </Badge>,
    );
    const span = container.firstElementChild as HTMLSpanElement;
    expect(span.getAttribute("class")).toContain("probe");
    expect(span.getAttribute("title")).toBe("a hint");
    expect(span.getAttribute("data-probe")).toBe("x");
    unmount();
  });

  it("keeps the chip on the token ladder", () => {
    const css = sheet("badge.module.css");
    expect(css).toContain("border-radius: var(--da-radius-full)");
    expect(css).toContain("height: 1.25rem");
  });
});

describe("Pill", () => {
  it("is a static span without an onClick and a button with one", () => {
    const staticPill = render(<Pill>done</Pill>);
    expect(staticPill.container.firstElementChild?.textContent).toBe("done");
    expect(staticPill.container.firstElementChild?.tagName).toBe("SPAN");
    expect(screen.queryByRole("button")).toBeNull();
    staticPill.unmount();

    render(<Pill onClick={() => {}}>all</Pill>);
    expect(screen.getByRole("button", { name: "all" })).toBeTruthy();
  });

  it("reports the click and the selected state the sheet keys on", () => {
    const onClick = vi.fn();
    const { unmount } = render(
      <Pill active onClick={onClick}>
        all
      </Pill>,
    );
    const button = screen.getByRole("button", { name: "all" });
    expect(button.getAttribute("data-active")).toBe("true");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    unmount();

    // An inactive pill carries no attribute at all, so [data-active] cannot match it.
    const inactive = render(<Pill onClick={() => {}}>all</Pill>);
    expect(screen.getByRole("button", { name: "all" }).hasAttribute("data-active")).toBe(false);
    inactive.unmount();
  });

  it("keeps the capsule on the token ladder", () => {
    const css = sheet("pill.module.css");
    expect(css).toContain("border-radius: var(--da-radius-full)");
    expect(css).toContain("height: var(--da-space-24)");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}|rgba?\(|hsla?\(/);
  });
});

describe("Tag", () => {
  it("renders a span with the tone published as a data attribute", () => {
    const tones: readonly TagTone[] = [
      "outline",
      "solid",
      "neutral",
      "quiet",
      "success",
      "info",
      "warning",
      "danger",
    ];
    for (const tone of tones) {
      const { container, unmount } = render(<Tag tone={tone}>probe</Tag>);
      const span = container.firstElementChild as HTMLSpanElement;
      expect(span.tagName).toBe("SPAN");
      expect(span.getAttribute("data-tone")).toBe(tone);
      unmount();
    }
  });

  it("defaults to the outline tone and keeps a caller class", () => {
    const { container, unmount } = render(<Tag className="probe">probe</Tag>);
    const span = container.firstElementChild;
    expect(span?.getAttribute("data-tone")).toBe("outline");
    expect(span?.getAttribute("class")).toContain("probe");
    unmount();
  });

  it("passes span props through, so a consumer keeps its data hook and title", () => {
    const { container, unmount } = render(
      <Tag tone="warning" data-probe="x" title="a hint">
        probe
      </Tag>,
    );
    const span = container.firstElementChild as HTMLSpanElement;
    expect(span.getAttribute("data-probe")).toBe("x");
    expect(span.getAttribute("title")).toBe("a hint");
    unmount();
  });

  it("declares every tone once, over the token sheet", () => {
    const css = sheet("tag.module.css");
    for (const tone of [
      "outline",
      "solid",
      "neutral",
      "quiet",
      "success",
      "info",
      "warning",
      "danger",
    ]) {
      const matches = css.match(new RegExp(`tag\\[data-tone='${tone}'\\]`, "g")) ?? [];
      expect(matches.length, tone).toBe(1);
    }
    expect(css).toContain("border-radius: var(--da-radius-full)");
    expect(css).toContain("font-size: var(--da-text-2xs)");
  });
});

describe("Alert", () => {
  it("announces itself and defaults to the default variant", () => {
    render(
      <Alert>
        <AlertTitle>Stream stopped</AlertTitle>
        <AlertDescription>The host closed the socket.</AlertDescription>
      </Alert>,
    );

    const alert = screen.getByRole("alert");
    expect(alert.getAttribute("data-slot")).toBe("alert");
    expect(alert.getAttribute("data-variant")).toBe("default");
    expect(screen.getByText("Stream stopped")).toBeTruthy();
    expect(screen.getByText("The host closed the socket.")).toBeTruthy();
  });

  it("publishes the destructive variant and the title/description/action slots", () => {
    const { container } = render(
      <Alert variant="destructive">
        <AlertTitle>Stream failed</AlertTitle>
        <AlertDescription>Retry the turn.</AlertDescription>
        <AlertAction>
          <button type="button">Retry</button>
        </AlertAction>
      </Alert>,
    );

    expect(screen.getByRole("alert").getAttribute("data-variant")).toBe("destructive");
    expect(container.querySelector("[data-slot='alert-title']")).not.toBeNull();
    expect(container.querySelector("[data-slot='alert-description']")).not.toBeNull();
    expect(container.querySelector("[data-slot='alert-action']")).not.toBeNull();
  });

  it("gives a leading icon a column that spans both rows", () => {
    const css = sheet("alert.module.css");
    expect(css).toContain(".alert:has(> svg)");
    expect(css).toContain("grid-template-columns: auto 1fr");
  });
});

describe("StateDot", () => {
  it("publishes each solid state on data-state and hides itself from assistive tech", () => {
    for (const state of ["done", "warning", "error", "idle"] as const) {
      const { container, unmount } = render(<StateDot state={state} />);
      const dot = container.firstElementChild;
      expect(dot?.getAttribute("data-state")).toBe(state);
      expect(dot?.getAttribute("aria-hidden")).toBe("true");
      unmount();
    }
  });

  it("renders ongoing as a spinner rather than a dot", () => {
    const { container } = render(<StateDot state="ongoing" />);
    const spinner = container.firstElementChild;
    expect(spinner).toBeInstanceOf(SVGElement);
    expect(spinner?.getAttribute("aria-hidden")).toBe("true");
  });

  it("takes the slot edge from size, defaulting to 14 ongoing and 10 solid", () => {
    const dot = render(<StateDot state="idle" />);
    const solid = dot.container.firstElementChild as HTMLElement;
    expect(solid.style.width).toBe("10px");
    expect(solid.style.height).toBe("10px");
    dot.unmount();

    const spinner = render(<StateDot state="ongoing" />);
    const svg = spinner.container.firstElementChild as SVGSVGElement;
    expect(svg.getAttribute("width")).toBe("14");
    expect(svg.getAttribute("height")).toBe("14");
    spinner.unmount();

    const sized = render(<StateDot state="ongoing" size={20} />);
    const big = sized.container.firstElementChild as SVGSVGElement;
    expect(big.getAttribute("width")).toBe("20");
    expect(big.getAttribute("height")).toBe("20");
    sized.unmount();
  });

  it("renders the step appearance as a ring, filled with a check when done", () => {
    const pending = render(<StateDot state="idle" appearance="step" />);
    const ring = pending.container.firstElementChild as HTMLElement;
    // The ring is decorative: no check glyph until the state is done.
    expect(ring.childElementCount).toBe(0);
    pending.unmount();

    const done = render(<StateDot state="done" appearance="step" size={16} />);
    const filled = done.container.firstElementChild as HTMLElement;
    // The check takes the ring's inner edge, so it never touches the 1.5px stroke.
    expect(filled.firstElementChild?.getAttribute("width")).toBe("14");
    done.unmount();

    // The compact appearance never carries the check, whatever the state.
    const dot = render(<StateDot state="done" />);
    expect(dot.container.firstElementChild?.childElementCount).toBe(0);
    dot.unmount();
  });

  it("pins the loader to document time zero on mount and on every restart", () => {
    const animations = [{ startTime: 120 as number | null }, { startTime: null as number | null }];
    const getAnimations = vi.fn(() => animations);
    Object.defineProperty(SVGElement.prototype, "getAnimations", {
      configurable: true,
      value: getAnimations,
    });
    try {
      const { container, unmount } = render(<StateDot state="ongoing" />);
      const svg = container.firstElementChild as SVGSVGElement;
      expect(getAnimations).toHaveBeenCalledWith({ subtree: true });
      expect(animations.map((animation) => animation.startTime)).toEqual([0, 0]);

      // A reorder or a re-show restarts the CSS animation; the listener re-pins it.
      animations[0]!.startTime = 900;
      animations[1]!.startTime = 900;
      svg.dispatchEvent(new Event("animationstart"));
      expect(animations.map((animation) => animation.startTime)).toEqual([0, 0]);

      expect(() => unmount()).not.toThrow();
    } finally {
      delete (SVGElement.prototype as unknown as Record<string, unknown>).getAnimations;
    }
  });
});

describe("RunningStatus", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("announces the static label from a status live region", () => {
    render(<RunningStatus label="Working" startMs={Date.now()} />);

    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toContain("Working");
  });

  it("shows the elapsed time in m:ss and ticks without re-rendering the parent", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const renders = vi.fn();
    // Read the clock in the test body, not in the probe: a component that calls
    // `Date.now()` while rendering fails the repo's purity lint.
    const startMs = Date.now() - 65_000;
    function Probe() {
      renders();
      return <RunningStatus label="Working" startMs={startMs} active />;
    }

    render(<Probe />);
    expect(screen.getByText(/1:05/)).toBeTruthy();
    const renderCount = renders.mock.calls.length;
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText(/1:10/)).toBeTruthy();
    expect(renders.mock.calls.length).toBe(renderCount);
  });

  it("stops the clock when inactive", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));

    const { rerender } = render(
      <RunningStatus label="Working" startMs={Date.now() - 1000} active />,
    );
    expect(screen.getByText(/0:01/)).toBeTruthy();
    rerender(<RunningStatus label="Working" startMs={Date.now() - 1000} />);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByText(/0:01/)).toBeTruthy();
  });

  it("states the label alone when no start exists, rather than clocking 0:00", () => {
    render(<RunningStatus label="Working..." active />);

    const status = screen.getByRole("status");
    const content = status.querySelector("[aria-hidden='true']");
    expect(content?.textContent).toBe("Working...");
    expect(status.textContent).not.toContain("0:00");
  });

  it("keeps the ticking copy out of the accessible tree", () => {
    render(<RunningStatus label="Working" startMs={Date.now()} />);
    const status = screen.getByRole("status");
    const content = status.querySelector("[aria-hidden='true']");
    expect(content?.textContent).toContain("0:00");
    // The announced copy is the label alone, so a tick never re-announces the row.
    const announced = [...status.children].filter(
      (child) => child.getAttribute("aria-hidden") !== "true",
    );
    expect(announced.map((child) => child.textContent).join("")).toBe("Working");
  });
});

describe("DisclosureRow", () => {
  it("reveals its body from a native button and announces the state", () => {
    render(
      <DisclosureRow label="Output (2 KB)">
        <p>boot ok</p>
      </DisclosureRow>,
    );

    const trigger = screen.getByRole("button", { name: "Output (2 KB)" });
    // A native button: the browser activates it on Enter and Space, which is the
    // keyboard support this row promises rather than a handler of its own.
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("boot ok")).toBeNull();

    fireEvent.click(trigger);

    expect(
      screen.getByRole("button", { name: "Output (2 KB)" }).getAttribute("aria-expanded"),
    ).toBe("true");
    expect(screen.getByText("boot ok")).toBeTruthy();
  });

  it("starts open when asked, and keeps the trailing slot outside the body", () => {
    render(
      <DisclosureRow label="Output" defaultOpen trailing={<span>3 files</span>}>
        <p>boot ok</p>
      </DisclosureRow>,
    );

    expect(screen.getByText("boot ok")).toBeTruthy();
    expect(screen.getByText("3 files")).toBeTruthy();
  });

  it("reports every toggle to the caller", () => {
    const onOpenChange = vi.fn();
    render(
      <DisclosureRow label="Details" onOpenChange={onOpenChange}>
        <p>body</p>
      </DisclosureRow>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    // base-ui passes its own event details as a second argument.
    expect(onOpenChange.mock.calls[0]?.[0]).toBe(true);
  });

  it("keeps the shared 24px row: a 16px leading box with a 14px glyph", () => {
    const css = sheet("disclosure-row.module.css");
    const ruleBody = (selector: string): string => {
      const start = css.indexOf(`${selector} {`);
      expect(start, `${selector} is declared`).toBeGreaterThan(-1);
      return css.slice(start, css.indexOf("}", start));
    };
    expect(ruleBody(".trigger")).toContain("min-height: var(--da-space-24)");
    const leading = ruleBody(".leading");
    expect(leading).toContain("width: var(--da-space-16)");
    expect(leading).toContain("height: var(--da-space-24)");
    expect(ruleBody(".leading svg")).toContain("width: var(--da-space-14)");
    // The open state rides the trigger's own aria-expanded; the sheet needs no flag.
    expect(css).toContain(".trigger[aria-expanded='true'] .chevron");
  });
});

const LONG_PATH = "apps/web/src/features/ai/ui/chat-question-card.tsx";

/** A ResizeObserver the test drives: reports one configured box width on observe. */
class FakeResizeObserver {
  static width = 0;
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(element: Element) {
    this.callback(
      [
        {
          target: element,
          contentRect: { width: FakeResizeObserver.width },
        } as ResizeObserverEntry,
      ],
      this,
    );
  }
  unobserve() {}
  disconnect() {}
}

/** Render a label whose measured box is `width` px wide. */
function renderAtWidth(path: string, width: number) {
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  FakeResizeObserver.width = width;
  return render(<PathLabel path={path} />);
}

const label = (container: HTMLElement) => container.firstElementChild;
/** The painted slice: the root's aria-hidden first child once the path is clipped. */
const visibleText = (container: HTMLElement) => {
  const slice = label(container)?.firstElementChild;
  return slice?.getAttribute("aria-hidden") === "true" ? (slice.textContent ?? "") : "";
};

describe("PathLabel", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders the whole path when nothing measured the box, with the full path for assistive tech", () => {
    const { container } = render(<PathLabel path={LONG_PATH} />);

    expect(label(container)?.getAttribute("title")).toBe(LONG_PATH);
    expect(label(container)?.hasAttribute("data-clipped")).toBe(false);
    expect(container.textContent).toBe(LONG_PATH);
  });

  it("keeps a path that fits the measured box", () => {
    const { container } = renderAtWidth("src/index.ts", 400);

    expect(label(container)?.hasAttribute("data-clipped")).toBe(false);
    expect(container.textContent).toBe("src/index.ts");
  });

  it("clips from the left once the box is narrower than the path, keeping the tail", () => {
    const { container } = renderAtWidth(LONG_PATH, 60);

    const visible = visibleText(container);
    expect(label(container)?.hasAttribute("data-clipped")).toBe(true);
    expect(visible.startsWith("…")).toBe(true);
    expect(LONG_PATH.endsWith(visible.slice(1))).toBe(true);
    expect(visible).not.toContain("apps");
    // The fallback charges 8px per character, so a 60px box fits the ellipsis
    // plus exactly six characters: the arithmetic, asserted through the render.
    expect(visible).toHaveLength(7);
  });

  it("keeps the full path in title and in the hidden copy while clipped", () => {
    const { container } = renderAtWidth(LONG_PATH, 60);

    expect(label(container)?.getAttribute("title")).toBe(LONG_PATH);
    // The visible slice is aria-hidden; the hidden copy is what assistive tech reads.
    expect(container.textContent).toContain(LONG_PATH);
  });

  it("shows the marker alone when even one character does not fit, and nothing for an empty path", () => {
    const tiny = renderAtWidth(LONG_PATH, 4);
    expect(label(tiny.container)?.hasAttribute("data-clipped")).toBe(true);
    expect(visibleText(tiny.container)).toBe("…");

    const zero = renderAtWidth(LONG_PATH, 0);
    expect(visibleText(zero.container)).toBe("…");

    const empty = renderAtWidth("", 60);
    expect(label(empty.container)?.hasAttribute("data-clipped")).toBe(false);
    expect(empty.container.textContent).toBe("");
  });
});

describe("headTailCap", () => {
  it("splits a capped list into a head and a tail and reports what is hidden", () => {
    expect(headTailCap(20, 10, false)).toEqual({
      hidden: 10,
      capped: true,
      headLines: 5,
      tailLines: 5,
    });
  });

  it("does not cap a list at or under the cap", () => {
    expect(headTailCap(10, 10, false)).toEqual({
      hidden: 0,
      capped: false,
      headLines: 5,
      tailLines: 5,
    });
    const short = headTailCap(4, 10, false);
    expect(short.capped).toBe(false);
    expect(short.hidden).toBe(-6);
    expect(short.headLines + short.tailLines).toBe(10);
  });

  it("keeps the split metrics while the caller shows the whole list", () => {
    expect(headTailCap(20, 10, true)).toEqual({
      hidden: 10,
      capped: false,
      headLines: 5,
      tailLines: 5,
    });
  });

  it("gives the head the odd row of an odd cap", () => {
    expect(headTailCap(9, 5, false)).toEqual({
      hidden: 4,
      capped: true,
      headLines: 3,
      tailLines: 2,
    });
  });
});

const originalClipboard = (navigator as { clipboard?: unknown }).clipboard;
const writeText = vi.fn<(text: string) => Promise<void>>();

function setClipboard(value: unknown): void {
  Object.assign(navigator, { clipboard: value });
}

describe("writeClipboard", () => {
  beforeEach(() => {
    writeText.mockReset();
    setClipboard({ writeText });
  });

  afterEach(() => {
    setClipboard(originalClipboard);
    Reflect.deleteProperty(document, "execCommand");
  });

  it("writes through the async Clipboard API and reports the accepted write", async () => {
    writeText.mockResolvedValue();
    await expect(writeClipboard("hello")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
  });

  it("reports a refused async write as false", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    await expect(writeClipboard("x")).resolves.toBe(false);
  });

  it("falls back to execCommand where the async API is missing", async () => {
    setClipboard(undefined);
    const exec = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true });

    await expect(writeClipboard("plain http host")).resolves.toBe(true);
    expect(exec).toHaveBeenCalledWith("copy");
    // The fallback field is removed whatever the host reported.
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("returns false when neither path exists", async () => {
    setClipboard(undefined);
    await expect(writeClipboard("x")).resolves.toBe(false);
  });
});
