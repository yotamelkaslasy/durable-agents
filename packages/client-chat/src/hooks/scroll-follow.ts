/**
 * Follow intent for a scroll container that grows: whether the reader is at the
 * bottom, and the one-shot jump that puts a fresh disclosure at its top or bottom.
 *
 * Ported from the reference `hooks/scroll-follow.ts`. The reference also exports a
 * `useScrollFollow` hook; nothing here consumes it — `use-process-scroll` keeps one
 * instance in a ref — so it is not carried over.
 */

export type ScrollMetrics = {
  top: number;
  floor: number;
  height: number;
};

export function scrollMetrics(element: HTMLElement): ScrollMetrics {
  const height = element.clientHeight;
  return { top: element.scrollTop, height, floor: Math.max(0, element.scrollHeight - height) };
}

export const FOLLOW_THRESHOLD_PX = 80;

function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function writeTop(element: HTMLElement, top: number, behavior: ScrollBehavior): void {
  if (typeof element.scrollTo === "function") element.scrollTo({ top, behavior });
  else element.scrollTop = top;
}

export class ScrollFollow {
  private target: number | null = null;
  private sampledTop: number | undefined;

  constructor(
    private following: boolean,
    private readonly threshold: number,
  ) {}

  get active(): boolean {
    return this.following;
  }

  get animating(): boolean {
    return this.target !== null;
  }

  nearBottom(metrics: ScrollMetrics): boolean {
    return metrics.floor - metrics.top <= this.threshold;
  }

  setFollowing(active: boolean): void {
    this.following = active;
    if (!active) this.target = null;
  }

  reset(): void {
    this.setFollowing(false);
    this.sampledTop = undefined;
  }

  sample(
    metrics: ScrollMetrics,
    movedByReader = this.sampledTop === undefined || Math.abs(metrics.top - this.sampledTop) > 0.5,
  ): boolean {
    const previousTop = this.sampledTop;
    this.sampledTop = metrics.top;
    if (this.target !== null) {
      if (previousTop !== undefined && metrics.top < previousTop) {
        this.target = null;
        this.following = false;
      } else if (this.nearBottom(metrics)) {
        this.target = null;
        this.following = true;
      }
      return this.following;
    }
    if (movedByReader) this.following = this.nearBottom(metrics);
    return this.following;
  }

  jump(element: HTMLElement, metrics: ScrollMetrics, top: number): ScrollMetrics {
    const animated = this.animating;
    this.target = null;
    const target = Math.max(0, Math.min(metrics.floor, top));
    if (animated) writeTop(element, target, "instant");
    else if (target !== metrics.top) element.scrollTop = target;
    const landed = { ...metrics, top: element.scrollTop };
    this.sampledTop = landed.top;
    this.following = this.nearBottom(landed);
    return landed;
  }

  toBottom(
    element: HTMLElement,
    metrics: ScrollMetrics,
    behavior: "instant" | "smooth",
  ): ScrollMetrics {
    this.following = true;
    if (behavior === "instant" || this.nearBottom(metrics) || reducedMotion()) {
      return this.jump(element, metrics, metrics.floor);
    }
    if (this.target === null) {
      this.target = metrics.floor;
      writeTop(element, metrics.floor, "smooth");
    }
    return metrics;
  }

  interrupt(element: HTMLElement, metrics: ScrollMetrics): void {
    if (!this.animating) return;
    this.target = null;
    this.sampledTop = metrics.top;
    writeTop(element, metrics.top, "instant");
  }
}
