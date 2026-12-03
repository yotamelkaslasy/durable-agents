import { describe, expect, it } from "vite-plus/test";
import type { SessionSummary } from "@durable-agents/contracts";

import { nestGroupSessions } from "./session-list-groups.ts";

function session(id: string, patch: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id,
    role: "session",
    createdAt: 1,
    title: id,
    ...patch,
  };
}

describe("nestGroupSessions", () => {
  it("nests a fork under its visible parent and keeps member order", () => {
    const parent = session("parent");
    const first = session("first", { parentId: "parent" });
    const second = session("second", { parentId: "parent" });

    expect(
      nestGroupSessions([parent, first, second]).map((row) => [row.session.id, row.depth]),
    ).toEqual([
      ["parent", 0],
      ["first", 1],
      ["second", 1],
    ]);
  });

  it("keeps a fork with a missing parent at the root", () => {
    const orphan = session("orphan", { parentId: "missing" });
    expect(nestGroupSessions([orphan])).toEqual([
      { session: orphan, parentId: undefined, depth: 0 },
    ]);
  });

  it("cuts a two-node cycle at the earliest node by createdAt then id", () => {
    const later = session("later", { createdAt: 2, parentId: "earlier" });
    const earlier = session("earlier", { createdAt: 1, parentId: "later" });

    const rows = nestGroupSessions([later, earlier]);
    expect(rows.find((row) => row.session.id === "earlier")).toMatchObject({ depth: 0 });
    expect(rows.find((row) => row.session.id === "later")).toMatchObject({
      depth: 1,
      parentId: "earlier",
    });
  });

  it("treats a self-parent as a root", () => {
    const self = session("self", { parentId: "self" });
    expect(nestGroupSessions([self])).toEqual([{ session: self, parentId: undefined, depth: 0 }]);
  });

  it("keeps a fork whose parent is outside the group at the root", () => {
    const outsider = session("outsider", { parentId: "elsewhere" });
    expect(nestGroupSessions([outsider])).toEqual([
      { session: outsider, parentId: undefined, depth: 0 },
    ]);
  });
});
