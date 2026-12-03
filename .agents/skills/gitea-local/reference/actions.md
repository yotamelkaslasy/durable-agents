# Gitea Actions on this workstation

Gitea Actions is the built-in CI/CD of Gitea. Jobs are executed by the separate
`gitea/runner` process, which here runs as one rootless Podman container on the host's
Podman socket. This file records what is specific to this instance; Gitea's docs remain
the general reference (<https://docs.gitea.com/usage/actions/overview/>).

## Architecture as deployed

```text
push / PR / dispatch
        │
        ▼
Gitea 28.1.0  ──polls──▶  gitea-runner_runner_1 (gitea/runner:5, v5.1.0)
 http://gitea.example.com/          │
                                              │ Docker API over rootless Podman socket
                                              ▼
                        per-job container (docker.gitea.com/runner-images:ubuntu-*)
                        + per-job Podman network
```

- Runner name: `example-runner`, instance-wide (all repositories).
- Labels → image mapping (from `stacks/gitea-runner/config.yaml`):
  - `ubuntu-latest` → `docker.gitea.com/runner-images:ubuntu-latest`
  - `ubuntu-24.04` → `docker.gitea.com/runner-images:ubuntu-24.04`
  - `ubuntu-22.04` → `docker.gitea.com/runner-images:ubuntu-22.04`
- Capacity: 3 concurrent jobs (deliberate: this repo's `ci.yml` has check/test/build).
- Cache server: `http://192.0.2.10:8088` (host LAN IP, published by the runner
  stack). Job containers cannot resolve `localhost` or the runner container name.
- Job logs kept locally under `/mnt/wdp4tb/podman-data/gitea-runner/data/logs/job`
  (retention 168h, max 100MB) so failures survive a Gitea outage.
- `podman` is **not** a supported runner backend upstream; v5.1.0 is required here
  because it fixed action copying on rootless Podman (gitea/runner#1294).

## Workflow files

- Location: `.github/workflows/*.yml` (and `.github/workflows/` is also read by default;
  `WORKFLOW_DIRS` is not overridden on this instance).
- `on:` supports `push`, `pull_request`, `workflow_dispatch`, `schedule` (including
  `@daily` etc.), `release`, and the usual GitHub-compatible events.
- `runs-on` must be one of the runner's labels: `ubuntu-latest`, `ubuntu-24.04`,
  `ubuntu-22.04`. Arrays of labels and string expressions are supported.
- `uses:` accepts:
  - `builtin:checkout` — built into the runner; no download, no Node needed. Accepts
    the `actions/checkout` inputs `repository`, `ref`, `token`, `path`, `fetch-depth`
    and fails on any other input.
  - `self:owner/repo@ref` / `self:owner/repo/.github/workflows/file.yml@ref` — this Gitea
    instance.
  - `$/...` — the workflow's own repository at its commit (no checkout needed).
  - absolute URLs, e.g. `https://gitea.com/actions/checkout@v4`.
  - bare `actions/...` references are downloaded from `https://github.com` (this
    instance has no `DEFAULT_ACTIONS_URL` override).
- Unsupported/limited: `jobs.<id>.environment` is ignored; problem matchers and error
  annotations are ignored; service steps and pre/post steps do not get their own log
  section; GitHub-only permission scopes (`statuses`, `checks`, `deployments`,
  `id-token`, `security-events`, `pages`) are not supported.

## The job token (`GITEA_TOKEN`)

Every job gets a token available in expressions as `${{ secrets.GITEA_TOKEN }}`. Use it
for Git-over-HTTP operations and Gitea API calls inside workflows:

```yaml
- name: Read open issues through the API
  env:
    GITEA_TOKEN: ${{ secrets.GITEA_TOKEN }}
  run: |
    curl -fsS -H "Authorization: token $GITEA_TOKEN" \
      "http://gitea.example.com/api/v1/repos/${GITHUB_REPOSITORY}/issues?state=open"
```

Permissions follow GitHub Actions semantics, in precedence order:

1. `jobs.<job_id>.permissions`
2. top-level `permissions`
3. owner/repository defaults

The result is clamped by the configured maximum. The defaults on this instance are
permissive (write for most scopes); restricted mode is available under
**Settings → Actions → General** for the user/org/repo. Supported scopes: `contents`
(covers `code` + `releases`), `code`, `releases`, `issues`, `pull-requests`, `actions`,
`wiki`, `projects`, `packages`; modes `read`, `write`, `none`; scalar `read-all` /
`write-all` also work. Example:

```yaml
permissions:
  contents: read
  issues: write
  pull-requests: write
```

Fork pull requests are always limited to read-only repository contents. By default the
token can only access the job's repository (plus public read); other private repos
require **Settings → Actions → General → Cross-Repository Access**.

`GITEA_TOKEN` **cannot publish to the package registry** (OCI/npm/etc.); use a personal
access token stored as a secret for that.

## Secrets and variables

Manage with the skill (`--scope repo|org|user`) or the UI. Repo scope paths are under
`/repos/{owner}/{repo}/actions/{secrets,variables}`; org under
`/orgs/{org}/actions/...`; user under `/user/actions/...`.

```bash
S=.agents/skills/gitea-local/scripts
printf '%s' "$TOKEN" | $S/gitea secret set MY_SECRET --description "..."
$S/gitea secret list
$S/gitea variable set MY_VAR --value hello
$S/gitea variable list
$S/gitea secret list --scope org --org yotamelkaslasy
```

- Secrets PUT body is `{"data":"<value>","description":"..."}`; variables use
  `{"value":"...","description":"..."}`, **POST to create, PUT to update**.
- User-scoped secrets can be set/deleted but not listed through the API in 28.1.
- Workflows read them as `${{ secrets.NAME }}` / `${{ vars.NAME }}`.
- Prefer org secrets for values shared by both repos (e.g. the Renovate token).

## Publishing packages (PAT, not `GITEA_TOKEN`)

The job token cannot publish to the package registry. Publishing needs a **personal
access token** with the `write:package` scope, stored as an Actions secret (recommended
name: `PACKAGES_TOKEN`, scope: organization `yotamelkaslasy` so both repos can
use it). Do not reuse the skill's `all`-scope token for CI: a package token can only
touch packages, an all-scope token can administer the instance.

Create it once — UI:

1. Open <http://gitea.example.com/user/settings/applications>.
2. **Manage Access Tokens → Generate New Token**.
3. Name `packages-ci`, under **Select permissions** choose `write:package` (read is
   implied), leave expiry unset (Gitea 28 has none).
4. Copy the value once (it can never be shown again) and save it as a secret (below).

Token names are **unique per user** in Gitea 28 (the admin CLI rejects a reused name).
To rotate, delete the old token in Settings → Applications first, or generate under a
different name.

Or create it and store it as the org secret without ever printing it:

```bash
podman exec -u git gitea_gitea_1 gitea admin user generate-access-token \
  --username yotam --token-name packages-ci --scopes write:package --raw |
  .agents/skills/gitea-local/scripts/gitea secret set PACKAGES_TOKEN \
    --scope org --org yotamelkaslasy
```

(Under the restricted sandbox the left-hand `podman` needs the runtime-dir exports from
`gitea-stack sandbox`; in the user's own terminal it works as-is. The receiving
`gitea secret set` reads the value from stdin and prints only the secret name.)

Verify and inspect:

```bash
S=.agents/skills/gitea-local/scripts
$S/gitea secret list --scope org --org yotamelkaslasy
$S/gitea package list --owner yotamelkaslasy
```

A dedicated `ci-bot` user works too and is tighter (leaked token cannot touch the
admin account), but it must be a member of the org with package write access. For this
single-admin homelab, the scoped `yotam` token is the pragmatic first step; rotate it in
**Settings → Applications** if it leaks, then update the secret.

### Registry endpoints and auth

| Registry | Endpoint | Authentication |
| --- | --- | --- |
| npm | `http://gitea.example.com/api/packages/{owner}/npm/` | `_authToken` = PAT |
| generic | `PUT http://…/api/packages/{owner}/generic/{name}/{version}/{file}` | Basic `user:PAT` |
| container (OCI) | `gitea.example.com/{owner}/{image}:{tag}` | `docker login` user + PAT |

`{owner}` is the user or org, **not** the repo. After the first publish, link the
package to a repository in the package settings (or `POST
/packages/{owner}/{type}/{name}/-/link/{repo_name}`) so it appears on the repo page.

### Generic package upload (works over plain HTTP)

```yaml
- name: Publish generic artifact
  env:
    PACKAGES_TOKEN: ${{ secrets.PACKAGES_TOKEN }}
  run: |
    curl -fsS --user "yotam:$PACKAGES_TOKEN" \
      --upload-file dist/app.tar.gz \
      "http://gitea.example.com/api/packages/yotamelkaslasy/generic/durable-agents/1.0.0/app.tar.gz"
```

### npm publish

```yaml
- name: Publish to Gitea npm registry
  env:
    PACKAGES_TOKEN: ${{ secrets.PACKAGES_TOKEN }}
  run: |
    npm config set @durable-agents:registry \
      "http://gitea.example.com/api/packages/yotamelkaslasy/npm/"
    npm config set -- \
      "//gitea.example.com/api/packages/yotamelkaslasy/npm/:_authToken" \
      "$PACKAGES_TOKEN"
    npm publish
```

A package name/version can be published only once; delete the version first to replace
it (`gitea api DELETE /packages/{owner}/npm/{name}/{version}`).

### Container (OCI) push

The `ubuntu-*` runner image ships Docker 29 + buildx and the runner exposes the host's
rootless Podman socket at `/var/run/docker.sock`, so this can work from CI:

```yaml
- name: Publish container image
  env:
    PACKAGES_TOKEN: ${{ secrets.PACKAGES_TOKEN }}
  run: |
    echo "$PACKAGES_TOKEN" | docker login gitea.example.com -u yotam --password-stdin
    IMAGE=gitea.example.com/yotamelkaslasy/durable-agents:${GITHUB_SHA::7}
    docker build -t "$IMAGE" .
    docker push "$IMAGE"
```

**Caveat:** this instance is HTTP-only. The container registry needs the host's
rootless Podman to treat `gitea.example.com` as an insecure registry; add to
`~/.config/containers/registries.conf.d/gitea.conf`:

```toml
[[registry]]
location = "gitea.example.com"
insecure = true
```

then restart the rootless Podman socket so `docker push` uses HTTP. `docker login`
itself talks to the registry over HTTPS unless the daemon reports the registry as
insecure, so the most reliable path today is publishing images from the host with
`podman login --tls-verify=false gitea.example.com` +
`podman push --tls-verify=false …`, or enabling TLS at nginx-proxy-manager first.
npm and generic uploads are plain HTTP and work without that setup.

## Artifacts and cache

- The API exposes artifacts per run (`GET .../actions/runs/{run}/artifacts`,
  downloadable zip) and the runner keeps a cache web server on port 8088.
  `actions/cache@v4` works; cache keys are scoped per repository.
- This repo's `ci.yml` restores Vite Task's cache in the build job only, because only
  commands launched through `vp run` use it.
- `actions/upload-artifact` / `download-artifact` work through downloaded actions, but
  artifact retention and storage live in Gitea (`[actions]` artifact settings defaults).
- If the workstation LAN IP changes, update `cache.host` in the runner config and
  restart the runner, or `actions/cache` will time out.

## Scoped workflows (Gitea 28 feature, not used yet)

A source repository can hold workflows under `.gitea/scoped_workflows` (override with
`[actions].SCOPED_WORKFLOW_DIRS`) and register itself as a source at owner or instance
level. Its workflows then run in every consuming repository's context (their runners,
secrets, `GITEA_TOKEN` and branch), while the workflow content comes from the source's
default branch.

- Register: Org/User/Instance **Settings → Actions → Scoped Workflows**.
- A workflow can be marked **required** with status-check patterns; it then gates PR
  merges and cannot be opted out by the consuming repository.
- Required checks only apply where the target branch has a branch-protection rule.
- Limitations: no `schedule`/`workflow_run` triggers for scoped workflows; cross-repo
  `uses:` resolves with the consuming repository's read permission.

This is the main CI upgrade available: one org-level CI repo can enforce lint/test/
security for both `durable-agents` and `dashboard-chat`.

## Minimal workflow for this runner

```yaml
name: smoke
on:
  workflow_dispatch:
    inputs:
      target:
        description: what to test
        default: all
jobs:
  hello:
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - uses: builtin:checkout
      - run: |
          echo "repo=$GITHUB_REPOSITORY event=$GITHUB_EVENT_NAME target=${{ inputs.target }}"
```

Dispatch and watch it:

```bash
S=.agents/skills/gitea-local/scripts
OUT=$($S/gitea workflow dispatch smoke.yml --ref main --input target=api)
RUN=$(printf '%s' "$OUT" | jq -r .workflow_run_id)
$S/gitea run watch "$RUN"
$S/gitea run logs "$RUN" --tail 100
```

`workflow_dispatch` requires the workflow file on the repository's default branch.
The dispatch API returns `{"workflow_run_id","run_url","html_url"}` when
`?return_run_details=true` is set (the script sets it).

## Debugging checklist

1. `gitea-stack runner` — container up, API state online, labels/capacity/cache printed.
2. `gitea runner list` — runner online/busy, labels.
3. `gitea run list --limit 5` — is the run queued, running, completed?
4. `gitea run jobs RUN` — which job failed, on which runner.
5. `gitea job logs JOB` — full text; `run logs RUN` tails every job.
6. `gitea-stack logs runner --tail 100` — registration, image pulls, Podman errors.
7. Queued forever → `runs-on` label mismatch or runner offline.
8. Fails before any step → job image pull or network; the runner must be on a bridge
   network (compose pins one).
9. `actions/checkout` not `builtin:checkout` errors → runner older than v5.1; this stack
   pins `gitea/runner:5`.
10. Cache step times out → stale `cache.host`.
11. Runner "not supported" oddities after an upgrade → Podman is not a supported
    backend; check gitea/runner release notes first.

## Security notes

- The runner mounts the host's rootless Podman socket into job containers; a workflow
  can start containers as the user. Keep repositories private or keep registration
  disabled, and keep the registration token out of the runner environment (it is blank
  in `.env` on purpose).
- Fork PRs are read-only for contents automatically.
- The instance is HTTP-only on the LAN; workflow secrets cross the wire in clear text
  when jobs call the API over HTTP. Repositories are public here, so treat secrets as
  LAN-trusted only.
- `.runner` in the runner data volume is the runner's identity, mode 600; deleting it
  creates a new runner and leaves a stale entry in Gitea.
