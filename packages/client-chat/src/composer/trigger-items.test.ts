import type { SkillListItem } from "@durable-agents/contracts";
import { describe, expect, it } from "vite-plus/test";

import { ADD_FILE_COMMAND, COMPACT_COMMAND } from "./chat-commands.ts";
import type { ReferenceCompletionItem } from "./reference-completions.ts";
import {
  capTriggerGroups,
  commandGroup,
  matchingSkillItems,
  referenceGroup,
  skillGroup,
  triggerOptionId,
  type TriggerGroup,
} from "./trigger-items.ts";

function row(id: string): ReferenceCompletionItem {
  return { id, label: id, kind: "file" };
}

function group(source: string, count: number): TriggerGroup {
  return {
    source,
    status: "ready",
    items: Array.from({ length: count }, (_, index) => ({
      id: `${source}-${index}`,
      label: `${source} ${index}`,
    })),
  };
}

describe("triggerOptionId", () => {
  it("names one row's element for aria-activedescendant", () => {
    expect(triggerOptionId("slash", 0)).toBe("dc-trigger-option-slash-0");
    expect(triggerOptionId("references", 3)).toBe("dc-trigger-option-references-3");
  });
});

describe("commandGroup", () => {
  it("publishes the commands as rows under the source's own title", () => {
    expect(commandGroup([COMPACT_COMMAND])).toEqual({
      source: "slash",
      title: "Commands",
      status: "ready",
      items: [
        {
          id: "compact",
          label: "/compact",
          description: "Condense earlier history into a durable checkpoint",
          section: "session",
        },
      ],
    });
  });

  it("carries an alias, a section override and a glyph when the command has one", () => {
    const group = commandGroup([ADD_FILE_COMMAND]);

    expect(group.items[0]).toEqual({
      id: "add-file",
      label: "File",
      description: "Attach files to this message",
      section: "Add",
      glyph: "file",
    });
  });
});

describe("referenceGroup", () => {
  it("badges each row with its kind and drills a directory", () => {
    const group = referenceGroup([
      { id: "src", label: "src/", kind: "directory" },
      { id: "src/a.ts", label: "src/a.ts", kind: "file" },
      { id: "s1", label: "Reading list", kind: "session", detail: "s1" },
    ]);

    expect(group.source).toBe("references");
    expect(group.title).toBe("References");
    expect(group.status).toBe("ready");
    expect(group.items).toEqual([
      { id: "src", label: "src/", icon: "directory", drill: true },
      { id: "src/a.ts", label: "src/a.ts", icon: "file" },
      { id: "s1", label: "Reading list", icon: "session", description: "s1" },
    ]);
  });

  it("carries a row's own section so the merged menu renders upstream's headings", () => {
    const group = referenceGroup([
      { id: "src", label: "src/", kind: "directory", section: "Files" },
      { id: "session-b", label: "Beta", kind: "session", section: "Sessions" },
    ]);
    expect(group.items.map((item) => item.section)).toEqual(["Files", "Sessions"]);
  });

  it("is pending whenever a refinement is in flight, even with rows to show", () => {
    // The pending status is the shared keyboard's refusal signal: the old rows stay
    // visible, but no pick may settle one of them until the new answer lands.
    expect(referenceGroup([], { loading: true, error: false }).status).toBe("pending");
    expect(referenceGroup([row("a")], { loading: true, error: false }).status).toBe("pending");
    expect(referenceGroup([row("a")], { loading: false, error: false }).status).toBe("ready");
    expect(referenceGroup([row("a")], { loading: false, error: true }).status).toBe("ready");
  });

  it("states why an empty listing is empty, and nothing for a populated one", () => {
    expect(referenceGroup([], { loading: true, error: false }).note).toBe(
      "Loading workspace files…",
    );
    expect(referenceGroup([], { loading: false, error: true }).note).toBe(
      "Workspace files unavailable",
    );
    expect(referenceGroup([], { loading: false, error: false }).note).toBeUndefined();
    // The host ranks and caps server-side, so there is no truncation fact to state.
    expect(referenceGroup([row("a")], { loading: false, error: true }).note).toBeUndefined();
    expect(referenceGroup([row("a")], { loading: false, error: false }).note).toBeUndefined();
  });
});

describe("capTriggerGroups", () => {
  it("caps each source at eight rows, so one source never spends another's budget", () => {
    const groups = capTriggerGroups([group("slash", 3), group("skills", 9)]);

    expect(groups.map((entry) => entry.items.length)).toEqual([3, 8]);
    expect(groups[1]?.items.map((item) => item.id)).toEqual([
      "skills-0",
      "skills-1",
      "skills-2",
      "skills-3",
      "skills-4",
      "skills-5",
      "skills-6",
      "skills-7",
    ]);
  });

  it("states how many rows a truncated source withheld", () => {
    const groups = capTriggerGroups([group("slash", 3), group("skills", 13)]);

    expect(groups[0]?.note).toBeUndefined();
    expect(groups[1]?.note).toBe("5 more — keep typing to narrow");
  });

  it("keeps a group that fits untouched, by identity", () => {
    const fits = group("slash", 2);
    const trimmed = capTriggerGroups([fits, group("references", 9)]);

    expect(trimmed[0]).toBe(fits);
  });

  it("keeps each group's status and note", () => {
    const noted: TriggerGroup = {
      source: "references",
      status: "pending",
      items: [],
      note: "Loading workspace files…",
    };

    expect(capTriggerGroups([noted])[0]).toEqual(noted);
  });

  it("keeps an existing note and appends the withheld count", () => {
    const noted: TriggerGroup = {
      ...group("references", 9),
      status: "pending",
      note: "Refreshing workspace files…",
    };

    const [trimmed] = capTriggerGroups([noted]);

    expect(trimmed?.items).toHaveLength(8);
    expect(trimmed?.note).toBe("Refreshing workspace files… 1 more — keep typing to narrow");
  });

  it("takes an explicit cap, zero included", () => {
    expect(capTriggerGroups([group("slash", 3)], 2)[0]?.items).toHaveLength(2);
    const [empty] = capTriggerGroups([group("slash", 3)], 0);
    expect(empty?.items).toHaveLength(0);
    expect(empty?.note).toBe("3 more — keep typing to narrow");
  });

  it("never mutates the group it trims", () => {
    const original = group("slash", 12);
    capTriggerGroups([original]);

    expect(original.items).toHaveLength(12);
  });
});

/** One catalog row as the app's `loadSkills` returns it. */
function skill(name: string, overrides: Partial<SkillListItem> = {}): SkillListItem {
  return { name, description: `${name} description`, modelInvocable: true, ...overrides };
}

describe("skillGroup", () => {
  it("publishes /name rows under a Skills group", () => {
    expect(skillGroup([skill("code-review")])).toEqual({
      source: "skills",
      title: "Skills",
      status: "ready",
      items: [
        {
          id: "skill:code-review",
          label: "/code-review",
          description: "code-review description",
        },
      ],
    });
  });

  it("prefixes a user-only skill's description with upstream's exact mark", () => {
    const group = skillGroup([skill("user-only", { modelInvocable: false })]);

    expect(group.items[0]?.description).toBe("user-only · user-only description");
  });
});

describe("matchingSkillItems", () => {
  const catalog = [skill("code-review"), skill("deploy"), skill("commit-helper")];

  it("returns every row for a bare slash", () => {
    expect(matchingSkillItems(catalog, "/").map((entry) => entry.name)).toEqual([
      "code-review",
      "deploy",
      "commit-helper",
    ]);
  });

  it("ranks name-prefix first, then name hits, then description-only hits", () => {
    const rows = [
      skill("deploy", { description: "review the change" }),
      skill("code-review"),
      skill("review"),
    ];

    expect(matchingSkillItems(rows, "/review").map((entry) => entry.name)).toEqual([
      "review",
      "code-review",
      "deploy",
    ]);
  });

  it("matches case-insensitively and keeps catalog order inside a bucket", () => {
    const rows = [
      skill("alpha", { description: "Deploy things" }),
      skill("beta", { description: "deploy more" }),
    ];

    expect(matchingSkillItems(rows, "/DEPLOY").map((entry) => entry.name)).toEqual([
      "alpha",
      "beta",
    ]);
  });

  it("closes the group once the draft carries arguments or is not a slash token", () => {
    for (const value of [
      "",
      "code-review",
      "/code-review now",
      // The pick leaves its own closing space: the list must not reopen behind it.
      "/code-review ",
      "//code-review",
      "  ",
    ]) {
      expect(matchingSkillItems(catalog, value), value).toEqual([]);
    }
  });
});
