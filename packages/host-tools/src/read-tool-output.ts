import type { CopyJson } from "@durable-agents/host-jobs";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { Type } from "typebox";
import {
  ARTIFACT_READ_MAX_BYTES,
  ARTIFACT_SEARCH_DEFAULT_MATCHES,
  ARTIFACT_SEARCH_MAX_MATCHES,
} from "./constants.js";
import type { JsonValue } from "./types.js";
import type { ArtifactStore } from "./artifact-store.js";
import { textOutput, type TextOutput } from "./text-output.js";

/**
 * `read_tool_output`: page back the full text of a result the boundary spilled,
 * in 24 KB byte windows, or search every line of it with a literal query. The
 * artifact id comes from the omission marker; the filesystem path never does. A
 * refusal is an ordinary error result, never a throw.
 */

const NOT_FOUND = "Artifact not found or unavailable.";

const readToolOutputSchema = Type.Object({
  artifactId: Type.String({
    pattern: "^[a-f0-9]{16}$",
    description: "The opaque artifact id from the omission marker, for example 4f3a1c9b7e0d2a55.",
  }),
  offset: Type.Optional(
    Type.Integer({ minimum: 0, description: "UTF-8 byte offset to start at. Default 0." }),
  ),
  limit: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: ARTIFACT_READ_MAX_BYTES,
      description: "UTF-8 bytes to return, at most 24 KB. Default 24 KB.",
    }),
  ),
  query: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 200,
      description:
        "Literal text to search for in every line of the whole artifact, for example # SKIP or not ok. " +
        "Query mode searches the whole artifact, so offset/limit are refused.",
    }),
  ),
  maxMatches: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: ARTIFACT_SEARCH_MAX_MATCHES,
      description:
        `Query mode only: matching lines to return, from 1 through ${String(ARTIFACT_SEARCH_MAX_MATCHES)}. ` +
        `Default ${String(ARTIFACT_SEARCH_DEFAULT_MATCHES)}; the reply still reports the total match count.`,
    }),
  ),
});

const READ_TOOL_OUTPUT_DESCRIPTION =
  "Page back the full text of a tool result that was truncated into a server-local artifact. " +
  "The artifact id comes from the omission marker in the truncated result. " +
  "offset/limit are UTF-8 byte offsets; one call returns at most 24 KB and sets truncated while more remains. " +
  "Pass query to search every line of the artifact for a literal instead (for example # SKIP, not ok, or ℹ fail): " +
  "the reply names each matching line and byte offset up to maxMatches and reports the total match count. " +
  "When the store recorded provenance, the page also names the tool call that spilled the artifact (tool name, call id when known, bytes, digest). " +
  "Only the opaque id is usable — artifacts are never reached by filesystem path.";

/** A refusal is a result the model can re-plan from, never a thrown error. */
function failure(error: string): { output: TextOutput; isError: true; details: JsonValue } {
  return {
    output: textOutput(error),
    isError: true,
    details: { content: "", startBytes: 0, endBytes: 0, totalBytes: 0, truncated: false, error },
  };
}

/** The tool is built over one store; a null store is the disabled case, not a crash. */
export function createReadToolOutput(
  store: ArtifactStore | null,
  copyJson: CopyJson,
): ToolRegistration<typeof readToolOutputSchema, JsonValue> {
  return defineTool({
    name: "read_tool_output",
    description: READ_TOOL_OUTPUT_DESCRIPTION,
    parameters: readToolOutputSchema,
    // A page is bounded by construction (24 KB windows), so it is not wrapped by the
    // artifact boundary. The harness's own bound still applies, and its default 50 KB
    // is not enough for a worst-case JSON escaping of a 24 KB window (a control byte
    // becomes six characters), which would truncate the envelope the model parses.
    // 256 KB covers any 24 KB window's escaped form with room to spare.
    outputLimits: { maxBytes: 256 * 1024, maxLines: 40_000, retain: "head" },
    async execute(args, api) {
      if (store === null) return failure("Artifact store is disabled.");
      const sessionId = String(api.conversationId);
      if (args.query !== undefined) {
        if (args.offset !== undefined || args.limit !== undefined) {
          return failure("query searches the whole artifact; omit offset and limit.");
        }
        if (args.query.length === 0) return failure("query must be a non-empty string.");
        if (args.query.length > 200) return failure("query must be at most 200 characters.");
        if (
          args.maxMatches !== undefined &&
          (!Number.isSafeInteger(args.maxMatches) ||
            args.maxMatches < 1 ||
            args.maxMatches > ARTIFACT_SEARCH_MAX_MATCHES)
        ) {
          return failure(
            `maxMatches must be an integer from 1 through ${String(ARTIFACT_SEARCH_MAX_MATCHES)}.`,
          );
        }
        const found = await store.search({
          sessionId,
          artifactId: args.artifactId,
          query: args.query,
          ...(args.maxMatches === undefined ? {} : { maxMatches: args.maxMatches }),
        });
        if (found === null) return failure(NOT_FOUND);
        // The model reads this envelope too, so it accompanies the structured details.
        // SAFETY: the app's copyJson returns chord's JsonValue (see the read arm below).
        const searchDetails = copyJson(
          {
            query: found.query,
            matches: found.matches,
            matchCount: found.matchCount,
            truncated: found.truncated,
            totalBytes: found.totalBytes,
          },
          { omitUndefinedProperties: true },
        ) as JsonValue;
        return {
          output: textOutput(JSON.stringify(searchDetails)),
          details: searchDetails,
        };
      }
      if (args.maxMatches !== undefined) return failure("maxMatches requires query.");
      const read = await store.read({
        sessionId,
        artifactId: args.artifactId,
        ...(args.offset === undefined ? {} : { offsetBytes: args.offset }),
        ...(args.limit === undefined ? {} : { limitBytes: args.limit }),
      });
      if (read === null) return failure(NOT_FOUND);
      let provenance: JsonValue = null;
      try {
        const described = await store.describe({ sessionId, artifactId: args.artifactId });
        const found = described?.provenance;
        if (found !== undefined && found !== null) {
          // SAFETY: the app passes Chord's copyJson, whose result is chord's JsonValue.
          // This package types the injected helper as returning unknown, so the cast is
          // the same trust the tool placed in it before the move.
          provenance = copyJson(found, { omitUndefinedProperties: true }) as JsonValue;
        }
      } catch {
        provenance = null;
      }
      // The model reads this envelope: it carries the window's frame, so the next
      // call knows whether more remains. SAFETY: as above, the app's copyJson returns
      // chord's JsonValue.
      const details = copyJson(
        {
          content: read.content,
          startBytes: read.startBytes,
          endBytes: read.endBytes,
          totalBytes: read.totalBytes,
          truncated: read.truncated,
          ...(provenance === null ? {} : { provenance }),
        },
        { omitUndefinedProperties: true },
      ) as JsonValue;
      return { output: textOutput(JSON.stringify(details)), details };
    },
  });
}
