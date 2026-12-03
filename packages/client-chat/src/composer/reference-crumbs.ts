import { formatFileMention } from "./mention-grammar.ts";
import type { TriggerCrumb } from "./trigger-items.ts";

/**
 * The trail a drilled `@` listing shows above its rows: the root plus one crumb per
 * directory segment, the last one current. A typed query has no trail, and each
 * crumb's value is the mention that re-opens its level, so re-opening a level and
 * descending into it are the same outcome. The root's value is the token's own
 * prefix, so a reader standing in a quoted path stays quoted.
 */
export function crumbsFor(
  query: string,
  quoted: boolean,
  drilled: boolean,
): TriggerCrumb[] | undefined {
  if (!drilled) return undefined;
  const slash = query.lastIndexOf("/");
  if (slash < 0) return undefined;
  const segments = query
    .slice(0, slash)
    .split("/")
    .filter((segment) => segment !== "");
  const crumbs: TriggerCrumb[] = [{ label: "root", value: quoted ? '@"' : "@" }];
  for (const [index, segment] of segments.entries()) {
    const path = `${segments.slice(0, index + 1).join("/")}/`;
    crumbs.push({
      label: segment,
      value: formatFileMention(path, { openQuote: true }),
      ...(index === segments.length - 1 ? { current: true } : {}),
    });
  }
  return crumbs;
}
