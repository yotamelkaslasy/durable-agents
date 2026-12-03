/**
 * The rail's pin glyph. The primitives package ships no pin icon, and this task's
 * write scope is `apps/web`, so the artwork is ported locally from the reference's
 * `IconPinFillRegular` / `IconPinOutlineRegular`
 * (`packages/client/ui-primitives/src/icons/index.tsx:1486-1513`):
 * the same 16×16 artwork, filled when pinned and outline-stroked
 * when not, so the row marker and the pin/unpin actions read exactly as the reference
 * draws them. `aria-hidden` is always set: every call site supplies its own label.
 */
export function SessionPinIcon({
  filled = false,
  size = 14,
  className,
}: {
  /** Filled for the pinned state; outline for the unpinned action. */
  readonly filled?: boolean;
  readonly size?: number;
  readonly className?: string | undefined;
}) {
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M9.96976 1.70572L13.1554 3.93629L10.9019 8.12317L11.5158 11.605L10.7192 12.7427L2.52767 7.00693L3.3243 5.86922L6.80612 5.25528L9.96976 1.70572Z"
        {...(filled
          ? { fill: "currentColor", stroke: "currentColor", strokeLinejoin: "round" as const }
          : { stroke: "currentColor", strokeLinejoin: "round" as const, strokeWidth: 1 })}
      />
      <path
        d="M6.05285 9.47511C6.27284 9.16094 6.70586 9.08458 7.02003 9.30457C7.3342 9.52455 7.41055 9.95757 7.19057 10.2717L3.98587 14.4708L3.21223 13.9291L6.05285 9.47511Z"
        fill="currentColor"
      />
    </svg>
  );
}
