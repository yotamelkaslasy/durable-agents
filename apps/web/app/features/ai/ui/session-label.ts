/**
 * The header, the row and the document title. A title is used only when the host
 * document supplied one; an untitled session reads `New session`, the reference's
 * copy — the id is identity, never a label, so it stays out of every surface a
 * reader sees.
 */
export function sessionHeading(_id: string | undefined, title: string | undefined): string {
  const named = title?.trim();
  return named ? named : "New session";
}
