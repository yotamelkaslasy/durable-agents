/** The browser zone to attach to a submitted turn, when the platform reports one. */
export function clientTimeZone(): string | undefined {
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof timeZone === "string" && timeZone.length > 0 ? timeZone : undefined;
  } catch {
    return undefined;
  }
}
