# Gitea + runner Podman stack

Canonical documents (source of truth on this host):

- `/srv/example/stacks/gitea/README.md` — auth, HTTP/SSH,
  container operations.
- `/srv/example/stacks/gitea/SECURITY.md` — hardening and
  what was deliberately left alone.
- `/srv/example/stacks/gitea-runner/README.md` — runner
  internals, registration, cache, security trade-offs.

This file is the condensed operational view used by the skill.

## Layout

| | Gitea | Runner |
| --- | --- | --- |
| Stack dir | `stacks/gitea` | `stacks/gitea-runner` |
| Image | `docker.gitea.com/gitea:latest` (28.1.0) | `docker.io/gitea/runner:5` (v5.1.0) |
| Container | `gitea_gitea_1` | `gitea-runner_runner_1` |
| Pod | `pod_gitea` (with `gitea_db_1`) | `pod_gitea-runner` |
| Ports | `9010→3000` (web), `2222→22` (SSH) | `8088` (Actions cache server) |
| Data | `/mnt/wdp4tb/podman-data/gitea/data` | `/mnt/wdp4tb/podman-data/gitea-runner/data` |
| DB | `gitea_db_1`, postgres:14, volume `/mnt/wdp4tb/podman-data/gitea/postgres` | — |
| Config | `data/gitea/conf/app.ini` (written from `GITEA__*` env on start) | stack-local `config.yaml` mounted read-only |
| Network | `default` + external `npm-proxy` | explicit `bridge` (required; see gotchas) |

Web: <http://gitea.example.com/> (NPM proxy) or <http://localhost:3000/>.
SSH: `ssh://git@gitea.example.com:2222/`.
Root URL and SSH domain are both `gitea.example.com`.

## Daily operations

```bash
S=.agents/skills/gitea-local/scripts
$S/gitea-stack status
$S/gitea-stack health          # non-zero when Gitea or the runner is unhealthy
$S/gitea-stack logs gitea -f --tail 100
$S/gitea-stack runner          # labels, capacity, cache, .runner, API state
$S/gitea-stack ps
$S/gitea-stack db 'select id,name,scope from access_token order by id;'
```

Lifecycle (the scripts print the exact compose command before running it):

```bash
$S/gitea-stack up      # gitea stack, then runner stack
$S/gitea-stack down    # runner first, then gitea (interrupts CI and the UI)
$S/gitea-stack restart gitea|runner|all
$S/gitea-stack pull    # pull new images; run `up` afterwards
```

Underlying form (the same as running it by hand):

```bash
cd /srv/example/stacks/gitea && podman-compose up -d
cd /srv/example/stacks/gitea-runner && podman-compose up -d
```

`podman-compose` (not `docker compose`) is what understands the `x-podman.in_pod`
extension in the compose files.

## Startup and registration order

1. `gitea` starts with `gitea_db_1`; s6 `setup` runs `gitea config edit-ini` to write the
   `GITEA__*` environment values into `app.ini`.
2. The runner entrypoint checks `/data/.runner`. If present, it skips registration and
   starts the daemon; if absent it registers with `GITEA_RUNNER_REGISTRATION_TOKEN`.
3. Registration is one-time. `.env` keeps the registration token empty on purpose so the
   long-lived secret is not visible through `podman inspect`.
4. The runner then polls the instance and declares its labels.

The runner is registered **instance-wide** (`action_runner_token` owner_id=0, repo_id=0).
Org- or repo-scoped runners are tighter and can be added with the UI token flow from the
runner README; a second runner needs its own stack copy, `data` volume and runner name.

## Data, config and database

- App config: `/mnt/wdp4tb/podman-data/gitea/data/gitea/conf/app.ini`.
  `GITEA__section__KEY` env values are applied on every start; **removing the env var
  later does not remove the key from `app.ini`** — edit the file too when undoing a
  boolean flag.
- Repositories: `/data/git/repositories` inside the container (host path under the data
  volume). LFS at `/data/git/lfs`.
- Useful read-only queries:

```bash
$S/gitea-stack db 'select id,name,version,agent_labels,to_timestamp(last_online) from action_runner;'
$S/gitea-stack db 'select id,uid,name,scope from access_token order by id;'
$S/gitea-stack db 'select id,owner_id,repo_id,deleted from action_runner_token;'
$S/gitea-stack db '\dt'                                # list tables
```

`gitea-stack db` refuses statements that are not obviously reads unless `--rw` is passed.
Prefer the API for anything the API covers.

## Backup and upgrade

- The whole state is under `/mnt/wdp4tb/podman-data/gitea` and
  `/mnt/wdp4tb/podman-data/gitea-runner`. A consistent backup is a stopped-stack copy
  (or a Postgres dump + data-dir snapshot).
- Gitea also ships `gitea dump` inside the container:
  `podman exec -u git gitea_gitea_1 gitea dump --file /data/backup.zip` then copy it out
  of the volume.
- Upgrade: `gitea-stack pull && gitea-stack up`, then `gitea-stack health`. Gitea runs
  DB migrations on start; take a backup first for a major jump. The runner can be
  upgraded independently; keep `gitea/runner:5` (v5.1+ required for rootless Podman).
- After a Gitea URL/host change, update `ROOT_URL`, the runner's `GITEA_INSTANCE_URL`,
  and the runner `cache.host` if the LAN IP changed.

## Security posture (short)

- Single admin `yotam` (id 1); self-registration disabled; OpenID sign-in/sign-up
  disabled. Additional users are created with `gitea admin user create`.
- Stable `SECURITY_KEY` is set from `.env` (not the public fallback constant); changing
  it logs browser sessions out but does not invalidate tokens.
- HTTP only on the LAN; nginx-proxy-manager is the ingress. Tokens and repo contents
  cross the LAN unencrypted — use SSH for git and keep the token local.
- `REVERSE_PROXY_TRUSTED_PROXIES = *` is deliberate (trusted LAN, NPM only) and
  `REQUIRE_SIGNIN_VIEW` is off because both repos are meant to be public.
- The runner mounts the rootless Podman socket; a workflow can act as the user. Keep
  repos private if that becomes a concern, and keep `.runner` mode 600.
- **Open item from SECURITY.md**: two live `action_runner_token` rows may exist
  (instance-scoped and durable-agents-scoped). Revoke the unused one in the UI if the
  second is not in use; a registration token lets the holder register a runner.

## Sandbox specifics (restricted shells)

- Plain `podman` fails with
  `Failed to obtain podman configuration: set sticky bit on: chmod /run/user/1000/libpod:
  read-only file system`. The scripts export a writable `XDG_RUNTIME_DIR` and point
  `CONTAINER_HOST` at `/run/user/$(id -u)/podman/podman.sock`; manual form:

  ```bash
  export XDG_RUNTIME_DIR=$(mktemp -d)
  export CONTAINER_HOST=unix:///run/user/$(id -u)/podman/podman.sock
  ```

- SSH from the sandbox can fail with
  `Bad owner or permissions on /etc/ssh/ssh_config.d/...` because `/etc` files are
  mapped to another user. `GIT_SSH_COMMAND` workaround: `ssh -F ~/.ssh/config`
  (the skill's `repo clone` applies it automatically; for manual git commands set
  `GIT_SSH_COMMAND="ssh -F $HOME/.ssh/config"`).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `gitea-stack status` cannot see containers | stack down, or podman socket unavailable; `systemctl --user status podman.socket` (or the service that runs it) |
| Gitea container restart loop | `gitea-stack logs gitea --tail 100`; usually DB auth or volume permissions |
| Runner offline in UI | `gitea-stack logs runner`; check `GITEA_INSTANCE_URL` uses the `.lan` ROOT_URL, not `localhost`, and that the bridge network was not removed |
| Runner registers as a new name after recreate | data volume lost or `.runner` deleted; delete the stale runner in the UI |
| `connection refused` during registration | runner on Podman's default network mirrors the host IP into itself; the compose file pins a bridge network for this reason |
| Cache timeouts in CI | `cache.host` stale after an IP change; edit `stacks/gitea-runner/config.yaml`, restart runner |
| `podman` "sticky bit"/read-only | use the sandbox snippet above; the skill scripts do it automatically |
| Runner job container cannot reach Gitea | job containers use their own networks; the runner must use the `.lan` URL and published ports |

Canonical, longer versions: the stack READMEs listed at the top of this file.
