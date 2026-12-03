import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { writeClipboard } from "@durable-agents/ui-primitives";

/**
 * Copy with the product's feedback window, ported from the reference's
 * `hooks/use-clipboard-copy.tsx`. The hook is this repo's own name for it; the reference's
 * `clipboardCopy` binding is kept so the tool row and the shell card read the same way.
 *
 * `writeClipboard` already carries the plain-HTTP `execCommand` fallback, so all that is left
 * is the window, the re-click gate and the two product toasts the reference sends:
 * `Copied to clipboard.` on success and `Clipboard API not available.` on a refused write.
 * Both are the reference's own copy; `sonner` is a dependency here and its `<Toaster>` is
 * mounted in the app root.
 *
 * An epoch keeps racing writes ordered: a write superseded by a newer one (or by the
 * component unmounting) neither toasts nor moves the feedback flag, so a slow clipboard on a
 * fast re-click cannot flip `Copied` after `Copy` is already showing.
 */

export interface UseClipboardCopyOptions {
  /** How long the check stays up. Defaults to the product's 2000ms. */
  readonly windowMs?: number;
  /** While a copy is showing, a second call is a no-op instead of a second write. */
  readonly gateReclicks?: boolean;
}

export interface UseClipboardCopyReturn {
  readonly copied: boolean;
  readonly clipboardCopy: (text: string) => Promise<void>;
}

export function useClipboardCopy(options: UseClipboardCopyOptions = {}): UseClipboardCopyReturn {
  const { windowMs = 2000, gateReclicks = false } = options;
  const [copied, setCopied] = useState(false);
  const copiedRef = useRef(false);
  const epochRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      // The component unmounted mid-feedback: nothing from the past resolves.
      epochRef.current += 1;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  const clipboardCopy = useCallback(
    async (text: string) => {
      if (gateReclicks && copiedRef.current) return;
      const epoch = ++epochRef.current;
      const ok = await writeClipboard(text);
      if (epoch !== epochRef.current) return;
      if (!ok) {
        toast.error("Clipboard API not available.", { duration: 3000 });
        return;
      }
      copiedRef.current = true;
      setCopied(true);
      toast.success("Copied to clipboard.", { duration: 3000 });
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        copiedRef.current = false;
        setCopied(false);
      }, windowMs);
    },
    [gateReclicks, windowMs],
  );

  return { copied, clipboardCopy };
}
