const releases = new WeakMap<HTMLElement, () => void>();
const navigationKeys = new Set([
  "Tab",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
]);

/**
 * Focus an automatic destination without the ring: publish `data-da-automatic-focus` and release it on
 * blur or the first navigation key, so only programmatic entry stays silent. A destination that never
 * took focus releases immediately. The theme owns the paint; this publishes the marker it selects on.
 */
export function focusWithoutRing(element: HTMLElement, options?: FocusOptions): void {
  releases.get(element)?.();
  const release = (): void => {
    element.removeAttribute("data-da-automatic-focus");
    element.removeEventListener("blur", release);
    element.removeEventListener("keydown", navigate, true);
    releases.delete(element);
  };
  const navigate = (event: KeyboardEvent): void => {
    if (
      !event.isComposing &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      navigationKeys.has(event.key)
    )
      release();
  };
  releases.set(element, release);
  element.setAttribute("data-da-automatic-focus", "");
  element.addEventListener("blur", release);
  element.addEventListener("keydown", navigate, true);
  element.focus(options);
  if (!element.matches(":focus")) release();
}
