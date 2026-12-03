# Gitea API cookbook — local instance (28.1.0)

Base URL: `http://gitea.example.com/api/v1` (fallback `http://localhost:3000/api/v1`).
The scripts resolve this automatically; the raw examples below assume:

```bash
GITEA_URL=http://gitea.example.com
TOKEN=$(cat ~/.config/gitea-local/token)
api() { curl -fsS -H "Authorization: token $TOKEN" -H 'Content-Type: application/json' "$@"; }
```

Live schema for **this** server (authoritative over external docs):
`curl -s "$GITEA_URL/swagger.v1.json"` → JSON; `/api/swagger` is the UI.

## Conventions

- Auth header: `Authorization: token <40-hex token>` (not `Bearer`).
- Admin token may impersonate with header `Sudo: <username>`.
- Pagination: `?page=N&limit=M`; server `MAX_RESPONSE_ITEMS` is 50. Responses that can
  paginate usually carry `X-Total-Count` and a `Link` header.
- Errors: non-2xx with `{"message": "...", "url": "..."}`. Some 422s include `errors`.
- Token scopes (Gitea format): `all`, or `<read|write>:<activitypub|admin|issue|misc|
  notification|organization|package|repository|user>`. `write` implies read.
- Tokens in Gitea 28.1 have **no expiry** (`access_token` has no expiry column).
- Create a token via CLI (`gitea admin user generate-access-token --username ...`) or
  `POST /users/{name}/tokens` with BasicAuth (not token auth), or the UI.

## User / auth

| Method + path | Purpose |
| --- | --- |
| `GET /user` | Authenticated user (`login`, `id`, `is_admin`) |
| `GET /users/{username}` | Public profile |
| `GET /users/{username}/tokens` | List tokens (admin; no secrets) |
| `POST /users/{username}/tokens` | Create token with BasicAuth; body `{"name":"x","scopes":["all"]}` |
| `GET /user/keys`, `POST /user/keys` | SSH keys |

## Repositories

| Method + path | Purpose |
| --- | --- |
| `GET /repos/search?q=&limit=` | Search repos → `{ok, data:[...]}` |
| `GET /repos/{owner}/{repo}` | Repo details: `default_branch`, `has_actions`, `has_packages`, permissions |
| `GET /orgs/{org}/repos` | Org repos (array) |
| `POST /user/repos`, `POST /orgs/{org}/repos` | Create repo (`CreateRepoOption`) |
| `DELETE /repos/{owner}/{repo}` | Delete repo (owner/admin) |
| `GET /repos/{owner}/{repo}/branches?limit=` | Branches |
| `GET /repos/{owner}/{repo}/branches/{branch}` | Branch + `commit.id` |
| `GET /repos/{owner}/{repo}/commits?limit=&sha=&path=` | Commits |
| `GET /repos/{owner}/{repo}/contents/{file}?ref=` | File contents (base64) |
| `GET /repos/{owner}/{repo}/branch_protections` | Protection rules |
| `GET /repos/{owner}/{repo}/labels?limit=` | Labels (`id`, `name`, `color`) |
| `GET /repos/{owner}/{repo}/hooks` | Webhooks |

Create repo body (only `name` required):

```json
{"name":"my-repo","private":false,"description":"","auto_init":true,"default_branch":"main"}
```

`has_actions`, `has_issues`, `has_pull_requests`, `has_packages`, `has_wiki` in the repo
object tell you which features are on. `allow_squash_merge`, `default_merge_style`, etc.
describe merge policy.

## Issues

`GET /repos/{owner}/{repo}/issues` params: `state=open|closed|all`, `labels=` (names,
comma-separated), `type=issues|pulls`, `milestone`, `since`, `before`, `assigned`,
`created`, `mentioned`, `q`, `limit`, `page`.
**Without `type=issues` the array includes pull requests.**

| Method + path | Purpose |
| --- | --- |
| `GET /repos/{o}/{r}/issues/{index}` | One issue |
| `POST /repos/{o}/{r}/issues` | Create (`CreateIssueOption`) |
| `PATCH /repos/{o}/{r}/issues/{index}` | Edit title/body/state/assignees (`EditIssueOption`) |
| `DELETE /repos/{o}/{r}/issues/{index}` | Delete (requires write; admin ok) |
| `GET/POST /repos/{o}/{r}/issues/{index}/comments` | List/add comments (`{"body":"..."}`) |
| `GET /repos/{o}/{r}/issues/{index}/timeline` | Events, cross-references |
| `PUT /repos/{o}/{r}/issues/{index}/labels` | Replace labels: `{"labels":["bug", 12]}` (names or ids) |
| `POST/DELETE /repos/{o}/{r}/issues/{index}/labels[/{id}]` | Add/remove one label |
| `GET /repos/issues/search?q=&state=&type=` | Instance-wide issue/PR search |

Create body: `{"title":"...","body":"...","labels":[18,19],"assignees":["yotam"],
"due_date":"2026-11-01T00:00:00Z","milestone":1}` — **labels are ids here**.
`labels` and `assignees` may be `null` in responses; treat as `[]`.

## Pull requests

| Method + path | Purpose |
| --- | --- |
| `GET /repos/{o}/{r}/pulls?state=open\|closed\|all` | List PRs |
| `GET /repos/{o}/{r}/pulls/{index}` | One PR (`head.sha`, `mergeable`, `merged`) |
| `POST /repos/{o}/{r}/pulls` | Create (`CreatePullRequestOption`) |
| `POST /repos/{o}/{r}/pulls/{index}/merge` | Merge (`MergePullRequestOption`) |
| `GET /repos/{o}/{r}/pulls/{index}.diff` / `.patch` | Raw diff/patch |
| `GET /repos/{o}/{r}/pulls/{index}/commits` | PR commits |
| `GET /repos/{o}/{r}/pulls/{index}/files` | Changed files |
| `GET /repos/{o}/{r}/pulls/{index}/reviews`, `POST .../reviews` | Reviews |
| `DELETE /repos/{o}/{r}/pulls/{index}/merge` | Cancel an auto-merge if configured |

Create body: `{"title":"...","head":"branch","base":"main","body":"...","labels":[ids]}`.
`head` is a branch in the same repo, or `owner:branch` for a fork. There is **no `draft`
field** in 28.1's create option.

Merge body:

```json
{"do":"squash","delete_branch_after_merge":true,
 "merge_title_field":"...","merge_message_field":"..."}
```

`do` ∈ `merge`, `squash`, `rebase`, `rebase-merge`, `fast-forward-only`,
`manually-merged`. `force_merge` and `merge_when_checks_succeed` exist but bypass or
defer required checks — avoid unless asked.

## Commit statuses (what `pr checks` reads)

| Method + path | Purpose |
| --- | --- |
| `GET /repos/{o}/{r}/commits/{sha}/status` | Combined status: `state`, `statuses[]` (`context`, `status`, `description`) |
| `GET /repos/{o}/{r}/commits/{ref}/statuses` | List individual statuses |
| `POST /repos/{o}/{r}/statuses/{sha}` | Create a commit status |

Actions posts one context per job, e.g. `ci / check (push)`, `ci / test (push)`.
The protected `main` requires `ci / check*`, `ci / test*`, `ci / build*` to pass.
A repo/PR with no CI statuses yields `state: "pending"` and `statuses: null`.

## Actions

Full notes in [actions.md](actions.md). Endpoints:

| Method + path | Purpose |
| --- | --- |
| `GET /repos/{o}/{r}/actions/runs` | Runs; params `event`, `branch`, `status`, `actor`, `head_sha`, `limit`, `page` |
| `GET /repos/{o}/{r}/actions/runs/{run}` | One run |
| `GET /repos/{o}/{r}/actions/runs/{run}/jobs` | Jobs for the run |
| `GET /repos/{o}/{r}/actions/jobs/{job_id}` | One job |
| `GET /repos/{o}/{r}/actions/jobs/{job_id}/logs` | Job log as `text/plain` |
| `GET /repos/{o}/{r}/actions/runs/{run}/logs` | Run log archive (zip download) |
| `POST /repos/{o}/{r}/actions/runs/{run}/rerun` | Rerun all jobs |
| `POST /repos/{o}/{r}/actions/runs/{run}/rerun-failed-jobs` | Rerun failed jobs |
| `POST /repos/{o}/{r}/actions/runs/{run}/cancel` | Cancel a run |
| `DELETE /repos/{o}/{r}/actions/runs/{run}` | Delete a run |
| `GET /repos/{o}/{r}/actions/workflows` | List workflows |
| `POST /repos/{o}/{r}/actions/workflows/{id}/dispatches` | `workflow_dispatch`; body `{"ref":"refs/heads/main","inputs":{...}}`; add `?return_run_details=true` |
| `PUT /.../actions/workflows/{id}/enable` / `disable` | Toggle a workflow |
| `GET /repos/{o}/{r}/actions/runs/{run}/artifacts` | Artifacts for a run |
| `GET /repos/{o}/{r}/actions/artifacts/{artifact_id}/zip` | Download artifact zip |
| `GET/PUT/DELETE /repos/{o}/{r}/actions/secrets[...]` | Repo secrets (`{"data":"..."}` for PUT) |
| `POST/PUT/DELETE /repos/{o}/{r}/actions/variables/{name}` | Repo variables (`{"value":"..."}`; POST creates, PUT updates) |
| `GET /repos/{o}/{r}/actions/runners` | Repo-scoped runners |
| `GET /admin/actions/runners`, `/orgs/{org}/actions/runners`, `/user/actions/runners` | Other runner scopes |
| `POST /admin/actions/runners/registration-token` | New runner registration token (secret; avoid printing) |

Run status values: `requested`, `pending`, `queued`, `in_progress`, `completed`; the
actual outcome is `conclusion` (`success`, `failure`, `cancelled`, `skipped`, `neutral`).
Filters accept both the status names above and outcome names in some versions; prefer
`--branch` and inspecting `conclusion`.

`WorkflowRun` fields used by the scripts: `id`, `run_number`, `status`, `conclusion`,
`event`, `head_branch`, `head_sha`, `display_title`, `html_url`, `created_at`,
`completed_at`, `pull_requests[]`.

`WorkflowJob` fields: `id`, `name`, `status`, `conclusion`, `runner_name`, `started_at`,
`completed_at`, `html_url`, `steps[]` (`name`, `number`, `status`, `conclusion`).

## Notifications

| Method + path | Purpose |
| --- | --- |
| `GET /notifications?all=false&limit=` | Unread + pinned by default |
| `GET /notifications/threads/{id}` | One thread |
| `PATCH /notifications/threads/{id}` | Mark read (default `to-status=read`) |
| `PUT /notifications?all=true&to-status=read` | Mark all read |
| `GET /repos/{o}/{r}/notifications` | Repo-scoped |

Notification `subject`: `{title, type, url, latest_comment_url}`; `type` ∈ `Issue`,
`Pull`, `Commit`, `Repository`.

## Releases / packages

| Method + path | Purpose |
| --- | --- |
| `GET /repos/{o}/{r}/releases` | List (`draft`, `pre-release`, `tag_filter`) |
| `POST /repos/{o}/{r}/releases` | Create (`CreateReleaseOption`: `tag_name` required) |
| `GET /repos/{o}/{r}/releases/tags/{tag}` | Release by tag |
| `DELETE /repos/{o}/{r}/releases/{id}` | Delete release |
| `GET /packages/{owner}?type=&q=` | Packages owned by user/org |
| `GET /packages/{owner}/{type}/{name}/{version}` | Package details |
| `DELETE /packages/{owner}/{type}/{name}/{version}` | Delete version |

Publishing packages from CI needs a PAT secret; the job `GITEA_TOKEN` cannot publish
(see actions.md).

## Admin (all-scope token only)

| Method + path | Purpose |
| --- | --- |
| `GET /admin/actions/runners` | All runners, statuses |
| `GET /admin/actions/runs`, `/admin/actions/jobs` | Global run/job views |
| `GET /admin/users`, `POST /admin/users` | User admin |
| `GET /admin/cron`, `POST /admin/cron/{task}` | Cron tasks |
| `GET /admin/hooks` | Global webhooks |
| `GET /admin/packages` | All packages |
| `GET /admin/unadopted` | Adopt orphaned repos |

## Webhooks (repo hooks)

```json
POST /repos/{owner}/{repo}/hooks
{"type":"gitea","active":true,"events":["push","pull_request","issues"],
 "config":{"url":"http://192.0.2.10:5678/webhook/gitea","content_type":"json"}}
```

`GET /repos/{o}/{r}/hooks` lists them; `DELETE .../hooks/{id}` removes one. Useful for
feeding the local n8n stack; use the host LAN IP, not `localhost`, if the receiver runs
in a container.

## Search

Gitea has no code-search API in this version. Use the repository `git` clone for code.
Supported searches: `/repos/search` (repos), `/repos/issues/search` (issues/PRs),
`/users/search`, `/orgs/{org}/teams/search`.

## Raw field gotchas

- Issue `labels` / `assignees` can be `null`; run `pr checks` statuses likewise.
- `head_branch` is `null` for some `pull_request`-triggered runs.
- `GET /repos/{o}/{r}/actions/runs/{run}/logs` returns a zip archive (`-L`/binary);
  per-job text lives at `.../jobs/{job_id}/logs`.
- `html_url` values follow the request host (`localhost:3000` vs the `.lan` name).
  Both point to the same instance; prefer `.lan` links for humans.
- User-scoped **secrets** have no list endpoint (`PUT/DELETE /user/actions/secrets/{name}`
  only); user-scoped variables do list.
