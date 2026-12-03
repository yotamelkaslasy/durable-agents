import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

/**
 * The composer/transcript geometry contract.
 *
 * jsdom lays nothing out, so the numbers a browser must honour are pinned where they
 * live: the seat's own fade gradient, the one scrollport's gutter/offset pair, the
 * measured-height producer and its upstream 152px fallback, and the 5px WebKit bar. The
 * DOM behaviour (the producer publishes the measured height, the seat is in flow in
 * the scrollport, the takeover) is covered by `chat-panel.test.tsx`.
 */
const here = import.meta.dirname;
const chatUi = join(here, "../../../../../packages/client-chat/src/ui");
const trajectoryUi = join(here, "../../../../../packages/client-trajectory/src");
const appStyles = join(here, "../../styles");

function read(dir: string, name: string): string {
  return readFileSync(join(dir, name), "utf8");
}

/** The declaration block of the first rule whose selector starts with `selector`. */
function block(css: string, selector: string): string {
  const at = css.indexOf(selector);
  if (at < 0) throw new Error(`selector not found: ${selector}`);
  const open = css.indexOf("{", at);
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

describe("composer/transcript geometry sheets", () => {
  const panelCss = read(chatUi, "chat-panel.module.css");
  const panelSource = read(chatUi, "chat-panel.tsx");
  const scrollportSource = read(chatUi, "use-chat-scrollport.ts");
  const composerStackCss = read(chatUi, "chat-composer-stack.module.css");
  const messageListCss = read(chatUi, "chat-message-list.module.css");
  const ledgerCss = read(trajectoryUi, "chat-trajectory-ledger.module.css");
  const inspectorCss = read(trajectoryUi, "chat-trajectory-inspector.module.css");
  const preflightCss = read(appStyles, "preflight.css");

  it("fades through the seat's own fixed 36px px-stop band, never an overlay on the scroller", () => {
    // The old 40px absolute gradient element and its sheet rule are gone.
    expect(panelSource).not.toContain("data-chat-overlay-fade");
    expect(panelSource).not.toContain("fromBackgroundPointer");
    expect(panelCss).not.toContain("fromBackgroundPointer");

    // The band is the sticky/overlay seat's own background: px stops (not %), from
    // the theme base at zero alpha to the base at 36px, so a growing draft only
    // widens the solid region and the band never stretches.
    expect(composerStackCss).toContain(".seatInFlow,");
    const fade = block(composerStackCss, ".seatInFlow,");
    expect(fade).toContain("linear-gradient(");
    expect(fade).toContain("var(--da-background) 36px");
    expect(fade).not.toContain("-2.5rem");
    expect(fade).not.toContain("to top");

    // The two elements that paint it are the seat's two modes; nothing else does.
    const gradientRules = composerStackCss
      .split("\n")
      .filter((line) => line.includes("background: linear-gradient("));
    expect(gradientRules).toHaveLength(1);
  });

  it("gives the Chat scrollport upstream's stable gutter and 2px offset + track inset", () => {
    const scroll = block(panelCss, ".scrollBodyChat {");
    expect(scroll).toContain("scrollbar-gutter: stable");
    expect(scroll).toContain("margin-right: 2px");
    expect(scroll).toContain("overflow-y: auto");
    expect(scroll).toContain("overflow-anchor: none");

    const track = block(panelCss, ".scrollBodyChat::-webkit-scrollbar-track");
    expect(track).toContain("margin: 2px");

    // No static tail reservation is left behind: the in-flow seat IS the tail room.
    expect(messageListCss).not.toContain("chat-overlay-height");
    expect(messageListCss).not.toContain("11rem");
    expect(block(messageListCss, ".transcript {")).toContain("padding: var(--da-space-16)");
  });

  it("publishes the measured seat height instead of a constant", () => {
    // The producer: a ResizeObserver on the seat writing the existing variable name,
    // measured from the real offsetHeight.
    expect(scrollportSource).toContain("new ResizeObserver");
    expect(scrollportSource).toContain('"--chat-overlay-height"');
    expect(scrollportSource).toContain("seat.offsetHeight");

    // Upstream's first-paint fallback, in both existing consumers.
    expect(block(ledgerCss, ".scroller {")).toContain("var(--chat-overlay-height, 152px)");
    expect(block(inspectorCss, ".pane {")).toContain("var(--chat-overlay-height, 152px)");

    // The trajectory scrollers take the same 2px offset + track inset pair, and the
    // inspector reserves its gutter like the conversation scrollport.
    expect(block(ledgerCss, ".scroller {")).toContain("margin-right: 2px");
    expect(block(ledgerCss, ".scroller::-webkit-scrollbar-track")).toContain("margin: 2px");
    expect(block(inspectorCss, ".pane {")).toContain("margin-right: 2px");
    expect(block(inspectorCss, ".pane {")).toContain("scrollbar-gutter: stable");
    expect(block(inspectorCss, ".pane::-webkit-scrollbar-track")).toContain("margin: 2px");
  });

  it("never paints the fade over the bar: the overlay seat gives back the bar's width", () => {
    // The Chat branch cannot reach the bar: its gradient is inside the scroller's
    // content box, and the bar rides the reserved gutter outside it.
    expect(panelCss).toContain(".scrollBodyChat::-webkit-scrollbar-track");
    // The trajectory's overlay seat is absolutely placed over the view's scroller, so
    // it ends at the bar's edge: 5px bar + the 2px edge offset the scrollers take.
    expect(block(composerStackCss, ".seatOverlay {")).toContain(
      "inset-inline-end: calc(var(--da-scrollbar-width, 5px) + 2px)",
    );
  });

  it("clips the hidden pane so the shared scrollport's two branches stay independent", () => {
    // The Chat scrollport also becomes the trajectory branch's containing box, so the
    // hidden transcript must not contribute scrollable overflow to that branch (the
    // capture pass caught the retained-offset blank view this prevents).
    expect(block(panelCss, ".viewPaneInactive {")).toContain("overflow: hidden");
  });

  it("makes the capped process-group scrollport a containing block for its absolute rows", () => {
    // An absolutely positioned box inside a group with no nearer positioned ancestor (a tool
    // row's visually hidden label) otherwise resolves its containing block to the transcript
    // scrollport. Its static position then escapes the capped body's clip and is added to the
    // transcript's scrollHeight, so opening several tool rows leaves a blank tail: scrolling
    // to the bottom moves the composer above the viewport. jsdom lays none of this out, so
    // the containing block is pinned with the cap it belongs to.
    const groupCss = read(chatUi, "chat-process-group.module.css");
    const capped = block(groupCss, ".body {");
    expect(capped).toContain("position: relative");
    expect(capped).toContain("overflow-y: auto");
    expect(capped).toContain("max-height: min(400px, 50vh)");
  });

  it("pins the phase-3 transcript row geometry: user clock, marker and turn tail", () => {
    // The user clock is the action row's first child; its sheet pins the row's own measured
    // px line, whose values the shipped sheet states (the type scale has no 13px step).
    const actionsCss = read(chatUi, "chat-message-actions.module.css");
    const actions = block(actionsCss, ".actions {");
    expect(actions).toContain("justify-content: flex-end");
    expect(actions).toContain("margin-top: var(--da-space-6)");
    const clock = block(actionsCss, ".clock {");
    expect(clock).toContain("font-size: 11px");
    expect(clock).toContain("line-height: 26px");
    expect(clock).toContain("padding-right: 7px");
    expect(clock).toContain("white-space: nowrap");

    // The recency reveal is opacity-only, 80ms, and only where hover exists, so a
    // touch device keeps every row visible (upstream MessageIconActions.module.css:42-61).
    expect(messageListCss).toContain("@media (hover: hover)");
    expect(messageListCss).toContain('[data-chat-row][data-actions-reveal="hover"]');
    expect(messageListCss).toContain("[data-chat-user-actions]");
    expect(messageListCss).toContain("opacity: 0");
    expect(messageListCss).toContain("transition: opacity 80ms ease");
    expect(messageListCss).toContain(":focus-within");

    // The closing Turn's tail sits after the body; its seat carries the local rhythm.
    const tail = block(messageListCss, ".turnTail {");
    expect(tail).toContain("display: flex");
    expect(tail).toContain("margin-top: var(--da-space-12)");

    // The committed marker is the ported upstream CompactionItem geometry.
    const markerCss = read(chatUi, "chat-compaction-item.module.css");
    expect(markerCss).toContain("--da-compaction-header-height: 24px");
    expect(markerCss).toContain("padding: 2px 0");
    expect(block(markerCss, ".title {")).toContain("font-size: 13px");
    expect(block(markerCss, ".title {")).toContain("line-height: 24px");
    expect(block(markerCss, ".separator {")).toContain("width: 2px");
    expect(block(markerCss, ".separator {")).toContain("height: 2px");
    expect(block(markerCss, ".body {")).toContain("padding: 4px 0 4px 22px");
    // The open row's header pins to the scrollport top on the sticky z rank.
    expect(markerCss).toContain(".row:has(.body) .button {");
    const header = block(markerCss, ".row:has(.body) .button {");
    expect(header).toContain("position: sticky");
    expect(header).toContain("top: 0");
    expect(header).toContain("z-index: var(--da-z-sticky)");
  });

  it("skins the WebKit bar at 5px while keeping the standard thin path", () => {
    expect(preflightCss).toContain("--da-scrollbar-width: 5px");
    const bar = block(preflightCss, "*::-webkit-scrollbar {");
    expect(bar).toContain("width: var(--da-scrollbar-width)");
    expect(bar).toContain("height: var(--da-scrollbar-width)");
    // The standard path stays UA-defined thin: no scrollbar-width literal is added.
    expect(block(preflightCss, "* {")).toContain("scrollbar-width: thin");
    // One 6px rhythm for the surfaces above the input.
    expect(block(composerStackCss, ".composerStack {")).toContain("gap: var(--da-space-6)");
  });
});
