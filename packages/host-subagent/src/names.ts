/**
 * The subagent address vocabulary: the root name, the accepted name pattern and the
 * root-relative path join. Names are DSH-shaped (lower-case words, unique among a
 * creator's direct children); a path is the slash-joined names from the root.
 */

/** The root agent's address. `lead` is reserved and cannot name a child. */
export const ROOT_AGENT_NAME = "lead";

/** Lower-case letters, digits and hyphens, starting with a letter, at most 32 characters. */
const AGENT_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/u;

/** Whether one value is an acceptable child address name. */
export function isValidAgentName(value: string): boolean {
  return value !== ROOT_AGENT_NAME && AGENT_NAME_PATTERN.test(value);
}

/** The generated name for a position, starting at `agent-1`. */
export function defaultAgentName(index: number): string {
  return `agent-${String(index)}`;
}

/** The first generated name not already taken by a sibling. */
export function nextAgentName(taken: ReadonlySet<string>): string {
  for (let index = 1; ; index += 1) {
    const candidate = defaultAgentName(index);
    if (!taken.has(candidate)) return candidate;
  }
}

/** Join one path segment onto a parent's path; the root's empty path contributes none. */
export function joinAgentPath(parentPath: string | undefined, name: string): string {
  return parentPath === undefined || parentPath === "" ? name : `${parentPath}/${name}`;
}
