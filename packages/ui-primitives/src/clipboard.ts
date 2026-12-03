/**
 * Write text to the host clipboard, preferring the async Clipboard API and falling back to
 * `execCommand('copy')` on hosts (jsdom, insecure contexts) that omit it. Product copy — a toast, a
 * label — stays with the caller; this reports only whether the host accepted the write.
 */
export async function writeClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Denied permission or an iframe policy: never claim success.
      return false;
    }
  }
  const exec =
    typeof document.execCommand === "function" ? document.execCommand.bind(document) : undefined;
  if (exec === undefined) return false;
  const element = document.createElement("textarea");
  element.value = text;
  element.setAttribute("readonly", "");
  element.style.position = "fixed";
  element.style.left = "-9999px";
  document.body.appendChild(element);
  element.select();
  try {
    return exec("copy");
  } catch {
    return false;
  } finally {
    element.remove();
  }
}
