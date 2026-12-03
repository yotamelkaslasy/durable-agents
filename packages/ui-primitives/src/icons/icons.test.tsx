import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { GLYPH_FAMILIES, type GlyphComponent, type GlyphWeight } from "./catalog.ts";
import * as glyphModule from "./glyphs.tsx";

/**
 * The glyph contract. `catalog.ts` lists every family the module declares and `icons.map.json`
 * records why each family is in the set, so this spec is the one place the whole glyph set is held
 * against its coverage map — a glyph declared in `glyphs.tsx` and left out of the map fails here
 * rather than shipping unmapped.
 *
 * The reference (`icons/icons.test.tsx`) asserts the same contract against its lucide migration
 * map. This package has no retiring icon library, so the map carries the surface that names each
 * family instead of a lucide counterpart.
 */

const here = dirname(fileURLToPath(import.meta.url));
const GLYPH_SOURCE = readFileSync(join(here, "glyphs.tsx"), "utf8");
const ICONS_BARREL = readFileSync(join(here, "index.ts"), "utf8");
const PACKAGE_BARREL = readFileSync(join(here, "..", "index.ts"), "utf8");

interface MapEntry {
  family: string;
  weights: GlyphWeight[];
  covers: string[];
  uses?: number;
  note: string;
}

const map = JSON.parse(readFileSync(join(here, "icons.map.json"), "utf8")) as {
  entries: MapEntry[];
};

/** The areas a family may answer to: the shipped surface, or one of the next two phase areas. */
const AREAS = new Set(["shipped", "transcript-rows", "workspaces-jail", "composer-inputs"]);

const PAINTED = new Set(["path", "circle", "rect", "line", "polyline", "polygon", "ellipse"]);

const WEIGHT_STROKE: Record<GlyphWeight, string> = { Regular: "1", Medium: "1.3" };

/** Every family and weight `glyphs.tsx` declares, in source order. */
function declared(): { name: string; family: string; weight: GlyphWeight }[] {
  return [...GLYPH_SOURCE.matchAll(/^export const (\w+?) (?:=|:)/gm)].map((match) => {
    const name = match[1] as string;
    const weight = name.endsWith("Regular") ? "Regular" : name.endsWith("Medium") ? "Medium" : null;
    expect(weight, `${name} is neither a Regular nor a Medium glyph`).not.toBeNull();
    return { name, family: name.slice(0, -String(weight).length), weight: weight as GlyphWeight };
  });
}

/** The names one `export { ... } from "<specifier>"` block re-exports. */
function barrelNames(source: string, specifier: string): Set<string> {
  const block = new RegExp(`export \\{([^}]*)\\} from "${specifier.replace(".", "\\.")}";`).exec(
    source,
  );
  expect(block, `no export block for ${specifier}`).not.toBeNull();
  return new Set(
    (block?.[1] ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name.length > 0),
  );
}

/** Every descendant element of `root`, in document order. */
function descendants(root: Element): Element[] {
  return [...root.children].flatMap((child) => [child, ...descendants(child)]);
}

function rootOf(Component: GlyphComponent, size?: number) {
  const { container, unmount } = render(<Component {...(size === undefined ? {} : { size })} />);
  const svg = container.firstElementChild;
  expect(svg).not.toBeNull();
  unmount();
  return svg as SVGSVGElement;
}

const ALL = Object.entries(GLYPH_FAMILIES).flatMap(([family, weights]) =>
  (Object.entries(weights) as [GlyphWeight, GlyphComponent][]).map(([weight, Component]) => ({
    family,
    weight,
    name: `${family}${weight}`,
    Component,
  })),
);

describe("glyph set", () => {
  it("maps every declared glyph, and declares every mapped one", () => {
    const mapped = new Map<string, GlyphWeight>();
    for (const [family, weights] of Object.entries(GLYPH_FAMILIES)) {
      for (const weight of Object.keys(weights) as GlyphWeight[])
        mapped.set(`${family}${weight}`, weight);
    }

    // The failure this spec exists for: a new `export const IconFooRegular` with no catalog row.
    for (const { name, family, weight } of declared()) {
      expect(mapped.get(name), `${name} is declared but unmapped`).toBe(weight);
      expect(GLYPH_FAMILIES[family]?.[weight], `${name} is not in GLYPH_FAMILIES`).toBeTypeOf(
        "function",
      );
    }
    expect(new Set(mapped.keys())).toEqual(new Set(declared().map(({ name }) => name)));
  });

  it("holds the coverage map and the catalog against each other in both directions", () => {
    const families = Object.keys(GLYPH_FAMILIES).sort();
    expect(map.entries.map((entry) => entry.family).sort()).toEqual(families);
    for (const entry of map.entries) {
      const shipped = Object.keys(GLYPH_FAMILIES[entry.family] ?? {}).filter((weight) =>
        ["Regular", "Medium"].includes(weight),
      );
      expect(entry.weights, entry.family).toEqual(shipped);
      expect(entry.covers.length, `${entry.family} covers nothing`).toBeGreaterThan(0);
      for (const area of entry.covers) {
        expect(AREAS.has(area), `${entry.family} names the unknown area ${area}`).toBe(true);
      }
      expect(entry.note.length, `${entry.family} has no note`).toBeGreaterThan(0);
      expect(
        entry.uses === undefined || entry.uses > 0,
        `${entry.family} carries a fake use count`,
      ).toBe(true);
    }
  });

  it("re-exports every mapped glyph from both barrels", () => {
    const iconsBarrel = barrelNames(ICONS_BARREL, "./glyphs.tsx");
    const packageBarrel = barrelNames(PACKAGE_BARREL, "./icons/index.ts");
    expect(iconsBarrel.size).toBeGreaterThan(0);
    for (const { name } of ALL) {
      expect(iconsBarrel.has(name), `${name} is missing from icons/index.ts`).toBe(true);
      expect(packageBarrel.has(name), `${name} is missing from src/index.ts`).toBe(true);
    }
    // No stale re-export of a glyph the module dropped.
    const live = new Set(ALL.map(({ name }) => name));
    for (const name of iconsBarrel)
      expect(live.has(name), `${name} is re-exported but not mapped`).toBe(true);
    for (const name of packageBarrel)
      expect(live.has(name), `${name} is re-exported but not mapped`).toBe(true);
    expect(Object.keys(glyphModule).sort()).toEqual([...live].sort());
  });

  it("paints a 16px box in currentColor, hidden from assistive tech, at the mapped weight", () => {
    for (const { family, weight, name, Component } of ALL) {
      const svg = rootOf(Component);
      expect(svg.getAttribute("viewBox"), name).toBe("0 0 16 16");
      expect(svg.getAttribute("width"), name).toBe("16");
      expect(svg.getAttribute("height"), name).toBe("16");
      expect(svg.getAttribute("fill"), name).toBe("none");
      expect(svg.getAttribute("stroke"), name).toBe("currentColor");
      expect(svg.getAttribute("aria-hidden"), name).toBe("true");
      expect(svg.getAttribute("stroke-width"), name).toBe(WEIGHT_STROKE[weight]);
      const painted = descendants(svg).filter((element) => PAINTED.has(element.tagName));
      expect(painted.length, `${name} draws nothing`).toBeGreaterThan(0);
      for (const element of painted) {
        for (const attribute of ["stroke", "fill"] as const) {
          const value = element.getAttribute(attribute);
          if (value === null) continue;
          expect(["currentColor", "none"], `${name} paints a literal ${attribute}`).toContain(
            value,
          );
        }
      }
      expect(GLYPH_FAMILIES[family]?.[weight], `${name} left the catalog`).toBe(Component);
    }
  });

  it("lets every path reach a drawing command, and never two moves in a row", () => {
    for (const { weight, name, Component } of ALL) {
      const svg = rootOf(Component);
      for (const path of descendants(svg).filter((element) => element.tagName === "path")) {
        const d = path.getAttribute("d") ?? "";
        const groups = (d.match(/[MmLlHhVvCcSsQqTtAaZz][^MmLlHhVvCcSsQqTtAaZz]*/g) ?? []).map(
          (part) => ({
            letter: part[0] ?? "",
            numbers: part.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi)?.length ?? 0,
          }),
        );
        const where = `${name}${weight} path "${d}"`;
        const draws = groups.some(
          (group) =>
            !/[MmZz]/.test(group.letter) || (group.numbers > 2 && /[Mm]/.test(group.letter)),
        );
        expect(draws, `${where} draws nothing`).toBe(true);
        const doubledMove = groups.some(
          (group, index) =>
            index > 0 && /[Mm]/.test(group.letter) && /[Mm]/.test(groups[index - 1]?.letter ?? ""),
        );
        expect(doubledMove, `${where} moves twice in a row`).toBe(false);
      }
    }
  });

  it("takes an explicit size and keeps a className on the root", () => {
    const Search = GLYPH_FAMILIES.IconSearch?.Regular as GlyphComponent;
    const { container, unmount } = render(<Search size={20} className="probe-class" />);
    const svg = container.firstElementChild as SVGSVGElement;
    expect(svg.getAttribute("width")).toBe("20");
    expect(svg.getAttribute("height")).toBe("20");
    expect(svg.getAttribute("class")).toBe("probe-class");
    unmount();
  });

  it("renders every glyph with no inline colour or size style", () => {
    for (const { name, Component } of ALL) {
      const { container, unmount } = render(<Component />);
      expect(container.innerHTML, name).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(/);
      unmount();
    }
  });
});
