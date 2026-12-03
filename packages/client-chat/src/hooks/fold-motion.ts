/**
 * The On next message fold clock. Timings are upstream's
 * (`packages/client/ui-chat/src/client/chat/flow-motion.ts`): fade 70ms, close starts
 * at 50ms and runs 110ms, cubic-bezier(0.4, 0, 0.2, 1). Reduced motion commits at once.
 */

const FOLD_FADE_MS = 70;
const FOLD_CLOSE_DELAY_MS = 50;
const FOLD_CLOSE_MS = 110;

/** Shared eased progress from zero to one, matching upstream's smoothstep. */
export function foldProgress(elapsedMs: number): number {
  const linear = Math.min(1, Math.max(0, (elapsedMs - FOLD_CLOSE_DELAY_MS) / FOLD_CLOSE_MS));
  return linear * linear * (3 - 2 * linear);
}

export function foldOpacity(elapsedMs: number): number {
  return Math.max(0, 1 - elapsedMs / FOLD_FADE_MS);
}

export function motionEnabled(element: HTMLElement): boolean {
  if (element.closest("[data-chat-motion]") === null) return false;
  return (
    typeof matchMedia !== "function" || !matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export type FoldLanding = {
  /** Follow the tail: this client sent, or the reader was already pinned. */
  readonly tail: boolean;
  readonly startTop: number;
  readonly removedAbove: number;
};

/**
 * Scroll position for one frame. A tail landing moves to the floor. A reading
 * landing only removes height that was above the viewport, so the visible rows stay.
 * A cancelled tail landing keeps whatever the reader scrolled to.
 */
export function foldScrollTop(
  landing: FoldLanding,
  progress: number,
  scrollHeight: number,
  clientHeight: number,
  cancelled: boolean,
): number {
  if (landing.tail && !cancelled) {
    return Math.max(0, scrollHeight - clientHeight);
  }
  if (!landing.tail) return Math.max(0, landing.startTop - landing.removedAbove * progress);
  return landing.startTop;
}

type Job = {
  readonly element: HTMLElement;
  readonly height: number;
  readonly marginTop: number;
  readonly done: () => void;
  cancelled: boolean;
};

let jobs: Job[] = [];
let frame: number | null = null;
let startedAt = 0;
let tailCancelled = false;
let writingScroll = false;
let landing: FoldLanding | null = null;

type ScrollOwner = {
  scroller: () => HTMLElement | null;
  tail: () => boolean;
  onActive: (active: boolean) => void;
};

let owner: ScrollOwner | null = null;

/** The panel owns the scrollport for the duration of a fold batch. */
export function bindFoldScroll(next: ScrollOwner | null): () => void {
  owner = next;
  return () => {
    if (owner === next) owner = null;
  };
}

export function foldScrollIsWriting(): boolean {
  return writingScroll;
}

function clearStyles(element: HTMLElement): void {
  const { style } = element;
  style.height = "";
  style.marginTop = "";
  style.opacity = "";
  style.overflow = "";
  style.transition = "";
  delete element.dataset.chatMotion;
}

function finish(job: Job, commit: boolean): void {
  clearStyles(job.element);
  if (commit && !job.cancelled) job.done();
}

/**
 * Shrink one previously visible row, then commit its hidden state. A row already
 * at zero height commits immediately. Reduced motion commits immediately too.
 */
export function collapseElement(element: HTMLElement, done: () => void): void {
  if (!motionEnabled(element)) {
    done();
    return;
  }
  const height = element.offsetHeight;
  const marginTop = Number.parseFloat(getComputedStyle(element).marginTop) || 0;
  if (height === 0 && marginTop === 0) {
    done();
    return;
  }
  element.dataset.chatMotion = "collapse";
  element.style.overflow = "hidden";
  element.style.height = `${height}px`;
  element.style.marginTop = `${marginTop}px`;
  element.style.opacity = "1";
  const job: Job = { element, height, marginTop, done, cancelled: false };
  jobs.push(job);
  if (frame === null) {
    startedAt = 0;
    tailCancelled = false;
    landing = null;
    owner?.onActive(true);
    frame = requestAnimationFrame(tick);
  }
}

export function cancelCollapse(element: HTMLElement): void {
  const job = jobs.find((item) => item.element === element);
  if (job === undefined) return;
  job.cancelled = true;
  finish(job, false);
  jobs = jobs.filter((item) => item !== job);
  if (jobs.length === 0) stop(true);
}

function stop(cancelled: boolean): void {
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  tailCancelled = cancelled;
  owner?.onActive(false);
}

function tick(now: number): void {
  frame = null;
  if (startedAt === 0) startedAt = now;
  const elapsed = now - startedAt;
  const progress = foldProgress(elapsed);
  const opacity = foldOpacity(elapsed);
  const scroller = owner?.scroller() ?? null;
  const tail = owner?.tail() ?? false;
  if (scroller !== null && landing === null) {
    const viewportTop = scroller.getBoundingClientRect().top;
    let removedAbove = 0;
    for (const job of jobs) {
      const top = job.element.getBoundingClientRect().top - job.marginTop;
      removedAbove += Math.max(0, Math.min(job.height + job.marginTop, viewportTop - top));
    }
    landing = { tail, startTop: scroller.scrollTop, removedAbove };
  }
  if (scroller !== null && landing !== null) {
    writingScroll = true;
    scroller.scrollTop = foldScrollTop(
      landing,
      progress,
      scroller.scrollHeight,
      scroller.clientHeight,
      tailCancelled,
    );
    writingScroll = false;
  }
  for (const job of jobs) {
    if (job.cancelled) continue;
    job.element.style.height = `${job.height * (1 - progress)}px`;
    job.element.style.marginTop = `${job.marginTop * (1 - progress)}px`;
    job.element.style.opacity = String(opacity);
  }
  if (progress < 1) {
    frame = requestAnimationFrame(tick);
    return;
  }
  for (const job of jobs) finish(job, true);
  jobs = [];
  landing = null;
  owner?.onActive(false);
}

/** A reading gesture stops the automatic tail landing. The boxes still finish. */
export function cancelFoldLanding(): void {
  tailCancelled = true;
}
