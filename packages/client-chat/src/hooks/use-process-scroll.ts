import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DOMAttributes,
  type KeyboardEvent,
  type RefObject,
} from "react";

import {
  FOLLOW_THRESHOLD_PX,
  ScrollFollow,
  scrollMetrics,
  type ScrollMetrics,
} from "./scroll-follow.ts";

/** Which edges of a capped body have content beyond them. Both false while it is not a scrollport. */
export type ProcessScrollEdges = {
  canScrollUp: boolean;
  canScrollDown: boolean;
};

const AT_REST: ProcessScrollEdges = { canScrollUp: false, canScrollDown: false };
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

/**
 * The group body's scrollport: edge state for the fades, follow intent for growth,
 * and one-shot positioning for an open. The owner seeds the position from its resolved
 * open state (a restored-open group is open on its first frame), not from the click that
 * happened to precede it. Ported from the reference `hooks/use-process-scroll.ts` over
 * `scroll-follow.ts`.
 *
 * A body that is not a scrollport reports no edges: one hidden by browser find
 * (`hidden="until-found"`) or laid out ungrouped has no cap to report against, so a
 * closed group must not flash its fades on open. That guard is the hook's contract,
 * not a defensive extra.
 */
export function useProcessScroll(
  bodyRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
  open: boolean,
  grouped: boolean,
): {
  edges: ProcessScrollEdges;
  events: Pick<
    DOMAttributes<HTMLDivElement>,
    "onScroll" | "onWheel" | "onPointerDown" | "onKeyDown"
  >;
  initialize: (position: "top" | "bottom") => void;
} {
  // One instance per mounted row: `useState` is the lazy-construction seat, since
  // reading a ref during render is not allowed here.
  const [follow] = useState(() => new ScrollFollow(false, FOLLOW_THRESHOLD_PX));
  const initialPosition = useRef<"top" | "bottom" | null>(null);
  const [edges, setEdges] = useState<ProcessScrollEdges>(AT_REST);
  /** Whether the body is a scrollport at all: open, grouped, and therefore capped. */
  const scrollport = open && grouped;
  const [wasScrollport, setWasScrollport] = useState(scrollport);
  // A reading belongs to one open scrollport. Adjusting during render (the repo's pattern,
  // `apps/web/app/components/layout/app-frame.tsx:216-221`) discards it in the same commit
  // that closes the body, so a reopen cannot paint the fades of the open before it.
  if (wasScrollport !== scrollport) {
    setWasScrollport(scrollport);
    if (!scrollport) setEdges(AT_REST);
  }

  const sync = useCallback(
    (cause: "resize" | "scroll") => {
      const body = bodyRef.current;
      let next = AT_REST;
      if (body !== null && body.closest("[hidden]") === null) {
        let metrics: ScrollMetrics = scrollMetrics(body);
        const initial = cause === "resize" ? initialPosition.current : null;
        if (initial !== null) {
          metrics = follow.jump(body, metrics, initial === "bottom" ? metrics.floor : 0);
          if (initial === "top") follow.setFollowing(false);
          initialPosition.current = null;
        } else {
          follow.sample(metrics);
          if (follow.active && cause === "resize")
            metrics = follow.toBottom(body, metrics, "instant");
        }
        next = { canScrollUp: metrics.top > 1, canScrollDown: metrics.top < metrics.floor - 1 };
      } else {
        follow.reset();
      }
      setEdges((previous) =>
        previous.canScrollUp === next.canScrollUp && previous.canScrollDown === next.canScrollDown
          ? previous
          : next,
      );
    },
    [bodyRef, follow],
  );

  /**
   * Seeds the position and applies it in the same commit. The owner calls this from a
   * layout effect after the body is in the document, so the write lands before the first
   * paint; deferring it to the observer's next delivery would leave a restored-open group
   * one frame at whatever position the element happened to hold — the previous
   * conversation's, or the previous open's.
   */
  const initialize = useCallback(
    (position: "top" | "bottom") => {
      initialPosition.current = position;
      sync("resize");
    },
    [sync],
  );

  const interrupt = useCallback(() => {
    const body = bodyRef.current;
    if (body !== null && follow.animating) follow.interrupt(body, scrollMetrics(body));
  }, [bodyRef, follow]);

  const events = useMemo(
    () => ({
      onScroll: () => {
        sync("scroll");
      },
      onWheel: interrupt,
      onPointerDown: interrupt,
      onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
        if (!event.defaultPrevented && SCROLL_KEYS.has(event.key)) interrupt();
      },
    }),
    [interrupt, sync],
  );

  useLayoutEffect(() => {
    interrupt();
    follow.reset();
    // A body that is not a scrollport has no seed to keep; the reading is discarded above.
    if (!scrollport) initialPosition.current = null;
  }, [follow, interrupt, scrollport]);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    // An ungrouped body is uncapped — `max-height: none; overflow: visible` — so there is
    // nothing to observe: it is not a scrollport, and its "edges" are always both false.
    if (body === null || !open || !grouped || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      sync("resize");
    });
    observer.observe(body);
    if (contentRef.current !== null) observer.observe(contentRef.current);
    return () => {
      observer.disconnect();
    };
  }, [bodyRef, contentRef, grouped, open, sync]);

  return { edges, events, initialize };
}
