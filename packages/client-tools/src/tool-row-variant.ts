/**
 * The row's variant vocabulary, ported from
 * `apps/web/src/features/ai/ui/tool-row-variant.ts:1-74`.
 *
 * The reference's table is keyed by its own wire names (`read_file`, `shell_run`,
 * `execute_typescript`, …). This host's pi-durable names are `read`, `write`, `edit` and
 * `bash`, so the reference's table is kept whole and the host's names are added beside it,
 * each landing on the same variant the reference gives its own tool. The reference's own
 * test asserts `shell_run` is absent from its *row map* because its message list routes the
 * shell to a separate component; this port routes `bash` the same way
 * (`apps/web/app/features/ai/ui/chat-message-list.tsx`), so `bash` belongs in this routing
 * table and not in the row map.
 */
export type ToolRowVariant = "search" | "read" | "bash" | "write" | "edit" | "code" | "others";

const TOOL_ROW_VARIANTS: Record<string, ToolRowVariant> = {
  // The reference's own wire names (kept, so a name that arrives from a future host
  // still lands on the row the reference drew).
  shell_run: "bash",
  terminal_open: "bash",
  terminal_send: "bash",
  terminal_read: "bash",
  terminal_signal: "bash",
  terminal_close: "bash",
  terminal_list: "bash",
  read_file: "read",
  list_files: "read",
  git_diff: "read",
  glob_files: "search",
  grep_files: "search",
  write_file: "write",
  edit_file: "edit",
  execute_typescript: "code",
  codemode: "code",
  // This host's pi-durable names (see the spec's tool-name mapping table).
  bash: "bash",
  read: "read",
  write: "write",
  edit: "edit",
  // Upstream's own `lsp` tool name (`packages/lsp/tool-lsp/src/index.ts:109`). Its presentCall
  // draws a search-kind card (`packages/lsp/tool-lsp/src/render.ts:184-190`), so the row
  // lands on this port's search variant.
  lsp: "search",
};

export function toolRowVariant(toolName: string): ToolRowVariant {
  return TOOL_ROW_VARIANTS[toolName] ?? "others";
}

/** The summary-key ladder, per variant (`tool-row-variant.ts:27-35`). */
const VARIANT_SUMMARY_KEYS: Record<ToolRowVariant, readonly string[]> = {
  search: ["pattern", "query"],
  read: ["path", "file_path"],
  bash: ["command", "argv"],
  write: ["path", "file_path"],
  edit: ["path", "file_path"],
  code: ["code"],
  others: ["path", "name", "id", "command", "query", "pattern", "skill", "objective"],
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

/**
 * A summary for a tool name the row has no config for: the variant's known argument keys,
 * then any other string value, then the raw text's first non-empty line. Returns null when
 * the arguments carry nothing to name, so the title stands alone.
 */
export function variantSummary(argsRaw: unknown): string | null {
  if (typeof argsRaw === "string") {
    const trimmed = argsRaw.trim();
    if (trimmed.length === 0) return null;
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
      return trimmed.split("\n")[0]?.trim() || null;
    }
    try {
      return variantSummary(JSON.parse(trimmed) as unknown);
    } catch {
      return trimmed.split("\n")[0]?.trim() || null;
    }
  }
  const record = asRecord(argsRaw);
  if (record === null) return null;
  const known = firstString(record, VARIANT_SUMMARY_KEYS.others);
  if (known !== null) return known;
  for (const value of Object.values(record)) {
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}
