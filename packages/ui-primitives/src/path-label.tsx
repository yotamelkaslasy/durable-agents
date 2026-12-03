import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";

import styles from "./path-label.module.css";

const PATH_LABEL_ELLIPSIS = "…";

const FALLBACK_CHARACTER_PX = 8;

const widthCache = new Map<string, number>();

let measurementCanvas: HTMLCanvasElement | null | undefined;
let measurementContext: CanvasRenderingContext2D | null | undefined;

function canvasMeasure(text: string, font: string): number | null {
  if (measurementCanvas === undefined) {
    measurementCanvas = typeof document === "undefined" ? null : document.createElement("canvas");
  }
  // Ask for the context once: an environment without a canvas backend returns null on
  // every call, and jsdom logs an unimplemented-API error for each one. The absent
  // context is the same fact as a missing canvas, so the fallback below still applies.
  if (measurementContext === undefined) {
    measurementContext = measurementCanvas?.getContext("2d") ?? null;
  }
  const context = measurementContext;
  if (context === null || context === undefined) return null;
  context.font = font.length > 0 ? font : "12px sans-serif";
  return context.measureText(text).width;
}

function createPathMeasurer(
  font: string,
  measure: (text: string) => number,
): (text: string) => number {
  return (text) => {
    const key = `${font}\u0000${text}`;
    const cached = widthCache.get(key);
    if (cached !== undefined) return cached;
    const width = measure(text);
    widthCache.set(key, width);
    return width;
  };
}

function clipPathLeft(path: string, budget: number, measure: (text: string) => number): string {
  if (path.length === 0) return path;
  if (budget <= 0) return PATH_LABEL_ELLIPSIS;
  if (measure(path) <= budget) return path;
  const marker = measure(PATH_LABEL_ELLIPSIS);
  if (marker >= budget) return PATH_LABEL_ELLIPSIS;
  let kept = 0;
  let high = path.length;
  while (kept < high) {
    const middle = Math.ceil((kept + high) / 2);
    if (measure(`${PATH_LABEL_ELLIPSIS}${path.slice(path.length - middle)}`) <= budget)
      kept = middle;
    else high = middle - 1;
  }
  return kept === 0
    ? PATH_LABEL_ELLIPSIS
    : `${PATH_LABEL_ELLIPSIS}${path.slice(path.length - kept)}`;
}

export interface PathLabelProps {
  path: string;
  className?: string | undefined;
}

export function PathLabel({ path, className }: PathLabelProps) {
  const rootRef = useRef<HTMLSpanElement>(null);
  const [budget, setBudget] = useState<number | null>(null);
  const [font, setFont] = useState("");

  useEffect(() => {
    const element = rootRef.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width !== undefined) setBudget(width);
    });
    observer.observe(element);
    if (typeof window !== "undefined") setFont(window.getComputedStyle(element).font);
    return () => observer.disconnect();
  }, []);

  const measure = useMemo(
    () =>
      createPathMeasurer(
        font,
        (text) => canvasMeasure(text, font) ?? text.length * FALLBACK_CHARACTER_PX,
      ),
    [font],
  );
  const visible = useMemo(
    () => (budget === null ? path : clipPathLeft(path, budget, measure)),
    [budget, measure, path],
  );
  const clipped = visible !== path;

  return (
    <span
      ref={rootRef}
      data-slot="path-label"
      {...(clipped ? { "data-clipped": "" } : {})}
      title={path}
      className={clsx(styles.pathLabel, className)}
    >
      {clipped ? (
        <>
          <span aria-hidden="true" className={styles.pathLabelText}>
            {visible}
          </span>
          {/* The visible slice is a decoration of the path: assistive tech reads this copy. */}
          <span className={styles.pathLabelFull}>{path}</span>
        </>
      ) : (
        <span className={styles.pathLabelText}>{path}</span>
      )}
    </span>
  );
}
