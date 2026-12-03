#!/usr/bin/env bash
# Shared helpers for the gitea-local skill scripts.
#
# Sourced by `gitea`, `gitea-auth` and `gitea-stack`. The token is read from
# GITEA_TOKEN, a token file, or the login keyring, in that order, and is never
# printed by any helper here.

set -euo pipefail

GITEA_DEFAULT_URL="${GITEA_DEFAULT_URL:-http://gitea.example.com}"
GITEA_FALLBACK_URL="${GITEA_FALLBACK_URL:-http://localhost:3000}"
GITEA_CONFIG_DIR="${GITEA_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/gitea-local}"
GITEA_SSH_BASE="${GITEA_SSH_BASE:-ssh://git@gitea.example.com:2222}"
GITEA_STACKS_DIR="${GITEA_STACKS_DIR:-/srv/example/stacks}"

gitea_die() {
  printf 'gitea: %s\n' "$*" >&2
  exit 1
}

gitea_note() {
  printf '%s\n' "$*" >&2
}

gitea_require() {
  command -v "$1" >/dev/null 2>&1 || gitea_die "required command not found: $1"
}

# Resolve the Gitea web/API base URL once per process.
# Order: GITEA_URL, ~/.config/gitea-local/url, the .lan name, localhost:3000.
gitea_url() {
  if [[ -n ${_GITEA_URL_CACHE:-} ]]; then
    printf '%s' "$_GITEA_URL_CACHE"
    return 0
  fi
  gitea_require curl
  local candidates=() url
  [[ -n ${GITEA_URL:-} ]] && candidates+=("$GITEA_URL")
  if [[ -r $GITEA_CONFIG_DIR/url ]]; then
    read -r url <"$GITEA_CONFIG_DIR/url" || true
    [[ -n ${url:-} ]] && candidates+=("$url")
  fi
  candidates+=("$GITEA_DEFAULT_URL" "$GITEA_FALLBACK_URL")
  for url in "${candidates[@]}"; do
    url="${url%/}"
    [[ $url == http* ]] || continue
    if curl -fsS -m 3 -o /dev/null "$url/api/v1/version" 2>/dev/null; then
      _GITEA_URL_CACHE="$url"
      printf '%s' "$url"
      return 0
    fi
  done
  gitea_die "cannot reach a Gitea API (tried: ${candidates[*]}). Set GITEA_URL."
}

# Read the token without printing it.
# Order: GITEA_TOKEN, GITEA_TOKEN_FILE, ~/.config/gitea-local/token, keyring.
gitea_token() {
  local token=""
  if [[ -n ${GITEA_TOKEN:-} ]]; then
    token="$GITEA_TOKEN"
  elif [[ -n ${GITEA_TOKEN_FILE:-} && -r ${GITEA_TOKEN_FILE:-} ]]; then
    token=$(<"$GITEA_TOKEN_FILE")
  elif [[ -r $GITEA_CONFIG_DIR/token ]]; then
    token=$(<"$GITEA_CONFIG_DIR/token")
  elif command -v secret-tool >/dev/null 2>&1; then
    token=$(secret-tool lookup service gitea-local username "${GITEA_USER:-yotam}" 2>/dev/null || true)
  fi
  token="${token//[[:space:]]/}"
  [[ -n $token ]] || gitea_die "no Gitea token found. Run 'scripts/gitea-auth provision' (or set GITEA_TOKEN)."
  printf '%s' "$token"
}

gitea_token_file() {
  printf '%s/token' "$GITEA_CONFIG_DIR"
}

# owner/repo for the current checkout, or GITEA_REPO.
gitea_repo() {
  local slug="${GITEA_REPO:-}" remote
  if [[ -z $slug ]]; then
    remote=$(git remote get-url origin 2>/dev/null) || gitea_die "no 'origin' remote here; pass owner/repo or set GITEA_REPO"
    remote="${remote%.git}"
    if [[ $remote =~ ^[a-z+]+://[^/]+/(.+)$ ]]; then
      slug="${BASH_REMATCH[1]}"
    elif [[ $remote =~ ^[^@]+@[^:]+:(.+)$ ]]; then
      slug="${BASH_REMATCH[1]}"
    else
      slug="$remote"
    fi
  fi
  [[ $slug =~ ^[^/]+/[^/]+$ ]] || gitea_die "cannot determine owner/repo (got '$slug'); pass owner/repo or set GITEA_REPO"
  printf '%s' "$slug"
}

gitea_repo_path() {
  printf '/repos/%s' "$(gitea_repo)"
}

# Percent-encode one value (for query strings and path segments).
gitea_encode() {
  jq -rn --arg v "$1" '$v|@uri'
}

# Call the API. Usage: gitea_api METHOD PATH [JSON_BODY]
# Prints the response body; exits non-zero with the API error message on failure.
gitea_api() {
  local method="$1" path="$2" data="${3:-}" url body code token
  gitea_require curl
  gitea_require jq
  url=$(gitea_url)
  token=$(gitea_token)
  [[ $path == http* ]] || url="$url/api/v1$path"
  body=$(mktemp)
  local args=(-sS --max-time "${GITEA_TIMEOUT:-120}" -X "$method"
    -H "Authorization: token $token" -H "Accept: application/json")
  [[ -n $data ]] && args+=(-H "Content-Type: application/json" --data-binary "$data")
  code=$(curl "${args[@]}" -o "$body" -w '%{http_code}' "$url") || {
    rm -f "$body"
    gitea_die "request failed: $method $path"
  }
  if [[ $code -lt 200 || $code -ge 300 ]]; then
    printf 'gitea: %s %s -> HTTP %s\n' "$method" "$path" "$code" >&2
    if [[ -s $body ]]; then
      jq -r 'if type == "object" then (.message // (.errors // empty) | tostring) else tostring end' \
        "$body" 2>/dev/null >&2 || cat "$body" >&2
      printf '\n' >&2
    fi
    rm -f "$body"
    exit 1
  fi
  [[ -s $body ]] && cat "$body"
  rm -f "$body"
}

# Fetch a text (non-JSON) endpoint, e.g. Actions job logs.
gitea_api_text() {
  local path="$1" url body code token
  url=$(gitea_url)
  token=$(gitea_token)
  [[ $path == http* ]] || url="$url/api/v1$path"
  body=$(mktemp)
  code=$(curl -sS --max-time "${GITEA_TIMEOUT:-120}" \
    -H "Authorization: token $token" -H "Accept: text/plain" \
    -o "$body" -w '%{http_code}' "$url") || {
    rm -f "$body"
    gitea_die "request failed: $path"
  }
  if [[ $code -lt 200 || $code -ge 300 ]]; then
    printf 'gitea: GET %s -> HTTP %s\n' "$path" "$code" >&2
    rm -f "$body"
    exit 1
  fi
  cat "$body"
  rm -f "$body"
}

# Download a binary endpoint (artifacts, run log archives) to a file.
gitea_api_download() {
  local path="$1" out="$2" url code token
  url=$(gitea_url)
  token=$(gitea_token)
  [[ $path == http* ]] || url="$url/api/v1$path"
  code=$(curl -sS -L --max-time "${GITEA_TIMEOUT:-300}" \
    -H "Authorization: token $token" \
    -o "$out" -w '%{http_code}' "$url") || gitea_die "download failed: $path"
  [[ $code -ge 200 && $code -lt 300 ]] || gitea_die "download $path -> HTTP $code"
}

# HTTP status code only, for optional capability probes (never exits on 4xx).
gitea_http_code() {
  local method="$1" path="$2" url token
  url=$(gitea_url)
  token=$(gitea_token)
  [[ $path == http* ]] || url="$url/api/v1$path"
  curl -sS -o /dev/null -w '%{http_code}' -X "$method" \
    -H "Authorization: token $token" -H "Accept: application/json" "$url" || true
}

# Run a podman command, transparently applying the sandbox workaround when the
# default runtime directory is read-only (restricted sandbox) or plain podman fails.
gitea_podman() {
  command -v podman >/dev/null 2>&1 || gitea_die "podman not found"
  if [[ -z ${_GITEA_PODMAN_READY:-} ]]; then
    _GITEA_PODMAN_READY=1
    if ! podman ps -q >/dev/null 2>&1; then
      local rt
      rt=$(mktemp -d "${TMPDIR:-/tmp}/gitea-podman.XXXXXX")
      export XDG_RUNTIME_DIR="$rt"
      export CONTAINER_HOST="unix://${PODMAN_SOCKET:-/run/user/$(id -u)/podman/podman.sock}"
      _GITEA_PODMAN_RUNTIME_DIR="$rt"
      if [[ -z ${_GITEA_PODMAN_TRAP:-} ]]; then
        _GITEA_PODMAN_TRAP=1
        trap '[[ -n ${_GITEA_PODMAN_RUNTIME_DIR:-} ]] && rm -rf "$_GITEA_PODMAN_RUNTIME_DIR"' EXIT
      fi
    fi
  fi
  podman "$@"
}

# Print the name of a running container; args: exact-candidate...
gitea_container() {
  local name
  for name in "$@"; do
    if gitea_podman ps --format '{{.Names}}' 2>/dev/null | grep -qx "$name"; then
      printf '%s' "$name"
      return 0
    fi
  done
  return 1
}

# True when the current token can call an admin endpoint (all-scope tokens can).
gitea_is_admin() {
  [[ $(gitea_http_code GET /admin/actions/runners) == 200 ]]
}

# Restricted sandbox shells map /etc/ssh/ssh_config.d to files ssh refuses to read
# ("Bad owner or permissions"). Fall back to the user's ~/.ssh/config only.
gitea_git_ssh_setup() {
  [[ -n ${_GITEA_SSH_SETUP:-} ]] && return 0
  _GITEA_SSH_SETUP=1
  command -v ssh >/dev/null 2>&1 || return 0
  local host=gitea.example.com
  if [[ $GITEA_SSH_BASE =~ ^ssh://[^@]*@([^:/]+) ]]; then
    host=${BASH_REMATCH[1]}
  fi
  if ssh -G "$host" >/dev/null 2>&1; then
    return 0
  fi
  if [[ -r $HOME/.ssh/config ]]; then
    export GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -F $HOME/.ssh/config}"
    gitea_note "note: system ssh config is unreadable here; using GIT_SSH_COMMAND='$GIT_SSH_COMMAND'"
  fi
}

gitea_repo_web_url() {
  local repo
  repo=$(gitea_repo)
  printf '%s/%s' "$(gitea_url)" "$repo"
}

# Cheap token-presence check; never validates and never exits.
gitea_token_available() {
  if [[ -n ${GITEA_TOKEN:-} ]]; then return 0; fi
  if [[ -n ${GITEA_TOKEN_FILE:-} && -r ${GITEA_TOKEN_FILE:-} ]]; then return 0; fi
  if [[ -r $GITEA_CONFIG_DIR/token ]]; then return 0; fi
  if command -v secret-tool >/dev/null 2>&1 &&
    secret-tool lookup service gitea-local username "${GITEA_USER:-yotam}" >/dev/null 2>&1; then
    return 0
  fi
  return 1
}
