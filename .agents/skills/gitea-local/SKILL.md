---
name: gitea-local
description: 'Use when working with the local Gitea instance (gitea.example.com, http://localhost:3000) or its podman-based Gitea Actions runner: issues, branches, pull requests, CI runs and job logs, workflow dispatch, Actions secrets/variables/runners, the REST API, and the gitea/gitea-runner podman stacks. Triggers on: gitea, gitea-runner, local forge, gitea actions, action run, workflow dispatch, runner, "check CI", "open a PR against gitea", "gitea stack".'
---

# Local Gitea (gitea.example.com)

This workstation runs its own Gitea (source control, issues, PRs, Actions) and a
Gitea Actions runner, both in Podman. This skill is the agent interface: three
scripts that wrap the authenticated REST API and the containers, plus reference
notes for the parts the scripts intentionally do not hide.

Everything below was verified against the live instance on 2026-10-19
(Gitea 28.1.0, runner v5.1.0). Prefer the scripts over ad-hoc `curl`: they resolve
the URL, read the token without printing it, detect the repository from `origin`,
and turn API errors into non-zero exits.

## Instance facts

| Fact | Value |
| --- | --- |
| Web / API | `http://gitea.example.com/` (also `http://localhost:3000`); API at `/api/v1` |
| Version | Gitea 28.1.0 |
| User | `yotam` (id 1, admin). Single-admin homelab; registration disabled |
| Default repo | `yotamelkaslasy/durable-agents` (detected from `origin`) |
| Git over SSH | `ssh://git@gitea.example.com:2222/<owner>/<repo>.git` (port 2222) |
| Runner | `example-runner` v5.1.0, online, instance-wide; labels `ubuntu-latest`, `ubuntu-24.04`, `ubuntu-22.04`; capacity 3 |
| CI files | `.github/workflows/*.yml` (this repo: `ci.yml`, `renovate.yml`) |
| Stacks | `/srv/example/stacks/{gitea,gitea-runner}` |
| Token | `~/.config/gitea-local/token` (mode 600, scope `all`); Gitea 28 tokens have no expiry field |

`main` is protected with required status checks `ci / check*`, `ci / test*`,
`ci / build*`. Push to a branch and open a PR; a merge fails until those checks
pass. Do not force-push `main` even though the rule currently allows it.

## Authentication

Already provisioned. Verify first, and never print or commit the token:

```bash
.agents/skills/gitea-local/scripts/gitea-auth check   # token file, /user, admin API
.agents/skills/gitea-local/scripts/gitea doctor       # URL, version, token, repo, runner, latest run
```

- Storage order: `GITEA_TOKEN` env → `$GITEA_TOKEN_FILE` → `~/.config/gitea-local/token` → keyring.
- Re-provision (needs the Gitea container): `scripts/gitea-auth provision` (creates a
  no-expiry `all`-scope token through `gitea admin user generate-access-token`, stores it
  mode 600, prints only the last 8 chars).
- UI alternative and scope guidance: `scripts/gitea-auth guide`; save a UI token with
  `scripts/gitea-auth save` (hidden prompt or stdin).
- Rotate by re-running `provision`, then delete the old token in Settings → Applications.
  Revocation is server-side; deleting the local file is **not** enough.
- The token is `all`-scope because this is a single-admin instance and the skill needs
  admin runner/health endpoints. If that is too broad, create a scoped token and accept
  that admin endpoints (e.g. `runner list --scope admin`, some `doctor` fields) stop working.

## Scripts

All commands run from any directory; the repo is `GITEA_REPO` or `origin`.

```bash
S=.agents/skills/gitea-local/scripts
$S/gitea help
```

| Area | Commands |
| --- | --- |
| Instance | `version`, `whoami`, `doctor`, `open [issue N\|pr N\|run N]`, `api METHOD PATH [JSON]` |
| Repos | `repo list\|get\|create\|branches\|clone\|delete` |
| Issues | `issue list\|get\|create\|comment\|close\|reopen\|edit\|delete\|labels\|search` |
| PRs | `pr list\|get\|create\|merge\|diff\|checks\|commits\|review\|comment` |
| Actions | `run list\|latest\|get\|jobs\|logs\|watch\|rerun\|cancel\|artifacts`, `job logs`, `workflow list\|dispatch\|enable\|disable`, `runner list`, `artifact list\|download` |
| Config | `secret list\|set\|delete`, `variable list\|set\|delete` (`--scope repo\|org\|user`) |
| Other | `release list\|create`, `package list`, `notify list\|read\|read-all` |
| Stack | `gitea-stack status\|health\|ps\|logs\|runner\|urls\|up\|down\|restart\|pull\|compose\|exec\|db\|sandbox` |

Most write commands print the created/updated object as compact JSON. Destructive
commands (`repo delete`, `issue delete`) refuse without `--yes`; that is deliberate.

## tea CLI (installed)

`tea` is installed at `~/.local/bin/tea` (built from v0.16.0 with `go install`, so
`tea --version` prints `development` — that is expected). Login `local` is the default
and authenticated as `yotam`:

```bash
tea login status     # logged in, token valid
tea login list
tea whoami
```

It reuses the skill's all-scope token. For least privilege, create a separate scoped PAT
in the UI and add or switch the login. No HTTPS git helper is needed: this repo's
remotes use SSH on port 2222, so ignore tea's `--git-credentials`/`tea login helper
setup` tip.

Coverage: issues, PRs, labels, milestones, releases, repos, branches, notifications,
webhooks, and `tea actions secrets|variables`. Its `actions` commands only handle repo
scope — the org secret `PACKAGES_TOKEN` is managed by `scripts/gitea secret ...
--scope org`. It does **not** show Actions run logs or job output — keep using
`scripts/gitea` for CI runs and dispatch.

Reinstall/upgrade (Fedora 44 has no packaged `tea`):

```bash
GOBIN=$HOME/.local/bin go install gitea.dev/tea@v0.16.0
```

Use `--no-version-check` if tea complains about the server version, and `--login local`
when outside a checkout.

## Workflow: issue → branch → PR → CI → merge

```bash
# 0. Context and health
.agents/skills/gitea-local/scripts/gitea doctor

# 1. Look at what is already there
.agents/skills/gitea-local/scripts/gitea issue list --state open
.agents/skills/gitea-local/scripts/gitea issue get 8

# 2. Branch from main and commit
git switch main && git pull
git switch -c fix/issue-8
# ... edit ...
git add -A && git commit -m "fix: ..."
git push -u origin fix/issue-8

# 3. Open the PR (base defaults to the repo default branch)
.agents/skills/gitea-local/scripts/gitea pr create \
  --title "fix: ..." --head fix/issue-8 --body "Closes #8"
# -> {"number":17,...,"html_url":"..."}

# 4. Wait for the required checks, then merge
.agents/skills/gitea-local/scripts/gitea pr checks 17   # combined status for head SHA
.agents/skills/gitea-local/scripts/gitea run watch <run-id>   # exit 0 = success, 1 = failure
.agents/skills/gitea-local/scripts/gitea pr merge 17 --method squash --delete-branch
```

Rules that matter:

- A `pr merge` that runs before required checks pass is rejected by Gitea. Watch the
  run first; `pr checks` shows contexts such as `ci / check (push)`.
- `run watch` exits `0` only for `success`/`skipped`/`neutral`, `1` for failure or
  cancellation, `2` on timeout. Do not claim CI is green without it or `pr checks`.
- Prefer `--method squash` for single-commit changes; merge commits are enabled too.
- Link work with `Closes #N` in the PR body; Gitea closes the issue on merge.
- Reviewing/approving your own PR is allowed here (`pr review N --event APPROVED`),
  but reviews are not required by the current protection rule.

If `git push` fails under the restricted sandbox with
`Bad owner or permissions on /etc/ssh/ssh_config.d/...`, run git with the user config
only: `export GIT_SSH_COMMAND="ssh -F $HOME/.ssh/config"` (the `repo clone` helper
does this automatically). SSH auth uses the registered `example-workstation` key.

For experiments that need writes (issue/PR/CI smoke tests), create a throwaway repo with
`repo create`, do the test there, and `repo delete ... --yes` afterwards. Do not leave
test issues, PRs, secrets or repositories behind in `durable-agents`.

## Workflow: inspect or fix CI

```bash
S=.agents/skills/gitea-local/scripts
$S/gitea run latest                       # newest run for the current branch repo
$S/gitea run list --branch main --limit 5
$S/gitea run get <run-id>
$S/gitea run jobs <run-id>                # job ids, conclusions, runner
$S/gitea run logs <run-id> --tail 100     # last 100 lines of every job
$S/gitea job logs <job-id>                # full text of one job's log
$S/gitea run rerun <run-id> --failed      # rerun only failed jobs
$S/gitea run cancel <run-id>
$S/gitea workflow dispatch ci.yml --ref main [--input key=value]
$S/gitea workflow list
$S/gitea runner list                      # admin scope: online, busy, labels
```

Workflow facts for this instance:

- Jobs run on `ubuntu-latest`/`ubuntu-24.04`/`ubuntu-22.04` only (the runner declares
  exactly those labels). Anything else stays queued forever.
- `uses: builtin:checkout` is the cheap checkout (no download, no Node in the image).
  `actions/checkout@v4` is fetched from `github.com` because `[actions]` has no
  `DEFAULT_ACTIONS_URL` override.
- Inside jobs, the Gitea API token is `${{ secrets.GITEA_TOKEN }}` (not
  `GITHUB_TOKEN`), with `permissions:` support. See `reference/actions.md`.
- Job containers run on separate Podman networks: `localhost`/`127.0.0.1` in a step is
  the job container itself, not the host. Use `http://192.0.2.10:8088` for the
  runner cache (hard-coded in the runner config) and the `.lan` URL for Gitea.
- Runner capacity is 3 by design (this repo's `ci.yml` runs check/test/build in
  parallel). Do not raise it casually; each job consumes a Podman subnet.

## Workflow: issues

```bash
S=.agents/skills/gitea-local/scripts
$S/gitea issue list --state open --limit 20
$S/gitea issue list --labels bug --state all
$S/gitea issue get 8 --comments
$S/gitea issue labels                      # id/name/color for --labels on create
$S/gitea issue create --title "..." --body-file /tmp/body.md --labels bug,enhancement
$S/gitea issue comment 8 --body "..."
$S/gitea issue close 8        # or reopen
$S/gitea issue search "renovate" --state all
```

`issue create --labels` takes **names** (the script resolves them to Gitea label
ids); `issue list --labels` also takes names. Unknown labels fail with the available
list instead of silently dropping the label.

## Work tracking (migrated backlog)

Repository issues are the one backlog; `docs/roadmap.md` is retired. For open work, read the one status
label (`ready`, `needs-decision`, `gated`) and the issue's **Next allowed action**; `ready` is not
implementation approval, and a missing design or caller request is still a gate. Closed issues labeled
`residual` are dormant limitations, not fixes: search them by stable ID or one keyword/symptom phrase,
report candidates, and reopen only after the user records the decision and an operator changes the label.
Enumerate all states with `issue list --state all --type issues` or `api GET
'/repos/yotamelkaslasy/durable-agents/issues?state=all&type=issues' --paginate`; the one-page
list is not enumeration. The Issue scan is read-only: it must not comment, label, close, create, move
cards or edit schedules. After the cutover, a failed Gitea read means "cannot inspect work", not "no
work": pause selection/status changes and reconcile before acting.

## Raw API escape hatch

Everything else is still reachable through the same auth/serialization:

```bash
$S/gitea api GET /repos/yotamelkaslasy/durable-agents
$S/gitea api GET "/repos/yotamelkaslasy/durable-agents/issues?state=all" --jq '.[].title'
$S/gitea api POST /repos/yotamelkaslasy/durable-agents/labels '{"name":"chore","color":"#8b949e"}'
$S/gitea api GET /repos/yotamelkaslasy/durable-agents/commits --paginate
```

- Full schema for **this** server: `curl -s http://gitea.example.com/swagger.v1.json`.
- Paths are relative to `/api/v1` and must start with `/`; `METHOD` is
  `GET|POST|PUT|PATCH|DELETE`.
- `--paginate` is GET-only and walks `page`/`limit=50` until a short page. The server's
  `MAX_RESPONSE_ITEMS` is 50.
- Admin endpoints accept `Sudo: <username>` to act as another user (token is admin).
- Prefer `reference/api-cookbook.md` for body shapes before guessing.

## Stack operations

```bash
S=.agents/skills/gitea-local/scripts
$S/gitea-stack status              # containers + version + health + runner
$S/gitea-stack health              # non-zero when Gitea or the runner is unhealthy
$S/gitea-stack logs gitea --tail 100    # gitea|db|runner, -f to follow
$S/gitea-stack runner              # labels, capacity, cache, registration, API state
$S/gitea-stack urls
$S/gitea-stack db 'select id,name,scope from access_token order by id;'   # read-only
$S/gitea-stack exec gitea -- gitea admin user list
$S/gitea-stack compose gitea config
```

- `up`/`down`/`restart`/`pull` accept `gitea|runner|all` and use `podman-compose` in
  the stack directory. Do not stop the stack unless the user asked; `down` interrupts
  running CI and the web UI.
- Plain `podman` in the restricted sandbox fails with a read-only `/run/user/...`; the scripts
  export a writable `XDG_RUNTIME_DIR` and `CONTAINER_HOST` automatically. The manual
  equivalent is printed by `gitea-stack sandbox`.
- The DB helper refuses SQL that is not obviously a read unless `--rw` is passed.

## Gitea-specific gotchas

- **Issues endpoint returns PRs too** unless `type=issues`; the script does that for
  `issue list`. `pr checks` uses the commit-status endpoint, not GitHub check-runs.
- **No token expiry in Gitea 28.x**: `access_token` has no expiry column. "Long-term"
  is the default; revoke explicitly.
- **Plain HTTP** on the LAN (NPM proxy has no TLS for this host). Do not send the token
  over untrusted networks; git writes should use SSH port 2222.
- **User-scoped secrets cannot be listed** through the API in this version (set/delete
  only). Repo and org secrets list fine.
- **Variable create vs update**: POST creates, PUT updates; the script chooses by
  checking whether the variable exists.
- **No draft PR** in the 28.1 create API (`CreatePullRequestOption` has no draft field).
- **Merge methods**: `merge`, `squash`, `rebase`, `rebase-merge`, `fast-forward-only`,
  `manually-merged` (manual merge is disabled on this repo).
- **Package publish from Actions needs a PAT secret**; `GITEA_TOKEN` cannot publish to
  the package registry. See `reference/actions.md`.
- Labels/assignees can be `null` in issue JSON; the scripts normalize them.
- Webhook/admin/packages endpoints exist; use `gitea api` and the cookbook.

## Upgrade paths worth adopting (suggest when relevant)

None of these are required for the skill to work; they make the instance/CI stronger.

1. **Scoped workflows (Gitea 28 feature)** — keep shared CI in one source repo under
   `.gitea/scoped_workflows`, register it per org/instance, and mark required workflows
   with status-check patterns so merges are gated even if a repo disables Actions.
   This is the biggest CI capability not yet used here.
2. **Actions token permissions** — `permissions:`/`permissions: read-all|write-all` and
   the owner/repo "Actions → General" defaults are supported. The instance currently
   runs with permissive defaults; set restricted defaults + explicit job permissions.
3. **Org-level secrets/variables** — both repos are under
   `yotamelkaslasy`; org secrets (`--scope org --org yotamelkaslasy`)
   remove per-repo duplication (e.g. the Renovate token).
4. **Artifacts/cache** — the runner has a cache server on port 8088 and the API exposes
   artifacts (`run artifacts`, `artifact download`). Use `actions/cache` plus
   `upload-artifact` for build outputs instead of rebuilding.
5. **Package registry** — OCI/npm/generic registries are enabled on the repo
   (`has_packages: true`). Create a scoped `write:package` PAT and store it as the org
   secret `PACKAGES_TOKEN`; recipes for generic/npm/container are in
   [reference/actions.md](reference/actions.md#publishing-packages-pat-not-gitea_token).
6. **Org-scoped runner** — the runner is instance-wide; registering it at the org level
   is tighter. Costs a re-registration; see `reference/stack.md`.
7. **Notifications/webhooks** — `notify` commands are wrapped; webhooks can feed the
   local n8n stack for automation.
8. **TLS at the proxy** — terminate HTTPS at nginx-proxy-manager with an internal CA so
   API tokens stop crossing the LAN in clear text.
9. **`tea` CLI** — installed and logged in (`local`); see the "tea CLI (installed)"
   section above for coverage and reinstall. The scripts do not depend on it and remain
   the better interface for agents, especially for Actions runs.
10. **Required checks on other branches** — only `main` is protected today; copy the
    same status-check rule to release branches if they appear.

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| `no Gitea token found` | run `scripts/gitea-auth check`; provision or `save`, or export `GITEA_TOKEN` |
| `HTTP 401` | token revoked/invalid; re-run `provision` (delete old token in the UI) |
| token creation: `access token name has been used already` | Gitea 28 token names are unique per user; delete the old token in Settings → Applications or use another `--token-name` |
| `secret set` says no value on stdin after a pipe | the left-hand generator failed (e.g. duplicate token name); its stderr has the real error |
| `HTTP 403` on `/admin/...` | token lacks admin scope; use a scoped token deliberately or provision `all` |
| `git push` → `Bad owner or permissions on /etc/ssh/ssh_config.d/...` | sandbox-only; `export GIT_SSH_COMMAND="ssh -F $HOME/.ssh/config"` |
| `ssh` asks for password / port 22 | use port 2222 via the `Host gitea.example.com` block (`setup-git-auth.sh`) |
| Run stays `queued` | `runs-on` label not declared by the runner; check `runner list` |
| Job fails to reach Gitea/cache | job containers cannot resolve hostnames or `localhost`; use the `.lan` URL / `192.0.2.10:8088` |
| Cache timeouts | host IP changed; update `cache.host` in `stacks/gitea-runner/config.yaml` and restart |
| `pr merge` → status check required | wait for `ci / check`, `ci / test`, `ci / build`; `run watch` then retry |
| `podman` read-only filesystem | script handles it; see `gitea-stack sandbox` |
| Runner offline after host reboot | `gitea-stack status`; `gitea-stack up runner`; the stack is `restart: unless-stopped` |

## Reference files

- [reference/api-cookbook.md](reference/api-cookbook.md) — endpoint/body shapes verified
  against this server, including raw `curl` equivalents.
- [reference/actions.md](reference/actions.md) — Gitea Actions specifics: token,
  permissions, builtin actions, runner internals, workflow template, package caveat.
- [reference/stack.md](reference/stack.md) — Podman stack layout, operations,
  registration, database, backup/upgrade, security notes.
