import { ChatAccordion } from "@durable-agents/client-chat";
import { boundedSourceValue } from "@durable-agents/client-transcript";
import type { SourcedContextFacts, SourcedContextView } from "@durable-agents/contracts";
import type { JsonTreeProps } from "@durable-agents/ui-primitives";

import { PayloadBlock } from "./chat-trajectory-inspector-content.tsx";
import styles from "./chat-trajectory-source-pane.module.css";

type SourceField = readonly [label: string, value: string | number | undefined];

/** Only the matching source variant can name facts; foreign or mismatched metadata stays raw. */
function sourceFields(facts: SourcedContextFacts): readonly SourceField[] {
  switch (facts.kind) {
    case "job":
      return [
        ["Job ID", facts.jobId],
        ["Job kind", facts.jobKind],
        ["Label", facts.label],
        ["Status", facts.status],
        ["Exit code", facts.exitCode],
        ["Detail", facts.detail],
      ];
    case "subagent":
      return [
        ["Sender session", facts.senderSessionId],
        ["Sender label", facts.senderLabel],
        ["Summary", facts.summary],
        ["Stop reason", facts.stopReason],
        ["Interrupt reason", facts.interruptReason],
      ];
    case "agent":
      return [
        ["Sender session", facts.senderSessionId],
        ["Sender label", facts.senderLabel],
      ];
    case "schedule":
      return [
        ["Task ID", facts.taskId],
        ["Occurrence", facts.occurrenceAt],
      ];
    default:
      return assertNever(facts);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unknown source facts: ${JSON.stringify(value)}`);
}

/** Named recorded facts lead; the unbounded source object remains available in its existing tree. */
export function ChatTrajectorySourcePane({
  context,
  stringWrapping,
}: {
  context: SourcedContextView;
  stringWrapping?: JsonTreeProps["stringWrapping"];
}) {
  const facts = context.sourceFacts;
  const raw = (
    <PayloadBlock
      text={JSON.stringify(context, null, 2)}
      label="Message source JSON"
      stringWrapping={stringWrapping}
    />
  );
  if (facts === undefined || facts.kind !== context.source) return raw;
  return (
    <div className={styles.pane}>
      <dl className={styles.fields}>
        {sourceFields(facts).map(([label, value]) =>
          value === undefined ? null : (
            <div key={label} className={styles.field}>
              <dt className={styles.term}>{label}</dt>
              <dd className={styles.value}>{boundedSourceValue(String(value))}</dd>
            </div>
          ),
        )}
      </dl>
      <ChatAccordion trigger="Recorded source JSON" bodyIndent="none">
        {raw}
      </ChatAccordion>
    </div>
  );
}
