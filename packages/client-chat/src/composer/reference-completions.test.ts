import type { FileReferenceCandidate, SessionReferenceCandidate } from "@durable-agents/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  referenceItemsFromCandidates,
  referenceItemsFromSessions,
} from "./reference-completions.ts";

function candidate(path: string, kind: FileReferenceCandidate["kind"]): FileReferenceCandidate {
  return { path, kind };
}

function session(
  sessionId: string,
  options: Partial<SessionReferenceCandidate> = {},
): SessionReferenceCandidate {
  return {
    sessionId,
    label: options.label ?? sessionId,
    sameWorkspace: options.sameWorkspace ?? true,
    directSubagent: options.directSubagent ?? false,
    createdAt: options.createdAt ?? 1,
    ...(options.displayTitle === undefined ? {} : { displayTitle: options.displayTitle }),
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
  };
}

describe("referenceItemsFromCandidates", () => {
  it("maps path-only candidates to rows in the host's ranked order", () => {
    const candidates = [
      candidate("src", "directory"),
      candidate("src/features", "directory"),
      candidate("src/a.ts", "file"),
      candidate("README.md", "file"),
    ];

    expect(referenceItemsFromCandidates(candidates)).toEqual([
      { id: "src", label: "src/", kind: "directory", section: "Files" },
      {
        id: "src/features",
        label: "features/",
        kind: "directory",
        detail: "src",
        section: "Files",
      },
      { id: "src/a.ts", label: "a.ts", kind: "file", detail: "src", section: "Files" },
      { id: "README.md", label: "README.md", kind: "file", section: "Files" },
    ]);
  });

  it("never re-ranks, filters or slices: the host's answer is the whole row source", () => {
    const candidates = Array.from({ length: 12 }, (_value, index) =>
      candidate("f-" + String(index) + ".ts", "file"),
    );
    const rows = referenceItemsFromCandidates(candidates);

    expect(rows.map((row) => row.id)).toEqual(candidates.map((entry) => entry.path));
    // The eight-row cap is capTriggerGroups's, shared with every source.
    expect(rows).toHaveLength(12);
  });

  it("carries the deepest parent as the detail", () => {
    expect(referenceItemsFromCandidates([candidate("a/b/c.ts", "file")])).toEqual([
      { id: "a/b/c.ts", label: "c.ts", kind: "file", detail: "a/b", section: "Files" },
    ]);
  });
});

describe("referenceItemsFromSessions", () => {
  it("maps a session candidate to a row labelled by its display title", () => {
    expect(
      referenceItemsFromSessions([
        session("session-b", { label: "Beta", displayTitle: "Beta session" }),
      ]),
    ).toEqual([{ id: "session-b", label: "Beta session", kind: "session", section: "Sessions" }]);
  });

  it("separates a direct subagent from any other session", () => {
    const rows = referenceItemsFromSessions([
      session("session-child", { label: "Child", directSubagent: true }),
      session("session-other", { label: "Other" }),
    ]);

    expect(rows.map((row) => [row.id, row.section])).toEqual([
      ["session-child", "Subagents"],
      ["session-other", "Sessions"],
    ]);
  });

  it("names the workspace location only when it differs from the requesting session's", () => {
    const [same, elsewhere, missing] = referenceItemsFromSessions([
      session("same", { label: "Same", sameWorkspace: true, cwd: "/work/app" }),
      session("elsewhere", { label: "Elsewhere", sameWorkspace: false, cwd: "/work/other" }),
      session("missing", { label: "Missing", sameWorkspace: false }),
    ]);

    expect(same?.detail).toBeUndefined();
    expect(elsewhere?.detail).toBe("/work/other");
    expect(missing?.detail).toBeUndefined();
  });

  it("keeps the host's order and the session id as the pick's spelling", () => {
    const rows = referenceItemsFromSessions([session("session-b"), session("session-a")]);
    expect(rows.map((row) => row.id)).toEqual(["session-b", "session-a"]);
  });
});
