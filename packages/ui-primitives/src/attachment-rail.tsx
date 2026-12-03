import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { IconChevronLeftRegular, IconChevronRightRegular } from "./icons/index.ts";

import styles from "./attachment-rail.module.css";

export interface AttachmentRailItem {
  id: string;
}

export interface AttachmentRailLabels {
  group: string;
  scrollLeft: string;
  scrollRight: string;
}

const WHEEL_LINE_PX = 16;

const WHEEL_TICK_MAX_PX = 60;

const PAGE_OVERLAP_PX = 64;
const PAGE_FLOOR_PX = 200;

function pageBehavior(): ScrollBehavior {
  const matchMedia = (window as { matchMedia?: Window["matchMedia"] }).matchMedia;
  return matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

export function AttachmentRail<T extends AttachmentRailItem>({
  items,
  labels,
  renderItem,
}: {
  items: readonly T[];
  labels: AttachmentRailLabels;
  renderItem: (item: T) => ReactNode;
}) {
  const railRef = useRef<HTMLDivElement | null>(null);
  const countRef = useRef<number | null>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const updateEdges = useCallback(() => {
    const el = railRef.current;
    if (el === null) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft < el.scrollWidth - el.clientWidth - 1;
    setEdges((previous) =>
      previous.left === left && previous.right === right ? previous : { left, right },
    );
  }, []);

  useLayoutEffect(() => {
    const grew = countRef.current !== null && items.length > countRef.current;
    countRef.current = items.length;
    const el = railRef.current;
    if (el === null) return;
    if (grew) el.scrollLeft = el.scrollWidth - el.clientWidth;
    updateEdges();
  }, [items.length, updateEdges]);

  useEffect(() => {
    const el = railRef.current;
    if (el === null) return;
    let disconnect = (): void => {};
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(updateEdges);
      observer.observe(el);
      disconnect = () => {
        observer.disconnect();
      };
    }
    const onWheel = (event: globalThis.WheelEvent): void => {
      if (event.deltaY === 0) return;
      const scale =
        event.deltaMode === 1 ? WHEEL_LINE_PX : event.deltaMode === 2 ? el.clientWidth : 1;
      event.preventDefault();
      el.scrollBy({
        left:
          event.deltaX !== 0
            ? event.deltaX * scale
            : Math.sign(event.deltaY) * Math.min(Math.abs(event.deltaY) * scale, WHEEL_TICK_MAX_PX),
        behavior: "auto",
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      disconnect();
      el.removeEventListener("wheel", onWheel);
    };
  }, [updateEdges]);

  const page = (direction: -1 | 1): void => {
    const el = railRef.current;
    if (el === null) return;
    el.scrollBy({
      left: direction * Math.max(el.clientWidth - PAGE_OVERLAP_PX, PAGE_FLOOR_PX),
      behavior: pageBehavior(),
    });
  };

  return (
    <div className={styles.root}>
      {edges.left ? (
        <button
          type="button"
          className={styles.arrow}
          aria-label={labels.scrollLeft}
          onClick={() => page(-1)}
        >
          <IconChevronLeftRegular />
        </button>
      ) : null}
      <div
        ref={railRef}
        className={styles.rail}
        role="group"
        aria-label={labels.group}
        onScroll={updateEdges}
      >
        {items.map((item) => (
          <div key={item.id} className={styles.item}>
            {renderItem(item)}
          </div>
        ))}
      </div>
      {edges.right ? (
        <button
          type="button"
          className={styles.arrow}
          aria-label={labels.scrollRight}
          onClick={() => page(1)}
        >
          <IconChevronRightRegular />
        </button>
      ) : null}
    </div>
  );
}
