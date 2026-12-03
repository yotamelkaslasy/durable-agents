/**
 * The shell row's routing facts, in their own module so neither row imports the other.
 *
 * The reference keeps `SHELL_TOOL_LABEL` in `ui/chat-tool-call-row.tsx` and has its shell
 * component import it from there. On this host the row would then import the shell back
 * (`chat-message-list` routes on the same name), so the two facts live here instead: one
 * label and one name set, read by both rows, with no cycle and no drift.
 */
export const SHELL_TOOL_LABEL = "Bash";

/**
 * The names the message list routes to the shell card. `bash` is this host's pi-durable name;
 * `shell_run` is the reference's own, kept so a name from a future host lands on the same row.
 */
const SHELL_TOOL_NAMES: readonly string[] = ["bash", "shell_run"];

export function isShellTool(toolName: string): boolean {
  return SHELL_TOOL_NAMES.includes(toolName);
}
