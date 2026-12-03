import { useId, type ReactNode } from "react";

import styles from "./menu-group.module.css";

/**
 * A named menu section. The heading is direct-child addressable and its id is instance-owned, so two
 * groups in one menu can never share a label reference. The `label` is caller copy.
 */
export function MenuGroup({ label, children }: { label: string; children?: ReactNode }) {
  const headingId = useId();
  return (
    <section role="group" aria-labelledby={headingId} data-menu-group="" className={styles.group}>
      <span aria-hidden="true" data-menu-group-start="" className={styles.start} />
      <div id={headingId} data-menu-group-heading="" className={styles.heading}>
        {label}
      </div>
      {children}
    </section>
  );
}

/**
 * Marks the heading of each group whose normal-flow start has scrolled above the viewport's top edge,
 * so a sticky heading paints the occluding fill only while content is under it.
 *
 * Two observers are needed because neither alone is sufficient: a start-sentinel intersection sees a
 * slow scroll but is skipped when a wheel jump carries the sentinel past the root, and a strip
 * observer one pixel tall sees that jump but not the sentinel. The newest sample per group wins on
 * `entry.time`, so the two cannot fight. Group membership is captured once, at setup: dispose before
 * observing a viewport whose groups changed. Returns the disposer; with no groups, or in an
 * environment without IntersectionObserver/ResizeObserver, it is a no-op and the headings stay
 * transparent, which is the CSS rest state.
 */
export function observeStickyMenuGroups(viewport: HTMLElement): () => void {
  const groups = [...viewport.querySelectorAll<HTMLElement>(":scope > [data-menu-group]")].flatMap(
    (section) => {
      const heading = section.querySelector<HTMLElement>(":scope > [data-menu-group-heading]");
      const start = section.querySelector<HTMLElement>(":scope > [data-menu-group-start]");
      return heading === null || start === null
        ? []
        : [
            {
              section,
              heading,
              start,
              atTop: false,
              above: false,
              topTime: -Infinity,
              aboveTime: -Infinity,
            },
          ];
    },
  );
  if (
    groups.length === 0 ||
    typeof IntersectionObserver === "undefined" ||
    typeof ResizeObserver === "undefined"
  ) {
    return () => {};
  }

  const sections = new Map<Element, (typeof groups)[number]>(
    groups.map((group) => [group.section, group]),
  );
  const starts = new Map<Element, (typeof groups)[number]>(
    groups.map((group) => [group.start, group]),
  );
  let disposed = false;
  let stripObserver: IntersectionObserver | undefined;
  let viewportHeight: number | undefined;
  const render = (group: (typeof groups)[number]): void => {
    const stuck = group.atTop && group.above;
    if (group.heading.hasAttribute("data-stuck") !== stuck) {
      group.heading.toggleAttribute("data-stuck", stuck);
    }
  };
  const startObserver = new IntersectionObserver(
    (entries) => {
      if (disposed) return;
      for (const entry of entries) {
        const group = starts.get(entry.target);
        if (!group || entry.rootBounds === null || entry.time < group.aboveTime) continue;
        group.above = entry.boundingClientRect.top < entry.rootBounds.top;
        group.aboveTime = entry.time;
        render(group);
      }
    },
    { root: viewport, threshold: [0, 1] },
  );
  for (const { start } of groups) startObserver.observe(start);

  const sizeObserver = new ResizeObserver((entries) => {
    if (disposed) return;
    for (const entry of entries) {
      if (entry.target !== viewport || entry.contentRect.height === viewportHeight) continue;
      viewportHeight = entry.contentRect.height;
      stripObserver?.disconnect();
      const observer = new IntersectionObserver(
        (intersections) => {
          if (disposed || stripObserver !== observer) return;
          for (const intersection of intersections) {
            const group = sections.get(intersection.target);
            if (!group || intersection.rootBounds === null) continue;
            const top = intersection.rootBounds.top;
            if (intersection.time >= group.topTime) {
              group.atTop =
                intersection.isIntersecting && intersection.boundingClientRect.bottom > top;
              group.topTime = intersection.time;
            }
            if (intersection.time >= group.aboveTime) {
              group.above = intersection.boundingClientRect.top < top;
              group.aboveTime = intersection.time;
            }
            render(group);
          }
        },
        {
          root: viewport,
          rootMargin: `0px 0px ${Math.min(1, viewportHeight) - viewportHeight}px 0px`,
          threshold: 0,
        },
      );
      stripObserver = observer;
      for (const { section } of groups) observer.observe(section);
    }
  });
  sizeObserver.observe(viewport);
  return () => {
    if (disposed) return;
    disposed = true;
    startObserver.disconnect();
    stripObserver?.disconnect();
    sizeObserver.disconnect();
    for (const { heading } of groups) {
      if (heading.hasAttribute("data-stuck")) heading.removeAttribute("data-stuck");
    }
  };
}
