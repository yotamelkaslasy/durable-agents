import { useId, useState } from "react";
import {
  hostSettingsDefaults,
  SessionReferenceSettingsSchema,
  type SettingsPatch,
} from "@durable-agents/contracts";
import { Button, Input } from "@durable-agents/ui-primitives";

import { errorMessage } from "../../../lib/error-message.ts";
import { parseIntegerInRange } from "../controls.ts";
import { useSettings, useSettingsView } from "../settings-provider.tsx";
import { SettingsOverrideRow } from "./settings-override-row.tsx";
import { SettingsPageHeader } from "./settings-page-header.tsx";
import { SettingsRow } from "./settings-row.tsx";
import { SettingsSave } from "./settings-save.tsx";
import page from "./settings-page.module.css";

/** The tool-result bounds the host validates; the contract exports no constant for them. */
const INLINE_MAX_BYTES_MIN = 4096;
const INLINE_MAX_TOKENS_MIN = 512;
const TOOL_RESULT_MAX = 1_000_000;
/** The page's cap where the host accepts any positive safe integer. */
const COUNT_MAX = 2_147_483_647;

/**
 * A bound the session-reference schema declares. The schema's static type does not
 * carry its keywords, so the value is checked here; an absent one is a contract change.
 */
function schemaBound(
  field: keyof typeof SessionReferenceSettingsSchema.properties,
  keyword: "minimum" | "maximum",
): number {
  const value: unknown = Reflect.get(SessionReferenceSettingsSchema.properties[field], keyword);
  if (typeof value !== "number") {
    throw new Error(`SessionReferenceSettingsSchema.${field} declares no ${keyword}`);
  }
  return value;
}

const MAX_REFERENCES_MIN = schemaBound("maxReferences", "minimum");
const MAX_REFERENCES_MAX = schemaBound("maxReferences", "maximum");
const CANDIDATE_LIMIT_MIN = schemaBound("candidateLimit", "minimum");
const FRACTION_MIN = schemaBound("referenceContextFraction", "minimum");
const FRACTION_MAX = schemaBound("referenceContextFraction", "maximum");

const HEAD_TAIL_PROBLEM = "Head plus tail must be between 1 and the inline limit.";
const FRACTION_PROBLEM = "Enter a number from 0 to 1 (for example 0.25).";
const DIRECTORY_PROBLEM = "Enter a single directory name with no slash.";
const DIRECTORY_DUPLICATE = "That directory is already excluded.";
const EXCLUDED_LABEL = "Excluded directories";

const PAGE_NOTE =
  "The head-plus-tail rule compares draft values, falling back to the saved value for a field you have not touched; Save writes the whole document.";

function grouped(value: number): string {
  return value.toLocaleString("en-US").replaceAll(",", " ");
}

/** A decimal from 0 to 1 in the page's grammar (no locale parse), or null. */
function parseFraction(value: string): number | null {
  const trimmed = value.trim();
  if (!/^(?:0(?:\.\d*)?|\.\d+|1(?:\.0*)?)$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return parsed >= FRACTION_MIN && parsed <= FRACTION_MAX ? parsed : null;
}

function directoryProblem(name: string, entries: readonly string[]): string | null {
  if (name === "" || name !== name.trim() || /[/\\]/.test(name)) return DIRECTORY_PROBLEM;
  return entries.includes(name) ? DIRECTORY_DUPLICATE : null;
}

interface TextRowProps {
  readonly field: string;
  readonly label: string;
  readonly hint?: string;
  readonly unit?: string;
  /** The parsed draft; null renders `problem`. */
  readonly parsed: number | null;
  readonly problem: string;
  readonly fallback: number;
  readonly inputMode: "numeric" | "decimal";
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/** One number row: the draft text, its refusal, and a draft-writing reset. */
function TextRow(props: TextRowProps) {
  const errorId = useId();
  const invalid = props.parsed === null;
  return (
    <SettingsOverrideRow
      field={props.field}
      label={props.label}
      {...(props.hint === undefined ? {} : { hint: props.hint })}
      overridden={props.parsed !== props.fallback}
      onReset={() => props.onChange(String(props.fallback))}
    >
      <label className={page.field}>
        {props.unit === undefined ? null : <span className={page.fieldLabel}>{props.unit}</span>}
        <Input
          aria-label={props.label}
          inputMode={props.inputMode}
          value={props.value}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(event) => props.onChange(event.target.value)}
        />
        {invalid ? (
          <span className={page.fieldError} id={errorId}>
            {props.problem}
          </span>
        ) : null}
      </label>
    </SettingsOverrideRow>
  );
}

function rangeProblem(min: number, max: number): string {
  return `Use a whole number from ${grouped(min)} to ${grouped(max)}.`;
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

/**
 * References: the inline tool-result boundary, `@file` discovery and the `@session:`
 * reference bounds.
 *
 * The page holds live rows (read at the next tool result) and next-start rows, so each
 * group states its own apply rule. Every row is checked before the wire; the host
 * validates each bound again and its refusal is shown verbatim.
 */
export function ReferencesSettingsPage() {
  const view = useSettingsView();
  const { save } = useSettings();
  const { toolResults, fileReferences, sessionReferences } = view.settings;
  const defaults = hostSettingsDefaults(view.settings.general.defaultModel);
  const [inlineBytes, setInlineBytes] = useState(String(toolResults.inlineMaxBytes));
  const [inlineTokens, setInlineTokens] = useState(String(toolResults.inlineMaxTokens));
  const [head, setHead] = useState(String(toolResults.headBytes));
  const [tail, setTail] = useState(String(toolResults.tailBytes));
  const [maxResults, setMaxResults] = useState(String(fileReferences.maxResults));
  const [maxEntries, setMaxEntries] = useState(String(fileReferences.maxEntries));
  const [excluded, setExcluded] = useState<readonly string[]>(fileReferences.excludedDirectories);
  const [newDirectory, setNewDirectory] = useState("");
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [maxReferences, setMaxReferences] = useState(String(sessionReferences.maxReferences));
  const [candidateLimit, setCandidateLimit] = useState(String(sessionReferences.candidateLimit));
  const [fraction, setFraction] = useState(String(sessionReferences.referenceContextFraction));
  const [pending, setPending] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const directoryErrorId = useId();

  const nextInlineBytes = parseIntegerInRange(inlineBytes, INLINE_MAX_BYTES_MIN, TOOL_RESULT_MAX);
  const nextInlineTokens = parseIntegerInRange(
    inlineTokens,
    INLINE_MAX_TOKENS_MIN,
    TOOL_RESULT_MAX,
  );
  const nextHead = parseIntegerInRange(head, 0, TOOL_RESULT_MAX);
  const nextTail = parseIntegerInRange(tail, 0, TOOL_RESULT_MAX);
  const nextMaxResults = parseIntegerInRange(maxResults, 1, COUNT_MAX);
  const nextMaxEntries = parseIntegerInRange(maxEntries, 1, COUNT_MAX);
  const nextMaxReferences = parseIntegerInRange(
    maxReferences,
    MAX_REFERENCES_MIN,
    MAX_REFERENCES_MAX,
  );
  const nextCandidateLimit = parseIntegerInRange(candidateLimit, CANDIDATE_LIMIT_MIN, COUNT_MAX);
  const nextFraction = parseFraction(fraction);

  // The draft holds all three numbers, so a limit and its split changed together are
  // compared with each other, not with the stored values.
  const headTailProblem =
    nextInlineBytes !== null &&
    nextHead !== null &&
    nextTail !== null &&
    (nextHead + nextTail < 1 || nextHead + nextTail > nextInlineBytes)
      ? HEAD_TAIL_PROBLEM
      : null;

  const invalid =
    nextInlineBytes === null ||
    nextInlineTokens === null ||
    nextHead === null ||
    nextTail === null ||
    nextMaxResults === null ||
    nextMaxEntries === null ||
    nextMaxReferences === null ||
    nextCandidateLimit === null ||
    nextFraction === null ||
    headTailProblem !== null;

  function addDirectory() {
    const problem = directoryProblem(newDirectory, excluded);
    setDirectoryError(problem);
    if (problem !== null) return;
    setExcluded([...excluded, newDirectory]);
    setNewDirectory("");
  }

  async function onSave() {
    if (pending || headTailProblem !== null) return;
    if (
      nextInlineBytes === null ||
      nextInlineTokens === null ||
      nextHead === null ||
      nextTail === null ||
      nextMaxResults === null ||
      nextMaxEntries === null ||
      nextMaxReferences === null ||
      nextCandidateLimit === null ||
      nextFraction === null
    ) {
      return;
    }
    const toolPatch: NonNullable<SettingsPatch["toolResults"]> = {
      ...(nextInlineBytes === toolResults.inlineMaxBytes
        ? {}
        : { inlineMaxBytes: nextInlineBytes }),
      ...(nextInlineTokens === toolResults.inlineMaxTokens
        ? {}
        : { inlineMaxTokens: nextInlineTokens }),
      ...(nextHead === toolResults.headBytes ? {} : { headBytes: nextHead }),
      ...(nextTail === toolResults.tailBytes ? {} : { tailBytes: nextTail }),
    };
    const filePatch: NonNullable<SettingsPatch["fileReferences"]> = {
      ...(nextMaxResults === fileReferences.maxResults ? {} : { maxResults: nextMaxResults }),
      ...(nextMaxEntries === fileReferences.maxEntries ? {} : { maxEntries: nextMaxEntries }),
      ...(sameList(excluded, fileReferences.excludedDirectories)
        ? {}
        : { excludedDirectories: [...excluded] }),
    };
    const sessionPatch: NonNullable<SettingsPatch["sessionReferences"]> = {
      ...(nextMaxReferences === sessionReferences.maxReferences
        ? {}
        : { maxReferences: nextMaxReferences }),
      ...(nextCandidateLimit === sessionReferences.candidateLimit
        ? {}
        : { candidateLimit: nextCandidateLimit }),
      ...(nextFraction === sessionReferences.referenceContextFraction
        ? {}
        : { referenceContextFraction: nextFraction }),
    };
    const patch: SettingsPatch = {
      ...(Object.keys(toolPatch).length === 0 ? {} : { toolResults: toolPatch }),
      ...(Object.keys(filePatch).length === 0 ? {} : { fileReferences: filePatch }),
      ...(Object.keys(sessionPatch).length === 0 ? {} : { sessionReferences: sessionPatch }),
    };
    if (Object.keys(patch).length === 0) return;
    setSaveError(null);
    setPending(true);
    try {
      await save(patch);
    } catch (cause) {
      setSaveError(errorMessage(cause, "Could not save settings"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={page.page}>
      <SettingsPageHeader title="References" path={view.path} note={PAGE_NOTE} />
      <div className={page.form}>
        <section className={page.group} aria-label="Tool results">
          <p className={page.groupNote}>These four are read at the next tool result.</p>
          <div className={page.rows}>
            <TextRow
              field="toolResults.inlineMaxBytes"
              label="Inline tool result limit"
              hint="A result at or under this size stays inline; otherwise it spills to the artifact store."
              unit="bytes"
              parsed={nextInlineBytes}
              problem={rangeProblem(INLINE_MAX_BYTES_MIN, TOOL_RESULT_MAX)}
              fallback={defaults.toolResults.inlineMaxBytes}
              inputMode="numeric"
              value={inlineBytes}
              onChange={setInlineBytes}
            />
            <TextRow
              field="toolResults.inlineMaxTokens"
              label="Inline token limit"
              hint="A second, independent limit: a result spills when it exceeds this token count even if it is under the byte limit."
              parsed={nextInlineTokens}
              problem={rangeProblem(INLINE_MAX_TOKENS_MIN, TOOL_RESULT_MAX)}
              fallback={defaults.toolResults.inlineMaxTokens}
              inputMode="numeric"
              value={inlineTokens}
              onChange={setInlineTokens}
            />
            <TextRow
              field="toolResults.headBytes"
              label="Head bytes"
              hint={HEAD_TAIL_PROBLEM}
              parsed={nextHead}
              problem={rangeProblem(0, TOOL_RESULT_MAX)}
              fallback={defaults.toolResults.headBytes}
              inputMode="numeric"
              value={head}
              onChange={setHead}
            />
            <TextRow
              field="toolResults.tailBytes"
              label="Tail bytes"
              hint={HEAD_TAIL_PROBLEM}
              parsed={nextTail}
              problem={rangeProblem(0, TOOL_RESULT_MAX)}
              fallback={defaults.toolResults.tailBytes}
              inputMode="numeric"
              value={tail}
              onChange={setTail}
            />
          </div>
        </section>
        <section className={page.group} aria-label="Discovery and session references">
          <p className={page.groupNote}>These six are read at the next host start.</p>
          <div className={page.rows}>
            <TextRow
              field="fileReferences.maxResults"
              label="File suggestions"
              hint="Most @file candidates one query returns."
              unit="count"
              parsed={nextMaxResults}
              problem={rangeProblem(1, COUNT_MAX)}
              fallback={defaults.fileReferences.maxResults}
              inputMode="numeric"
              value={maxResults}
              onChange={setMaxResults}
            />
            <TextRow
              field="fileReferences.maxEntries"
              label="Index entries"
              hint="Files and directories the workspace index retains."
              unit="count"
              parsed={nextMaxEntries}
              problem={rangeProblem(1, COUNT_MAX)}
              fallback={defaults.fileReferences.maxEntries}
              inputMode="numeric"
              value={maxEntries}
              onChange={setMaxEntries}
            />
            <SettingsRow
              field="fileReferences.excludedDirectories"
              label={EXCLUDED_LABEL}
              hint="Directory basenames only; a whole directory and everything beneath it is hidden from @ completion."
            >
              <div className={page.list} role="group" aria-label={EXCLUDED_LABEL}>
                <ul className={page.entries}>
                  {excluded.map((entry) => (
                    <li className={page.entry} key={entry}>
                      <span>{entry}</span>
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        aria-label={`Remove ${entry}`}
                        onClick={() => setExcluded(excluded.filter((other) => other !== entry))}
                      >
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
                <div className={page.listAdd}>
                  <Input
                    aria-label={`New ${EXCLUDED_LABEL} entry`}
                    value={newDirectory}
                    aria-invalid={directoryError !== null}
                    aria-describedby={directoryError === null ? undefined : directoryErrorId}
                    onChange={(event) => {
                      setNewDirectory(event.target.value);
                      setDirectoryError(null);
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Add ${EXCLUDED_LABEL} entry`}
                    onClick={addDirectory}
                  >
                    Add
                  </Button>
                </div>
                {directoryError === null ? null : (
                  <span className={page.fieldError} id={directoryErrorId}>
                    {directoryError}
                  </span>
                )}
              </div>
            </SettingsRow>
            <TextRow
              field="sessionReferences.maxReferences"
              label="Session references"
              hint="1–3 candidates kept from one @session: lookup."
              parsed={nextMaxReferences}
              problem={rangeProblem(MAX_REFERENCES_MIN, MAX_REFERENCES_MAX)}
              fallback={defaults.sessionReferences.maxReferences}
              inputMode="numeric"
              value={maxReferences}
              onChange={setMaxReferences}
            />
            <TextRow
              field="sessionReferences.candidateLimit"
              label="Candidate limit"
              hint="Session candidates scanned per lookup."
              parsed={nextCandidateLimit}
              problem={rangeProblem(CANDIDATE_LIMIT_MIN, COUNT_MAX)}
              fallback={defaults.sessionReferences.candidateLimit}
              inputMode="numeric"
              value={candidateLimit}
              onChange={setCandidateLimit}
            />
            <TextRow
              field="sessionReferences.referenceContextFraction"
              label="Reference context fraction"
              hint="Share of the context budget one reference may take, from 0 to 1; 0 disables session-reference content."
              parsed={nextFraction}
              problem={FRACTION_PROBLEM}
              fallback={defaults.sessionReferences.referenceContextFraction}
              inputMode="decimal"
              value={fraction}
              onChange={setFraction}
            />
          </div>
        </section>
        <SettingsSave
          onSave={() => void onSave()}
          pending={pending}
          disabled={invalid}
          error={headTailProblem ?? saveError}
        />
      </div>
    </div>
  );
}
