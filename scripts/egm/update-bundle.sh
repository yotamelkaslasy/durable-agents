#!/usr/bin/env bash
# Update the vendored Elephant-Goldfish Model bundle in .agents/egm.
#
#   scripts/egm/update-bundle.sh [ref]
#
# ref is a branch, tag, or commit; the default is the upstream HEAD. The script copies the runtime
# tree (skills, agents, resources, docs, assets, plugin.json, README.md, LICENSE), removes test
# fixtures, and regenerates the local definitions at .agents/agents/egm-*/agent.md from the pinned
# persona frontmatter plus the committed model-assignment mapping scripts/egm/model-assignments.json.
# It then rewrites UPSTREAM.md and writes scripts/egm/bundle-manifest.sha256 so verify-egm can prove
# the vendored tree is byte-identical to the update. It never touches ADAPTER.md or the seven
# adapters; those are ours and are reviewed in this repository. An update is a reviewed commit, not
# part of `pnpm verify`.
#
# The mapping is local policy input, not upstream text: generation validates it and renders the
# complete plan into an updater-owned staging root BEFORE this script replaces the bundle or
# publishes any definition. An invalid mapping aborts with the existing tree untouched.
set -euo pipefail

REPO="https://github.com/google/elephant-goldfish-model.git"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BUNDLE="$ROOT/.agents/egm"
DEFINITIONS="$ROOT/.agents/agents"
MAPPING="$ROOT/scripts/egm/model-assignments.json"
REVIEWERS="$ROOT/scripts/egm/reviewer-personas.txt"
REF="HEAD"
if [ "$#" -gt 0 ]; then
  REF="$1"
fi

if [ ! -d "$BUNDLE" ]; then
  echo "missing bundle: $BUNDLE" >&2
  exit 1
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

git clone --depth 1 -q "$REPO" "$TMP/src"
if [ "$REF" != "HEAD" ]; then
  git -C "$TMP/src" fetch --depth 1 -q origin "$REF"
  git -C "$TMP/src" checkout --detach -q FETCH_HEAD
fi

# Validate the mapping and every persona, then render the complete definition plan into a fresh
# staging root. This runs after checkout and before any published output changes, so a missing,
# unreadable or invalid mapping cannot corrupt the vendored bundle or the generated definitions.
# The renderer is private to this updater; there is no public generator command.
STAGING="$TMP/definitions"
vpx "$ROOT/scripts/egm/definitions.ts" --personas "$TMP/src/agents" \
  --assignments "$MAPPING" --reviewers "$REVIEWERS" --out "$STAGING"

for dir in skills agents resources docs assets; do
  rm -rf "$BUNDLE/$dir"
  cp -R "$TMP/src/$dir" "$BUNDLE/$dir"
done
for file in plugin.json README.md LICENSE; do
  cp "$TMP/src/$file" "$BUNDLE/$file"
done
rm -f "$BUNDLE"/skills/*/TEST.md "$BUNDLE"/skills/*/test_scenarios.yaml

# Publish the staged definitions. The updater owns only the generated EGM definition directories:
# every other definition under .agents/agents is left untouched, and no definition is deleted.
for staged in "$STAGING"/*/agent.md; do
  [ -f "$staged" ] || continue
  id="$(basename "$(dirname "$staged")")"
  mkdir -p "$DEFINITIONS/$id"
  cp "$staged" "$DEFINITIONS/$id/agent.md"
done
COUNT="$(find "$STAGING" -mindepth 2 -maxdepth 2 -name agent.md | wc -l | tr -d ' ')"

COMMIT="$(git -C "$TMP/src" rev-parse HEAD)"
PLUGIN_VERSION="$(sed -n 's/.*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$TMP/src/plugin.json" | head -n1)"
cat > "$BUNDLE/UPSTREAM.md" <<EOF
# Upstream

- Repository: $REPO
- Plugin version: $PLUGIN_VERSION
- Vendored: $(date -u +%Y-%m-%d)
- Source: upstream $REF at $COMMIT
- Commit: $COMMIT
- Update: scripts/egm/update-bundle.sh [ref]

The runtime tree (skills, agents, resources, docs, assets, plugin.json, README.md, LICENSE) is
upstream text. ADAPTER.md is a durable-agents file; the update script leaves it alone and regenerates
this file. The ten definitions at \`.agents/agents/egm-*/agent.md\` are regenerated from the persona
frontmatter in the same run.
EOF

# Write the byte manifest verify-egm compares against. ADAPTER.md and UPSTREAM.md are ours; every
# other bundled file is upstream text and must match its hash.
MANIFEST="$ROOT/scripts/egm/bundle-manifest.sha256"
if command -v sha256sum >/dev/null 2>&1; then
  HASH_TOOL="sha256sum"
else
  HASH_TOOL="shasum -a 256"
fi
{
  cd "$BUNDLE"
  find . -type f ! -name ADAPTER.md ! -name UPSTREAM.md -print0 |
    LC_ALL=C sort -z |
    while IFS= read -r -d '' file; do
      hash="$($HASH_TOOL "$file" | cut -d' ' -f1)"
      printf '%s  %s\n' "$hash" "${file#./}"
    done
} > "$MANIFEST"
echo "updated $BUNDLE to $COMMIT; regenerated $COUNT definitions, UPSTREAM.md and bundle-manifest.sha256"
