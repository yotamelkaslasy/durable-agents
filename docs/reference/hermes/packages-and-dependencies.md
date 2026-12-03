# HA packages and dependencies: pins, extras and the ship path

How Hermes Agent (HA) decides which Python and Node code it ships, how that code reaches a machine,
and which file owns which dependency fact. Checked against `109fd8161a` (origin/main, 2026-11-08).
Where a page and the code disagree the code is cited; the disagreements are collected at the end.

HA is a Python program with a Node/Electron front end, so most of its machinery is Python-only. This
page keeps the policy and the checks that transfer to a pnpm/TypeScript monorepo and marks the
Python tooling as a divergence rather than a gap.

## Headline

1. **A pin record is not a claim about what is installed, and HA pays for the difference.** `hermes pm
   doctor` re-hashes realized bytes and exits 1 (`pm/cli.py:451-513`); boot does one json compare
   (`website/docs/reference/package-management.md:26-34`); `pm repair` rebuilds a generation without
   touching pins (`pm/cli.py:884-891`). DA's `pnpm verify` (`da:package.json:29`) proves code and
   resolution, never installed bytes.
2. **DA's five-package pin has no single home.** 17 declarations across 13 manifests spell
   `"@earendil-works/…": "1.5.0"` literally, 2 use `catalog:`, and only 2 of the 5 packages are in the
   catalog (`da:pnpm-workspace.yaml:55-69`). HA puts every tool version in `pm/lock.json` and makes
   every other file a reader of it (`package.json:7`, `setup-hermes.sh:91-107`,
   `scripts/build/node-deps.mjs:35-40`).
3. **The written pin policy is not the executed one, on both sides.** `pyproject.toml:20-23` says
   "every direct dep is exact-pinned to ==X.Y.Z (no ranges)"; measured, 29 of 45 core deps are `==`, 15
   are `>=floor,<next` and one is a git SHA (`pyproject.toml:104,132,143-170`). HA's `AGENTS.md:124`
   and `pm/AGENTS.md:7-12` mandate the opposite rule. `da:README.md:47` makes the same overclaim
   ("Declared pins are the contract") over 17 distinct `^` ranges.

## 1. One ledger, many readers

HA names seven artefact roles, and the reference page carries them as a table rather than a
directory tour (`website/docs/reference/package-management.md:14-24`):

| File | Role |
| --- | --- |
| `pm/lock.json` | Exact managed-tool versions, target-specific URLs, SHA-256 per target |
| `pm/pyproject.toml` + `pm/uv.lock` | PM's own Python requirements and resolution |
| `pyproject.toml` + `uv.lock` | The product's requirements, extras, markers, committed resolution |
| Tool-store `facts.json` | Installed entries, identities, exports, realized-file digests |
| Per-install `facts.json` | Selected environment, input stamp, enabled extras |
| `install-stamp.json` | Build provenance and the declared distribution/update owner |

The ledger is the only place a version exists. `pm/lock.json` holds `schema: 1` and 21 packages
(`bws`, `chromium`, `cua-driver`, `ffmpeg`, `gh`, `git`, `iron-proxy`, the llama.cpp family), each
as `artifacts: {<target>: {url, sha256}}`. Everything else reads it: the npm-side preinstall parses
`packages.pnpm.version` out of it (`package.json:7`), `setup-hermes.sh` parses
`url`/`sha256`/`version` with `awk` and refuses when a target has no artifact
(`setup-hermes.sh:91-135`), and the Node dependency provider reads the same pin before it installs
(`scripts/build/node-deps.mjs:35-40`).

The second half of the contract is the anti-claim: "a lockfile entry does not prove that a package
is installed" (`website/docs/reference/package-management.md:26`). Three levels of proof, by cost:

| Level | Check | Cost |
| --- | --- | --- |
| Boot | recorded identity vs lock, json compare | O(1) per package |
| `pm doctor` | identity, entry shape, then re-hash realized bytes | O(bytes), explicit |
| `pm install` / `pm repair` | re-fetch or rebuild a generation | network / build |

Doctor's failure path is specific: a legacy fact with no identity is reported as *not installed* and
forces one reinstall (`pm/cli.py:471-477`), a digest mismatch prints `realized bytes do not match
recorded digest` and increments the failure count (`pm/cli.py:495-500`), and the exit is `1 if bad
else 0` (`pm/cli.py:513`). Optional and internal packages print `?` and do not fail the run
(`pm/cli.py:468-470`) — the same soft/hard split the tool store uses for missing downloads.

Downloads are where the digest is enforced. `pm/downloader.py` pins `sha256` from the lock, resumes
only when the recorded length, validator and optional hash still match (`pm/downloader.py:497-505`),
and raises on mismatch naming pinned vs actual (`pm/downloader.py:733-742`). Two named exceptions:
local model files are deliberately unhased because a catalog size can lag an upstream re-upload
(`pm/downloader.py:1-10`), and `artifact_mirror.py` publishes reviewed binaries at a content address
so the fallback URL is the hash itself (`pm/artifact_mirror.py:17-25`,
`pm/artifact-mirror.json:1-4`).

**Our state:** DA has no binary ledger because it ships no binaries: the only native artefact is
`node-pty@1.2.0-beta.18`, an npm package the lockfile already hashes
(`da:packages/host-terminal/package.json:19`, accepted as D1 in `da:pnpm-workspace.yaml:18-21`). The
"one ledger, many readers" idea does exist, for Pi: `da:AGENTS.md:13` names the five packages and
`1.5.0`, and `da:pnpm-workspace.yaml:62-69` repeats two of them as `catalog:` entries while 13
manifests repeat the literal version in those 17 declarations. No file is the reader of another.
There is no verb that inspects an installed tree; `pnpm install --frozen-lockfile` plus the store's
content addressing is the whole guarantee, and `da:scripts/check-workspace-constraints.ts:1-12`
checks manifest shape (private members, shared version, `workspace:*`, semver/`catalog:`/`npm:`
form), not bytes.

## 2. Extras: core, `[all]`, opt-in, lazy

HA's split is a written policy with a date, not a taxonomy. `[all]` holds "only extras that
genuinely CAN'T be prepared on demand by PM — things every session can use, things needed before the
agent loop is alive, and skill deps that dev environments need"; anything an opt-in backend needs
"MUST live exclusively in opt-in extras and resolve at first use — otherwise one quarantined PyPI
release breaks every fresh install" (`pyproject.toml:530-547`). The stated trigger was `matrix` →
`python-olm`, which has Linux-only wheels (`pyproject.toml:541-546`).

Three mechanisms keep that policy true:

- **A lazy extra is identified by an import, not a name.** `ANCHORS` maps every extra to the module
  that proves it is installed (`pm/extras.py:17-72`), so availability is one `find_spec` on the hot
  path and `ensure_import` is a no-op when the anchor imports (`pm/extras.py:187-200`). The docstring
  states the division: "sync_venv([extra]) makes an extra true; pm owns HOW" (`pm/extras.py:1-6`).
- **Platform support has one authority.** `[tool.hermes.extras-platforms]` maps extra → PEP 508 marker
  (`pyproject.toml:617-646`), and `pm.extras.extra_supported` consults it so a gated extra is refused
  with a message naming the gate instead of resolving to an empty set (`pm/extras.py:127-161`). An
  already-installed extra beats the table. A malformed marker is treated as ungated and left to the
  resolver — the one deliberate fail-open in the path.
- **Opt-in extras are excluded from the bundle by name.** `opt-in-extras = ["kittentts"]` and the
  bundle build passes `--no-extra` for each entry, so the closure never ships
  (`pyproject.toml:597-602`).

The lazy gate itself fails closed. `lazy_installs_allowed()` reads `security.allow_lazy_installs`,
and a config that cannot be read counts as **denied** unless `hermes_cli.config` is genuinely
absent: "a broken security policy must not grant permission to acquire dependencies"
(`pm/install.py:168-197`). The refusal names the setting and the explicit command
(`pm/install.py:216-225`) and is recorded as a receipt refusal (`pm/install.py:224`).

**Our state:** absent, and correctly so: DA never acquires code at runtime. There is no extras
table, no `ensure_import`, no platform-gate table and no lazy setting; `da:AGENTS.md:17` makes any
new runtime dependency an explicit user decision, and the whole third-party surface is `typebox`
1.4.4, `ws`, `yaml` 2.9.1, `node-pty` and UI libraries declared in the leaf manifests. The one
transferable rule is the fail-closed one: a damaged policy record must not become permission, which
DA already states as "misconfiguration fails loudly at open" (`da:AGENTS.md:26`).

## 3. The shipped default is a frozen list

A bundle is built with `uv sync --all-extras` minus the opt-in extras, but which extras resolve
differs per platform, so the install records the **exact** list that installed
(`pm/features.py:1-15`):

- lazy installs off → the feature list is frozen to `enabled-features.json`; `pm sync` never deviates
  from it and never installs a plugin dependency;
- lazy installs on → the file is the baseline and requested extras union on top.

Two failure modes are named. A failed inventory must not become an empty feature list
(`FeatureProbeError`, `pm/features.py:24-27`), and a build that records a *selection* must record
the list it built, not an anchor inventory, because an inventory "misses meta extras such as `all`
and claims extras whose anchors other packages happen to provide" (`pm/build_env.py:10-24`).

Selection at boot is a second refusal point. `ACTIVATION_INPUTS` is exactly `uv.lock`,
`pyproject.toml`, `setup.py`, `pm/lock.json` (`pm/environments.py:111`); when the stamp is missing
or stale the launcher syncs and restarts on the managed interpreter
(`website/docs/reference/package-management.md:28-34`). With nothing committed, PM's store
interpreter raises `NoCommittedEnvironment` rather than inheriting `PYTHONPATH` — "PM's store Python
boots with none, so for it there is nothing to keep" (`pm/environments.py:446-461`).

**Our state:** the frozen-resolution half exists at the pnpm layer: `pnpm-lock.yaml` is committed
and CI runs a frozen `vp install` (`da:.github/workflows/ci.yml:75`, called "frozen" in
`da:.github/workflows/renovate.yml:68`), and `da:package.json:38-48` pins the package manager so
the lock is read by the same resolver that wrote it. The two named failure modes do not: there is no
feature list to probe, and no install-time stamp that can go stale, because DA has nothing to sync
at boot. Nothing in DA corresponds to `ACTIVATION_INPUTS` (`da:pm` does not exist; the grep is `grep
-rn "ACTIVATION_INPUTS\|enabled-features" .` → no hits).

## 4. Verbs: check, repair, decline, receipt

The command surface is split by blast radius
(`website/docs/reference/package-management.md:597-621`, parser in `pm/cli.py:979-1056`):

| Verb | Contract | Refuses when |
| --- | --- | --- |
| `pm doctor` | read-only identity + digest check; `--repair` also drops corrupt uv cache entries | any required package fails |
| `pm repair` | rebuild the recorded generation, validate, select; pins/features/plugins unchanged | the record or saved lock is unreadable — no reduced set |
| `pm install [names]` | bare install = tools + Python + `[all]`; naming a declined package undoes the decline | a named package is not in the lock |
| `pm install --without NAME` | records the negative choice beside the dependency facts | an extra inside `[all]` |
| `pm status` | latest sync/update receipt as JSON | — (reports that no receipt exists) |
| `pm gc` | unselected, unleased generations and orphaned install state | keeps any generation a live reader leases |

The negative choice is a record, not a flag: `declined-extras.json` is read on every carried
selection and "only an explicit request (`--extra NAME`) opts back in" (`pm/extras.py:279-310`). A
damaged record raises instead of reading as "nothing declined", because that "would re-add what the
user removed" (`pm/extras.py:298-300`). Repair is deliberately blind to configuration: it "replays
the selected generation's saved workspace and lock without parsing plugin configuration", and an
unreadable record "fails without selecting a reduced dependency set"
(`website/docs/reference/package-management.md:719-721`).

**Our state:** DA has one verb family and it is about data, not dependencies: `pnpm verify`
(`da:package.json:29`), `pnpm sessions inspect|salvage|repair` (`da:README.md:120-130`), `pnpm
reset`. Dependency work is `vp install` (`da:AGENTS.md:55`) and nothing else; `knip` catches unused
and unlisted dependencies with `catalog: "error"` (`da:knip.json:17-24`), which is a *manifest*
check. There is no check of an installed tree, no repair path (the answer is to delete
`node_modules`), and no receipt that a dependency step happened.

## 5. Where the age gate sits

Two gates, one idea: a package must be old enough to have been looked at before it can enter a lock.

| Layer | Setting | Value | Enforced at |
| --- | --- | --- | --- |
| Python | `[tool.uv] exclude-newer` (`pyproject.toml:698`) | 3 days | `hermes pm lock` and CI's lock check |
| JavaScript | `minimumReleaseAge` (`pnpm-workspace.yaml:29`) | 20160 min = 14 days | lockfile resolution |

The Python gate is stripped from everything PM generates, so a mirror that publishes no upload times
cannot break an install (`pyproject.toml:690-696`, `pm/workspace.py:184-194` names the function
`_without_release_age`). The one exemption class is CA trust stores: `exclude-newer-package = {
certifi = false }`, because "a release that revokes or distrusts a compromised CA must reach the
lock the day it ships" (`pyproject.toml:697-699`).

The JavaScript gate has a stricter escape shape: one exact `- name@version  # why` line, never a
bare name or glob, and `hermes pm update --pnpm` names the blocked picks and later drops an entry
once the lockfile no longer holds that version
(`website/docs/reference/package-management.md:690-700`). Naming them needs a workaround worth
reading: pnpm reports a too-young pick without naming it, so PM re-runs a saving update on a scratch
copy of the workspace inputs and parses the violations out (`pm/pnpm_release_age.py:1-12`).

**Our state:** DA has the escape list and not the gate. `da:pnpm-workspace.yaml:5-8` sets
`minimumReleaseAge: 0` with a written rationale — the reviewed lock is the install artefact, and
"Renovate carries the 3-day quarantine for updates" (`da:renovate.json:7`) — and then keeps 30 exact
`minimumReleaseAgeExclude` entries with reasons (`da:pnpm-workspace.yaml:22-53`), which cannot take
effect while the gate is 0. The rationale's blocker is testable rather than argued: every `1.5.0`
pin that motivated it is already in the exclusion list, so raising the gate is a resolution-only
change.

## 6. Overrides and build scripts: the reviewed exception list

Python overrides carry a reason *and* a removal condition, and say so in the file:

- `pynacl>=1.6,<1.7` — "remove this when we update discord.py" (`pyproject.toml:655-659`);
- `cryptography==50.0.2` — a vendor cap, "keep this exact version equal to the direct dependency",
  because "uv overrides replace that requirement too" (`pyproject.toml:660-669`);
- `Pillow==13.0.0` — an advisory set, with the note that "plugin workspaces inherit [tool.uv]"
  (`pyproject.toml:670-679`);
- `spacy-curated-transformers; sys_platform == 'never'` — removes a package nothing imports
  (`pyproject.toml:680-686`).

The lock also narrows its own Python coverage: `environments = ["python_version >= '3.14'"]`,
because 3.11 is "an install bridge for pre-PM updaters, never a runtime" (`pyproject.toml:649-653`).

On the Node side HA reviews build scripts instead of overriding versions: `allowBuilds` names each
package whose postinstall may run, keyed by name or `name@version`, and `strictDepBuilds: true`
makes an unreviewed build script "fail the install instead of being skipped"
(`pnpm-workspace.yaml:24-25, 59-72`). `sideEffectsCache: false` keeps in-place patching out of the
shared store (`pnpm-workspace.yaml:20-22`).

**Our state:** DA has four reviewed postinstalls with reasons and one override
(`da:pnpm-workspace.yaml:9-21, 70-71`), and no `strictDepBuilds` — `grep strictDepBuilds` over
`da:pnpm-workspace.yaml`, `da:package.json` and `da:.npmrc` returns nothing, so today nothing fails
an unreviewed build script; pnpm's skip-on-unknown-script default was not exercised. HA's
per-override removal-condition discipline does **not** hold on its own JavaScript side: its 18
overrides carry no reasons (`pnpm-workspace.yaml:38-57`), so it is a Python-file habit, not an HA
rule.

## 7. Node workspaces: one installer, one refusal

Three files, three jobs, and each job is stated as a refusal:

- **`package.json` refuses the wrong package manager.** The `preinstall` script reads
  `packages.pnpm.version` from `pm/lock.json` and exits 1 unless the npm user agent is exactly
  `pnpm/<pin>`, printing `source ./activate`; if the lock cannot be read it says "pm/lock.json pins no
  pnpm" instead of guessing (`package.json:7`). `engines.npm` is a sentence, not a range, so
  `engine-strict` turns npm into a refusal (`package.json:43-47`).
- **`.npmrc` keeps npm from resolving this tree at all.** `engine-strict=true`, with the comment
  explaining that `npx`, `npm exec` and `npm run` do not check it — that is why the root file covers
  checkouts without a `package.json` (`.npmrc:1-9`).
- **`pnpm-workspace.yaml` owns resolution.** `engineStrict: true`, `pmOnFail: ignore` (a failed
  postinstall must not fail an install that pm already validated), `verifyDepsBeforeRun: false`
  ("`pnpm run` never installs: installs belong to `scripts/build/node-deps.mjs`"), and the age gate
  and override list above (`pnpm-workspace.yaml:8-36`).

The installer is one script on purpose: `scripts/build/node-deps.mjs` resolves pnpm from `PATH` or
`npm_execpath`, compares it to the `pm/lock.json` pin, and performs the one locked workspace union
(`scripts/build/node-deps.mjs:1-40`). The build architecture doc states the same boundary one level
up: dependency providers "retain their package managers and locks", product builders "do not install
missing dependencies or download inputs"
(`website/docs/developer-guide/shared-bundle-builds.md:8-32`).

**Our state:** DA delegates the version to pnpm and gets a download instead of a refusal:
`da:package.json:38-44` declares `devEngines.packageManager` `pnpm@12.18.0` with `onFail:
"download"`, and `packageManager: "pnpm@12.18.0"` (`da:package.json:48`). There is no `.npmrc` (`ls
-a` at the repo root: absent) and no preinstall guard, so npm and `npx` are not refused. The pin is
also not single-valued: `da:README.md:52` and `da:README.md:77` say pnpm 12.16.1, while the manifest
says 12.18.0 — the exact drift a reader-of-one-ledger design prevents.

## 8. Catalogs, and what owns which file

HA ships three curated directories, each with a different admission rule, and none of them is a
discovery path:

| Directory | Entries at this pin | Admission contract |
| --- | --- | --- |
| `optional-skills/` | 141 `SKILL.md` in 22 categories | not copied to `~/.hermes/skills` at setup; installed by copy (`optional-skills/DESCRIPTION.md:1-20`) |
| `optional-mcps/` | 66 `manifest.yaml` | "presence in this directory = approval. Merged via PR review" (`optional-mcps/context7/manifest.yaml:1-6`) |
| `plugin-catalog/` | 1,204 `*.yaml` | 40-hex commit SHA, no self-updating code, SHA bumps are new PRs (`plugin-catalog/README.md:15-27`) |

The catalog pin is the trust model verbatim: "Installs clone the repository and check out exactly
that commit"; branches, tags and short SHAs are rejected by the loader; "the exact SHA pin *is* the
trust model; a self-updater lets an installed copy move to a commit nobody reviewed"
(`plugin-catalog/README.md:17-27`). An entry is five lines of identity plus a capabilities block
(`plugin-catalog/accent-picker.yaml:1-5`), and "declared capabilities must match reality" is
enforced at admission (`plugin-catalog/README.md:39-45`). The manifest, loader and capability scopes
are the plugins page's subject; here only the distribution rule matters.

The file-owner map is documentation HA maintains as a contract, twice: one table for the dependency
artefacts (`website/docs/reference/package-management.md:14-24`, quoted in §1) and one for the build
layers (`website/docs/developer-guide/shared-bundle-builds.md:8-32`). The strongest instance is a
manifest with teeth: `update-startup-files` lists the files an update compiles and re-compiles, and
"every file listed here must exist; an update to a tree that lacks one is refused"
(`pyproject.toml:604-615`). A rename that forgets the list breaks updates loudly instead of shipping
a half-built tree.

**Our state:** none of the three catalogs exists and there is nothing to install: DA ships no
`skills/` or `optional-skills/` directory (the tree is `apps/`, `packages/`, `scripts/`, `docs/`),
and skills come from three local roots at runtime
(`da:packages/host-skills/src/discovery.ts:10-52`). The owner map exists but is not shaped as one:
`da:README.md:47-70` is a stack table whose prose already overclaims, and
`da:docs/architecture.md:127-204` owns dependency *direction* between packages — neither says which
of `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml` or `renovate.json` owns which fact, which
is how the pnpm drift above survived.

## Candidates

Ranked by (severity × frequency) ÷ effort. Each title names the DA change, not the HA mechanism.

| id | title | effort | risk | verdict |
| --- | --- | --- | --- | --- |
| PKG-01 | One home for the five Pi pins | S | low | Adopt |
| PKG-02 | Refuse the wrong package manager | S | low | Adopt |
| PKG-03 | Turn the age gate on and let the list carry it | M | medium | Improve |
| PKG-04 | A dependency file-owner table | S | low | Adopt |
| PKG-05 | `strictDepBuilds: true` | S | low | Adopt |
| PKG-06 | A dependency-integrity verb | M | medium | Decide |
| PKG-07 | Extras with a lazy-install path | — | — | Diverge |
| PKG-08 | Catalogued third-party artifacts | — | — | Diverge |

**PKG-01 — One home for the five Pi pins.** *Difference:* 17 literal `1.5.0` declarations and a
catalog that carries 2 of the 5 packages become 5 `catalog:` entries plus a guard test, so a bump is
one line and a missed reader fails a test. *Evidence:* HA keeps 21 tool pins in `pm/lock.json` and
makes every other file a reader of it (`package.json:7`, `setup-hermes.sh:91-107`,
`scripts/build/node-deps.mjs:35-40`); DA has 17 literal sites, 2 `catalog:` sites, and only `pi-ai`
and `pi-codemode` in the catalog (`da:pnpm-workspace.yaml:55-69`). *DA files:*
`pnpm-workspace.yaml`, the 13 manifests, `scripts/check-workspace-constraints.ts` and its
test. *Effort* S. *Risk* low — `knip` already errors on a `catalog:` entry with no user
(`da:knip.json:24`), so the move is mechanical.

**PKG-02 — Refuse the wrong package manager.** *Difference:* `onFail: "download"` becomes a refusal
that names the pinned version and the file holding it, and the 12.16.1/12.18.0 drift becomes
impossible. *Evidence:* HA's preinstall exits 1 unless the user agent is exactly `pnpm/<pm/lock.json
pin>`, and its `engines.npm` is a sentence that `engine-strict` turns into a refusal
(`package.json:7,43-47`, `.npmrc:1-9`); DA declares `pnpm@12.18.0` (`da:package.json:38-48`) while
`da:README.md:52,77` say 12.16.1, and there is no `.npmrc`. *DA files:* `package.json`, a new
`.npmrc`, `da:README.md:47-77`, one guard test. *Effort* S. *Risk* low, but it removes the
auto-download convenience: worth a one-line decision on `download` vs `error`.

**PKG-03 — Turn the age gate on and let the list carry it.** *Difference:* `minimumReleaseAge: 0`
becomes a positive value; the 30 exact escapes stay and a check names the picks a resolution blocks.
*Evidence:* HA runs 14 days at resolution with one exact `name@version  # why` escape, and
`pm/pnpm_release_age.py:1-12` works around pnpm's unnamed-violations report to list them; DA has the
gate off and the escape list already populated (`da:pnpm-workspace.yaml:5-8,22-53`). *DA files:*
`pnpm-workspace.yaml`, a `scripts/` check, the named deviation in `da:docs/architecture.md`.
*Effort* M — the whole tree must resolve under the gate once. *Risk* medium: it can block an urgent
bump, which is exactly the decision to record.

**PKG-04 — A dependency file-owner table.** *Difference:* one table saying which file owns which
dependency fact, and which file owns each pin, so a drift has somewhere to be caught. *Evidence:* HA
maintains the role table as a contract (`website/docs/reference/package-management.md:14-24`,
`website/docs/developer-guide/shared-bundle-builds.md:8-32`) and gives one manifest teeth — an
update is refused when a listed startup file is missing (`pyproject.toml:604-615`); DA has a stack
table that already overclaims (`da:README.md:47-70`) and an architecture page that owns dependency
*direction*, not dependency *records* (`da:docs/architecture.md:127-204`). *DA files:*
`da:README.md`, `da:docs/architecture.md`, the tier row in `da:docs/AGENTS.md`. *Effort* S. *Risk*
low.

**PKG-05 — `strictDepBuilds: true`.** *Difference:* an unreviewed postinstall fails the install
instead of being skipped with a warning; the four reviewed entries stay. *Evidence:* HA pairs
`allowBuilds` with `strictDepBuilds: true` for exactly that reason
(`pnpm-workspace.yaml:24-25,59-72`); DA has the reviewed list and not the switch
(`da:pnpm-workspace.yaml:9-21`; grep for `strictDepBuilds` in `da:pnpm-workspace.yaml`,
`da:package.json`, `.npmrc`: absent). *DA files:* `pnpm-workspace.yaml`. *Effort* S. *Risk* low —
the next `vp install` that adds a build script fails once, loudly.

**PKG-06 — A dependency-integrity verb.** *Difference:* a check that inspects the installed tree and
exits non-zero, separate from the expensive repair. *Evidence:* HA splits boot (json compare), `pm
doctor` (re-hash, exit 1) and `pm repair` (new generation, pins untouched)
(`pm/cli.py:451-513,884-891`; `website/docs/reference/package-management.md:26-34`); DA's `pnpm verify`
(`da:package.json:29`) and `check-workspace-constraints.ts` never read an installed file. *DA
files:* `package.json`, a new `scripts/verify-deps.ts`, `da:README.md`. *Effort* M. *Risk* medium —
pnpm's store already verifies on write, so the value is unproven (see Open questions 1). *Question:*
does this earn its upkeep over `pnpm install`?

**PKG-07 — Extras with a lazy-install path.** *Difference:* a core/`[all]`/opt-in/lazy split with a
fail-closed gate. *Evidence:* `pyproject.toml:530-547,597-602`, `pm/extras.py:17-72,147-200`,
`pm/install.py:168-197`; DA never acquires code at runtime (`da:AGENTS.md:17`) and has no extras, no
anchor table and no lazy setting. *DA files:* none — record only, so a later session does not port
`pm`. *Verdict* Diverge.

**PKG-08 — Catalogued third-party artifacts.** *Difference:* curated directories with per-directory
admission rules and SHA pins. *Evidence:* `optional-skills/DESCRIPTION.md:1-20`,
`optional-mcps/context7/manifest.yaml:1-6`, `plugin-catalog/README.md:15-27`; DA ships no skills or
plugins and has no loader (`da:docs/architecture.md:309-312`). *DA files:* none. *Verdict* Diverge —
the SHA-pin rule is a plugin-market answer to a distribution problem DA does not have.

The three that pay first are PKG-01, PKG-02 and PKG-04: PKG-01 because a 1.5.0 bump today touches 13
manifests and can miss one while the catalog disagrees; PKG-02 because the drift is already in the
tree and the fix is two files plus a five-line `.npmrc`; PKG-04 because both are missing-owner
symptoms, and HA's role tables plus `update-startup-files` are the shape to copy rather than the
content.

## Landed since pass 1

No pass-1 page existed for this scope — the tier gains `packages-and-dependencies.md` in pass 2 — so
there are no pass-1 candidates to mark landed, and no id was inherited. The two adjacent
capabilities that did land elsewhere in DA are the `pnpm` workspace constraints check
(`da:scripts/check-workspace-constraints.ts`, in `da:package.json:25,29`) and the single toolchain
group in `da:renovate.json:25-29`; both are cited above as the DA side of a candidate rather than as
this page's result.

## Rejected

- **Exact `==` pins for every direct dependency.** HA's own file does not do it: 29 of 45 core deps
  are `==`, 15 are ranges, one is a git SHA (`pyproject.toml:104,132,143-170`). DA's `^` ranges for UI
  libraries plus `catalog:` plus the 1.5.0 Pi pins already express the same intent with Renovate as
  the mover; copying the `==` habit would fight `knip`'s `catalog: "error"` and the toolchain group.
- **A per-override removal-condition register.** HA's Python overrides have it
  (`pyproject.toml:655-686`), its 18 JavaScript overrides do not (`pnpm-workspace.yaml:38-57`), so it is
  a Python-file habit rather than a rule DA can inherit at one override.
- **A JSON tool-pin table (`pm/lock.json` shape) for Node artefacts.** DA has one native package
  (`node-pty`) and the lockfile already carries its integrity; a second table would duplicate the lock.
- **`verifyDepsBeforeRun: true`.** HA turns it off deliberately (`pnpm-workspace.yaml:17-18`) because
  installs belong to one script; DA's equivalent is `vp install` in `da:AGENTS.md:55` and `vp config`
  in `da:package.json:30`, so the setting would only add a second install path.

## Open questions

1. Does pnpm's content-addressed store make PKG-06 redundant? `pnpm install --frozen-lockfile` verifies
   integrity on write, not on read; the open question is whether a *later* corruption (a truncated file
   under `node_modules`) is worth a verb, or whether `pnpm install` is the cheaper repair.
2. Where should the age-gate value live after PKG-03 — 3 days to match `da:renovate.json:7`, or the 14
   HA uses for JavaScript? HA itself runs two values (`pyproject.toml:698` = 3 days,
   `pnpm-workspace.yaml:29` = 14 days) while its reference page calls them "the same rule"
   (`website/docs/reference/package-management.md:688-690`).
3. Is PKG-01 worth a guard test that fails on a literal `1.5.0`, or does the catalog alone suffice? The
   literal form is what 13 manifests use today, so a rule without a test will drift again.

## Where HA's docs and code disagree

Measured at `109fd8161a`; each line is code against page.

| Claim | Page | Code |
| --- | --- | --- |
| "Every direct dep is exact-pinned to `==X.Y.Z` (no ranges)" | `pyproject.toml:20-23` (its own header) | 29 exact, 15 ranges, 1 git SHA (`pyproject.toml:104,132,143-170`) |
| "All dependencies carry upper bounds" | `AGENTS.md:124`, `pm/AGENTS.md:7-12` | true for the 15 ranges; the 29 `==` pins are the other rule; the header comment contradicts both |
| The Python and JavaScript age gates are "the same rule" | `website/docs/reference/package-management.md:688-690` | 3 days (`pyproject.toml:698`) vs 14 days (`pnpm-workspace.yaml:29`) |
| The cutoff is dropped by `pm/workspace.py::_trust_core_lock` | `pyproject.toml:690-694` | no such symbol; the function is `_without_release_age` (`pm/workspace.py:184-194`) |
| Explicit installs repair managed entries "including requests with `--force`" | `website/docs/reference/package-management.md:240` | no `--force` flag exists on `pm install` (`pm/cli.py:989-1008`) |
| `which-file-does-what.md` maps the agent's files | `website/docs/user-guide/which-file-does-what.md:13-20` | correct, but it owns `SOUL.md`/`USER.md`/`MEMORY.md`/`AGENTS.md`, not dependency files; it is not evidence for a package-owner map |

`website/docs/developer-guide/pm-audit-status.md:1-12` is the model for the rest: it says of itself
that it is "a historical audit record, not a current-head release status page", which is why no
claim above rests on it.

## Sources

| File | Lines that matter |
| --- | --- |
| `pyproject.toml` | 19-23 pin header; 104-170 core ranges and the git pin; 224-413 extras; 530-547 `[all]` policy; 597-615 opt-in extras, `update-startup-files`; 617-646 platform gates; 647-699 `[tool.uv]`, overrides, `exclude-newer` |
| `pm/lock.json` | whole file (schema 1, 21 tool pins, per-target url + sha256) |
| `pm/extras.py` | 1-72 anchors; 127-161 platform gate; 187-200 `ensure_import`; 279-310 declined extras |
| `pm/features.py` | 1-57 frozen feature list, `enabled-features.json`, `FeatureProbeError` |
| `pm/build_env.py` | 10-24 recording a built selection |
| `pm/environments.py` | 111 `ACTIVATION_INPUTS`; 446-461 `NoCommittedEnvironment` |
| `pm/install.py` | 168-197 lazy gate fails closed; 216-225 refusal |
| `pm/cli.py` | 451-513 doctor; 884-891 repair; 979-1056 verb table |
| `pm/downloader.py` | 1-10 digest policy; 497-505 resume validity; 733-742 mismatch |
| `pm/artifact_mirror.py`, `pm/artifact-mirror.json` | 17-35 content-addressed fallback; 1-4 origin and prefix |
| `pm/pnpm_release_age.py` | 1-12 naming blocked picks |
| `pm/workspace.py` | 166-194 stripping `exclude-newer` from generated workspaces |
| `package.json` | 7 preinstall refusal; 43-47 engines; 32-42 devDependencies |
| `.npmrc` | 1-9 `engine-strict` and the npx hole |
| `pnpm-workspace.yaml` | 8-36 engine/install/age gates; 38-57 overrides; 59-72 allowBuilds |
| `scripts/build/node-deps.mjs` | 1-40 one installer, pnpm pin read |
| `setup-hermes.sh` | 1-14 no pip fallback; 91-135 pinned uv staging and sha check |
| `optional-skills/DESCRIPTION.md` | 1-20 the optional tier and its install verbs |
| `optional-mcps/context7/manifest.yaml` | 1-12 manifest_version, presence-as-approval, transport/auth |
| `plugin-catalog/README.md` | 15-27 SHA pin rules; 39-45 capabilities must match |
| `plugin-catalog/accent-picker.yaml` | 1-5 entry shape |
| `website/docs/reference/package-management.md` | 14-24 file roles; 26-34 boot vs doctor; 597-621 verb table; 675-700 age gate and mirrors; 715-725 diagnostics |
| `website/docs/reference/optional-skills-catalog.md` | 1-25 the catalog's install-by-copy contract |
| `website/docs/developer-guide/shared-bundle-builds.md` | 8-32 providers/products/distributions |
| `website/docs/developer-guide/pm-audit-status.md` | 1-12 self-declared historical record |
| `website/docs/user-guide/which-file-does-what.md` | 1-22 read in full; owns context files, not dependencies |
| `AGENTS.md`, `pm/AGENTS.md` | `AGENTS.md:124-126`; `pm/AGENTS.md:5-34` pinning and age policy |
| `da:package.json` | 29 verify chain; 38-48 package manager |
| `da:pnpm-workspace.yaml` | 5-8 age gate; 9-21 reviewed postinstalls; 22-53 escapes; 55-69 catalog; 70-79 overrides and peer rules |
| `da:renovate.json` | 7 three-day quarantine; 21-24 Pi pins disabled; 25-29 toolchain group |
| `da:README.md` | 47-70 stack table; 74-77 requirements |
| `da:docs/architecture.md` | 127-204 dependency direction; 309-312 named deviations |
| `da:AGENTS.md` | 13 Pi pin; 17 dependency decision; 55 `vp install` |
| `da:scripts/check-workspace-constraints.ts` | 1-12 the invariants it checks |
| `da:knip.json` | 17-24 rules, `catalog: "error"` |
| `da:.github/workflows/ci.yml`, `renovate.yml` | `ci.yml:75,113,145` frozen `vp install`; `renovate.yml:68` the frozen-install failure note |
| `da:packages/host-skills/src/discovery.ts` | 10-52 the three local roots |
| `da:packages/host-terminal/package.json` | 19 `node-pty` 1.2.0-beta.18 |
