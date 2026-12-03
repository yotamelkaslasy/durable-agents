/**
 * The inspector's content renderers: upstream's assistant-message cell preview, the payload
 * and Schema panes, and the shared empty block.
 *
 * Upstream renders one cell per assistant message — thinking quote, output markdown and
 * one row per tool call (`TrajectoryTable.tsx:1518-1641`, `1281-1338`) — because its
 * records are conversation events. This host's transcript layout splits the same
 * entry into separate ledger rows (a thinking row, one row per tool call, then the
 * reply, `layout.ts:225-258`), so the reply/thinking row's panes read the entry's
 * sibling records to present the same cell. The record list is optional: without it
 * every pane falls back to the record's own text and never invents a sibling.
 */

import { ChatMarkdown } from "@durable-agents/client-chat";
import type { TrajectoryRecord } from "@durable-agents/client-transcript";
import {
  IconChevronRightRegular,
  IconWrenchRegular,
  JsonTree,
  type JsonTreeLabels,
  type JsonTreeProps,
} from "@durable-agents/ui-primitives";
import type { ReactNode } from "react";

import { cn } from "./lib/cn.ts";
import styles from "./chat-trajectory-inspector.module.css";

/**
 * The JsonTree display copy, ported from the reference's English dictionary
 * (`packages/client/locale/src/locales/en.ts:9,13-19,33-34`) through its
 * `jsonTreeLabels()` adapter (`TrajectoryTable.tsx:238-251`). This app has no locale
 * layer — every inspector string is English — so the tree takes one exported constant
 * instead of a per-call translation function.
 */
export const JSON_TREE_LABELS: JsonTreeLabels = {
  copyValue: "Copy value",
  copyJson: "Copy JSON",
  copyPath: "Copy property path",
  copyPrettyJson: "Copy pretty JSON",
  copyCompactJson: "Copy compact JSON",
  copied: "Copied",
  copyFailed: "Copy failed",
  collapseNode: "Collapse",
  expandNode: "Expand",
  copyButtonTitle: (action) => `${action}; right-click for copy options`,
};

/** Upstream's absent-detail block (`noPayload`/`noResult`/`schemaUnavailable` share it). */
export function NoPayload({ children }: { children: ReactNode }) {
  return <p className={styles.noPayload}>{children}</p>;
}

/**
 * Upstream's `parseJsonContainer` (`TrajectoryTable.tsx:1876-1884`): a JSON object or array
 * renders as a tree; a primitive or unparsable text keeps the payload `<pre>`.
 */
function parseJsonContainer(value: string): object | unknown[] | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as object | unknown[])
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A recorded payload/result/source text, ported from upstream's `RecordPayload` JSON arm
 * (`TrajectoryTable.tsx:1703-1800`) and its source pane (`MessageSource`, `:904-925`):
 * a JSON container renders the syntax-coloured `JsonTree` under the pane's label
 * (collapsed strings 3 in a Summary preview, 12 in the pane); any other text keeps the
 * payload `<pre>`. A failed tool result keeps upstream's error ink in both arms
 * (`:869-884`).
 */
export function PayloadBlock({
  text,
  label,
  error = false,
  preview = false,
  stringWrapping,
}: {
  text: string;
  label: string;
  error?: boolean;
  /** The Summary section's compact collapsed-string budget and padding. */
  preview?: boolean;
  stringWrapping?: JsonTreeProps["stringWrapping"];
}) {
  const json = parseJsonContainer(text);
  if (json !== undefined) {
    return (
      <JsonTree
        data={json}
        label={label}
        labels={JSON_TREE_LABELS}
        collapsedStringLines={preview ? 3 : 12}
        stringWrapping={stringWrapping}
        className={cn(
          preview ? styles.jsonPreview : styles.jsonPayload,
          error && styles.jsonTreeError,
        )}
      />
    );
  }
  return (
    <pre
      className={cn(styles.payload, preview && styles.payloadPreview, error && styles.payloadError)}
    >
      {text}
    </pre>
  );
}

/**
 * Upstream's Raw result section (`TrajectoryTable.tsx:3573-3585`): the committed result's
 * structured value under the same `Result JSON` tree a JSON output uses, a primitive
 * serialized as its JSON text, and the absent statement when the result recorded none.
 * DSH reads this value from a live-only inspector stream; this host records it durably on
 * the result's `details`, so a committed call keeps its raw result without a live session.
 */
export function RawResultBlock({
  value,
  stringWrapping,
}: {
  value: TrajectoryRecord["rawResult"];
  stringWrapping?: JsonTreeProps["stringWrapping"];
}) {
  if (value === undefined) return <NoPayload>No raw result recorded</NoPayload>;
  if (typeof value === "object" && value !== null) {
    return (
      <JsonTree
        data={value}
        label="Result JSON"
        labels={JSON_TREE_LABELS}
        collapsedStringLines={12}
        stringWrapping={stringWrapping}
        className={styles.jsonPayload}
      />
    );
  }
  return <pre className={styles.payload}>{JSON.stringify(value)}</pre>;
}

/**
 * Upstream's Schema pane (`RecordSchema`, `TrajectoryTable.tsx:1806-1848`): the declaration's
 * name, its description and an expandable `Parameters` tree. This host's tool record
 * carries the declaration its request prompt retained (`record.toolSchema`); a record
 * with no retained declaration, or one whose declaration kept no parameters, states the
 * absence rather than inventing a schema.
 */
export function RecordSchema({
  schema,
  preview = false,
  stringWrapping,
}: {
  schema: NonNullable<TrajectoryRecord["toolSchema"]> | undefined;
  /** The Summary section's compact spacing (`schemaPreview`). */
  preview?: boolean;
  stringWrapping?: JsonTreeProps["stringWrapping"];
}) {
  if (schema === undefined) return <NoPayload>Schema unavailable</NoPayload>;
  return (
    <div className={preview ? cn(styles.schema, styles.schemaPreview) : styles.schema}>
      <header className={styles.schemaIntro}>
        <h3 className={styles.schemaName}>{schema.name}</h3>
        {schema.description === undefined || schema.description === "" ? null : (
          <p className={styles.schemaDescription}>{schema.description}</p>
        )}
      </header>
      <section className={styles.schemaParameters}>
        <h4 className={styles.schemaParametersTitle}>Parameters</h4>
        {schema.parameters === undefined ? (
          // Upstream's parse requires a parameters object and otherwise prints the raw
          // declaration; this host stores the declaration structured, so a declaration
          // that retained none states the absence inside the same cell.
          <NoPayload>Tool parameters were not recorded</NoPayload>
        ) : (
          <JsonTree
            data={schema.parameters}
            stringWrapping={stringWrapping}
            collapsedStringLines={preview ? 3 : 12}
            label={`${schema.name} parameters JSON`}
            labels={JSON_TREE_LABELS}
            className={styles.schemaTree}
          />
        )}
      </section>
    </div>
  );
}

/** The three parts of upstream's assistant-message cell, as this host's records hold them. */
type AssistantCell = {
  readonly thinking: string | null;
  readonly output: string | null;
  readonly toolCalls: readonly TrajectoryRecord[];
};

/** Whether a record participates in upstream's assistant-message cell: every message row. */
export function isAssistantCellRecord(record: TrajectoryRecord): boolean {
  return record.kind === "message";
}

/** The entry's records in ledger order, including this one; empty list keeps the record alone. */
function entryRecords(
  record: TrajectoryRecord,
  records: readonly TrajectoryRecord[],
): readonly TrajectoryRecord[] {
  if (record.entryId === "") return [record];
  const siblings = records.filter((candidate) => candidate.entryId === record.entryId);
  return siblings.length === 0 ? [record] : siblings;
}

/**
 * The cell behind one message record. A record's own facts win (a tool-call-only row
 * carries none, a thinking row owns the thinking); sibling rows of the same entry
 * supply the parts this host's layout split off — the thinking block, the reply text,
 * the tool-call rows. A reply record is the cell's output; the thinking row is not the
 * answer, so the output comes from whichever sibling recorded it.
 */
function assistantCell(
  record: TrajectoryRecord,
  records: readonly TrajectoryRecord[],
): AssistantCell {
  const entry = entryRecords(record, records);
  const thinking =
    record.thinkingDetail ??
    entry.find((candidate) => candidate.thinkingDetail !== null)?.thinkingDetail ??
    null;
  const siblingOutput =
    entry.find((candidate) => candidate.kind === "message" && candidate.outputDetail !== null)
      ?.outputDetail ?? null;
  return {
    thinking,
    output: record.outputDetail ?? siblingOutput,
    toolCalls: entry.filter((candidate) => candidate.kind === "tool"),
  };
}

/**
 * Upstream's Raw pane for a message cell (`MarkdownRecordContent` `rendered={false}`): the
 * thinking text above the output with exactly one blank line between them; a cell with
 * neither is empty.
 */
export function assistantRawText(
  record: TrajectoryRecord,
  records: readonly TrajectoryRecord[],
): string {
  const { thinking, output } = assistantCell(record, records);
  return [thinking, output]
    .filter((text): text is string => text !== null && text.trim() !== "")
    .join("\n\n");
}

/** Upstream's rendered markdown body: the Preview tab's payload padding or a section's preview one. */
function MarkdownBlock({ text, preview }: { text: string; preview: boolean }) {
  return (
    <div className={preview ? styles.markdownPreview : styles.markdownPayload}>
      <ChatMarkdown text={text} />
    </div>
  );
}

/**
 * Upstream's tool-call rows inside the assistant cell (`AssistantToolCalls`,
 * `TrajectoryTable.tsx:1281-1338`): one row per call, the name then its arguments on
 * one line, opening that call's record. Without a record handler the row keeps the
 * same text as a static line rather than a button that cannot act.
 */
function AssistantToolCalls({
  calls,
  preview,
  onSelectRecord,
}: {
  calls: readonly TrajectoryRecord[];
  preview: boolean;
  onSelectRecord: ((recordId: string) => void) | undefined;
}) {
  if (calls.length === 0) return null;
  return (
    <ul
      className={
        preview
          ? cn(styles.assistantToolCalls, styles.assistantToolCallsPreview)
          : styles.assistantToolCalls
      }
    >
      {calls.map((call) => {
        const name = call.toolName ?? "Tool Call";
        const args = call.inputDetail ?? "";
        const text = (
          <>
            <span className={styles.assistantToolCallName}>{name}</span>
            {args === "" ? null : <span className={styles.assistantToolCallArgs}>{args}</span>}
          </>
        );
        return (
          <li key={call.recordId}>
            {onSelectRecord === undefined ? (
              <span className={styles.assistantToolCallStatic}>{text}</span>
            ) : (
              <button
                type="button"
                className={styles.assistantToolCallButton}
                title="Open tool call summary"
                onClick={() => onSelectRecord(call.recordId)}
              >
                <IconWrenchRegular className={styles.assistantToolCallIcon} size={12} />
                <span className={styles.assistantToolCallText}>{text}</span>
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The Summary's Preview section and the Preview tab for an assistant-message record,
 * ported from upstream's rendered `MarkdownRecordContent` branch (`TrajectoryTable.tsx:1565-1617`):
 * a collapsed Thinking quote, the output markdown, then the cell's tool-call rows. A
 * cell with no content states upstream's `No content`.
 */
export function AssistantMessagePreview({
  record,
  records,
  preview = false,
  thinkingExpanded,
  onThinkingExpandedChange,
  onSelectRecord,
}: {
  record: TrajectoryRecord;
  records: readonly TrajectoryRecord[];
  /** The Summary section's compact spacing, upstream's `preview` prop. */
  preview?: boolean;
  thinkingExpanded: boolean;
  onThinkingExpandedChange: (expanded: boolean) => void;
  onSelectRecord: ((recordId: string) => void) | undefined;
}) {
  const cell = assistantCell(record, records);
  const output = cell.output !== null && cell.output.trim() !== "" ? cell.output : null;
  if (cell.thinking === null && output === null && cell.toolCalls.length === 0) {
    return <NoPayload>No content</NoPayload>;
  }
  const toolCalls = (
    <AssistantToolCalls calls={cell.toolCalls} preview={preview} onSelectRecord={onSelectRecord} />
  );
  if (cell.thinking === null) {
    // Upstream draws the cell's tool rows alone when the message carries no prose block;
    // otherwise the markdown body comes first.
    return (
      <div className={styles.assistantContent}>
        {output === null ? null : <MarkdownBlock text={output} preview={preview} />}
        {toolCalls}
      </div>
    );
  }
  return (
    <div className={cn(styles.assistantContent, styles.assistantContentRendered)}>
      <div
        className={
          preview && output === null
            ? cn(styles.thinkingQuote, styles.thinkingQuoteOnlyPreview)
            : styles.thinkingQuote
        }
      >
        <button
          type="button"
          className={styles.thinkingToggle}
          aria-expanded={thinkingExpanded}
          onClick={() => onThinkingExpandedChange(!thinkingExpanded)}
        >
          Thinking
          <IconChevronRightRegular className={styles.thinkingChevron} size={12} />
        </button>
        {thinkingExpanded ? (
          <div className={styles.thinkingBody}>
            <ChatMarkdown text={cell.thinking} variant="compact" />
          </div>
        ) : null}
      </div>
      {output === null ? null : <MarkdownBlock text={output} preview={preview} />}
      {toolCalls}
    </div>
  );
}
