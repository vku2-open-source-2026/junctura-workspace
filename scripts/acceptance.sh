#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Junctura Contributors
# SPDX-License-Identifier: Apache-2.0
#
# Real-stack acceptance for Workspace issue #27, runnable on the disposable
# host prepared by the orchestrator:
#
#   bash scripts/acceptance.sh              full run, then tear every jx- stack down
#   bash scripts/acceptance.sh --self-check offline validation only; no Docker
#   KEEP_STACKS=1 bash scripts/acceptance.sh
#   SENDER_UNIT=tram-y-te-y RECEIVER_UNIT=benh-vien-x bash scripts/acceptance.sh
#
# SENDER_UNIT/RECEIVER_UNIT/WORKFLOW_ID override the per-pack sample contract;
# SENDER_UNIT_<PACK>/RECEIVER_UNIT_<PACK>/WORKFLOW_ID_<PACK> target one pack.
#
# The script never prints another repository's .env values. DX-OS is started and
# operated only through its isolated `scripts/dev-stack.sh` under the shared
# /tmp/jx-stack.lock, and the operator helper is executed from that worktree so
# DX-OS loads its own environment. Workspace runs as its own Compose project.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
DXOS_DIR=${DXOS_DIR:?set DXOS_DIR to a disposable jx-* worktree of junctura-dxos}
DXOS_PORT=${DXOS_PORT:-18080}
PORTAL_PORT=${PORTAL_PORT:-5180}
TENANT=${JUNCTURA_ACCEPTANCE_TENANT:-production}
COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME:-jx-ws27-acc}
RUN_ID=${RUN_ID:-$(date -u +%Y%m%dT%H%M%SZ)}
EVIDENCE_DIR=${EVIDENCE_DIR:-$ROOT/evidence/$RUN_ID}
SECRET_DIR=${SECRET_DIR:-$ROOT/.junctura/acceptance/$RUN_ID}
PORTAL_ORIGIN=${PORTAL_ORIGIN:-http://127.0.0.1:$PORTAL_PORT}
DXOS_PUBLIC_URL=${DXOS_PUBLIC_URL:-http://127.0.0.1:$DXOS_PORT}
STACK_LOCK=${STACK_LOCK:-/tmp/jx-stack.lock}
KEEP_STACKS=${KEEP_STACKS:-0}
FLOCK=${FLOCK:-flock}
# Optional acceptance contract overrides. The global value applies to every
# pack; `SENDER_UNIT_<PACK>` (uppercased pack id) targets one pack, so a real
# pack with its own units can be exercised without changing the sample defaults.
SENDER_UNIT=${SENDER_UNIT:-}
RECEIVER_UNIT=${RECEIVER_UNIT:-}
WORKFLOW_ID=${WORKFLOW_ID:-}

DXOS_UP=0
WS_UP=0
OVERALL=0
DXOS_PROJECT=$(basename "$DXOS_DIR")
if ! command -v python >/dev/null 2>&1; then
  export PYTHON=${PYTHON:-python3}
fi

usage() {
  sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'
}

die() {
  echo "acceptance: $*" >&2
  exit 2
}

note() {
  printf '%s\n' "$*" | tee -a "$EVIDENCE_DIR/run.log"
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || die "missing command: $1"
}

self_check() {
  require_command node
  require_command bash
  bash -n "$ROOT/scripts/acceptance.sh"
  node --check "$ROOT/scripts/acceptance-lib.mjs"
  node --check "$ROOT/scripts/acceptance-contract.mjs"
  node --check "$ROOT/scripts/acceptance-setup.mjs"
  node --check "$ROOT/scripts/acceptance-run.mjs"
  node --check "$ROOT/scripts/acceptance-report.mjs"
  [[ -f "$ROOT/docs/ACCEPTANCE.md" ]] || die "docs/ACCEPTANCE.md is missing"
  grep -q 'acceptance:results:start' "$ROOT/docs/ACCEPTANCE.md" || die "ACCEPTANCE.md has no results marker"
  for pack in education health; do
    for file in pack.json units.json; do
      [[ -f "$ROOT/examples/packs/$pack/$file" ]] || die "missing examples/packs/$pack/$file"
    done
    compgen -G "$ROOT/examples/packs/$pack/workflows/*.bpmn20.xml" >/dev/null || die "pack $pack has no BPMN"
  done
  if [[ -d "$ROOT/server/node_modules" ]]; then
    node --input-type=module -e "
      import { readPack } from '$ROOT/server/packs.mjs';
      import { planPackInstall } from '$ROOT/scripts/pack-install.mjs';
      import { deriveScenario } from '$ROOT/scripts/acceptance-setup.mjs';
      const seenUsers = new Set();
      for (const pack of ['education', 'health']) {
        const result = await readPack('$ROOT/examples/packs/' + pack);
        if (!result.ok) {
          console.error(result.errors.map(error => error.code).join(', '));
          process.exit(1);
        }
        const planned = await planPackInstall('$ROOT/examples/packs/' + pack);
        if (!planned.ok) {
          console.error('pack plan failed for ' + pack + ': ' + planned.errors.map(error => error.code).join(', '));
          process.exit(1);
        }
        const scenario = deriveScenario(result.pack, { runId: 'selfcheck', packName: pack });
        if (scenario.steps.length < 1 || !scenario.reasoned.reason || !scenario.receiver.username
          || !scenario.steps.some(step => step.stepKey === scenario.reasoned.stepKey)) {
          console.error('scenario derivation failed for ' + pack);
          process.exit(1);
        }
        for (const user of scenario.users) {
          if (seenUsers.has(user.username)) {
            console.error('the same account name is reused across packs: ' + user.username);
            process.exit(1);
          }
          seenUsers.add(user.username);
        }
        console.log('pack OK:', result.pack.manifest.id, result.pack.manifest.version, scenario.steps.length + ' steps');
      }
    "
  else
    echo "self-check: server/node_modules absent; skipped the offline pack reader probe"
  fi
  echo "self-check OK"
  exit 0
}

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  usage
  exit 0
fi
if [[ "${1:-}" == "--self-check" ]]; then
  self_check
fi
[[ $# -eq 0 ]] || die "unknown argument: $1"

require_command node
require_command npm
require_command docker
require_command flock
require_command timeout
[[ -d "$DXOS_DIR" ]] || die "DXOS_DIR does not exist: $DXOS_DIR"
[[ "$(basename "$DXOS_DIR")" == jx-* ]] || die "DXOS_DIR must be a jx-* disposable worktree"
[[ "$(cd "$DXOS_DIR" && pwd -P)" != "$(cd "$ROOT/.." && pwd -P)/junctura-dxos" ]] || die "refusing to touch the shared junctura-dxos checkout"
[[ "$COMPOSE_PROJECT_NAME" == jx-* ]] || die "COMPOSE_PROJECT_NAME must start with jx-"
[[ "$TENANT" == "production" || "$TENANT" == "demo" ]] || die "JUNCTURA_ACCEPTANCE_TENANT must be production or demo"
[[ "$DXOS_PORT" =~ ^[0-9]{1,5}$ ]] || die "DXOS_PORT must be a port number"
[[ "$PORTAL_PORT" =~ ^[0-9]{1,5}$ ]] || die "PORTAL_PORT must be a port number"
[[ "$RUN_ID" =~ ^[A-Za-z0-9-]{1,32}$ ]] || die "RUN_ID must be 1-32 letters, digits or hyphens"
[[ "$PORTAL_PORT" != "5190" && "$DXOS_PORT" != "5190" && "$DXOS_PORT" != "$PORTAL_PORT" ]] \
  || die "DXOS_PORT, PORTAL_PORT and the backend port 5190 must be distinct"

mkdir -p "$EVIDENCE_DIR" "$SECRET_DIR"
chmod 700 "$SECRET_DIR"
: >"$EVIDENCE_DIR/run.log"
export EVIDENCE_DIR SECRET_DIR

dxos_run() {
  ( cd "$DXOS_DIR" && COMPOSE_PROJECT_NAME="$DXOS_PROJECT" \
      COMPOSE_FILE="compose.yaml:infra/openbao/compose.bootstrap.yaml" \
      DEV_STACK_PORT="$DXOS_PORT" \
      "$FLOCK" "$STACK_LOCK" "$@" )
}

dxos_npm() {
  dxos_run npm run --silent "$@"
}

compose() {
  docker compose --project-name "$COMPOSE_PROJECT_NAME" --project-directory "$ROOT" \
    -f "$SECRET_DIR/compose.yaml" "$@"
}

wait_portal() {
  local deadline=$((SECONDS + 180))
  while (( SECONDS < deadline )); do
    if node -e 'fetch(process.argv[1], { signal: AbortSignal.timeout(5000) }).then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))' \
      "$PORTAL_ORIGIN/api/pack"; then
      return 0
    fi
    sleep 2
  done
  return 1
}

write_override() {
  local pack_dir=$1
  sed "s#^:5180#http://127.0.0.1:${PORTAL_PORT}#" "$ROOT/Caddyfile" >"$SECRET_DIR/Caddyfile"
  cat >"$SECRET_DIR/compose.yaml" <<YAML
# Generated by scripts/acceptance.sh for this disposable run only. It uses the
# repository Dockerfiles and keeps DX-OS on the host loopback, so the backend's
# development loopback rule stays intact without publishing extra ports.
services:
  portal:
    build:
      context: "$ROOT"
      dockerfile: Dockerfile
    image: junctura-workspace-portal:$COMPOSE_PROJECT_NAME
    init: true
    network_mode: host
    restart: "no"
    environment:
      JUNCTURA_UPSTREAM: "$DXOS_PUBLIC_URL"
      PORTAL_API_UPSTREAM: "http://127.0.0.1:5190"
    volumes:
      - "$SECRET_DIR/Caddyfile:/etc/caddy/Caddyfile:ro"
      - "$SECRET_DIR/config.json:/srv/portal/config.json:ro"
  api:
    build:
      context: "$ROOT"
      dockerfile: server/Dockerfile
    image: junctura-workspace-portal-api:$COMPOSE_PROJECT_NAME
    init: true
    network_mode: host
    restart: "no"
    env_file:
      - "$SECRET_DIR/portal-api.env"
    environment:
      HOST: "127.0.0.1"
      PORT: "5190"
      JUNCTURA_PACK_DIR: "/packs/current"
    volumes:
      - "$pack_dir:/packs/current:ro"
YAML
}

collect_environment() {
  {
    echo "run_id=$RUN_ID"
    echo "date_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "workspace_commit=$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
    echo "dxos_commit=$(git -C "$DXOS_DIR" rev-parse HEAD 2>/dev/null || echo unknown)"
    echo "node=$(node --version)"
    echo "docker=$(docker --version 2>/dev/null | head -1 || echo unknown)"
    echo "compose=$(docker compose version --short 2>/dev/null || echo unknown)"
    echo "tenant=$TENANT"
    echo "portal_origin=$PORTAL_ORIGIN"
    echo "dxos_public_url=$DXOS_PUBLIC_URL"
    echo "compose_project=$COMPOSE_PROJECT_NAME"
  } >"$EVIDENCE_DIR/environment.txt"
}

record_result() {
  local level=$1
  local role=$2
  local outcome=$3
  local detail=$4
  printf '%s\t%s\t%s\t%s\n' "$level" "$role" "$outcome" "$detail" >>"$EVIDENCE_DIR/results.tsv"
}

cleanup() {
  local status=$?
  cleanup_acceptance_admins
  if [[ "$KEEP_STACKS" != "1" ]]; then
    if [[ "$WS_UP" == "1" ]]; then
      compose logs --no-color >"$EVIDENCE_DIR/workspace-final.log" 2>&1 || true
      compose down --volumes --remove-orphans >"$EVIDENCE_DIR/workspace-down.log" 2>&1 || true
      WS_UP=0
    fi
    if [[ "$DXOS_UP" == "1" ]]; then
      dxos_run bash scripts/dev-stack.sh down >"$EVIDENCE_DIR/dxos-down.log" 2>&1 || true
      DXOS_UP=0
    fi
  fi
  if [[ -f "$ROOT/scripts/acceptance-report.mjs" ]]; then
    node "$ROOT/scripts/acceptance-report.mjs" --evidence "$EVIDENCE_DIR" --doc "$ROOT/docs/ACCEPTANCE.md" \
      --run-id "$RUN_ID" >>"$EVIDENCE_DIR/report.log" 2>&1 || true
  fi
  exit "$status"
}
trap cleanup EXIT

ensure_server_dependencies() {
  if [[ ! -d "$ROOT/server/node_modules" ]]; then
    note "installing the backend dependencies once for the operator helper"
    npm --prefix "$ROOT/server" ci --prefer-offline --no-audit --no-fund | tee -a "$EVIDENCE_DIR/npm-server-ci.log"
  fi
}

start_dxos() {
  note "Level 1: starting DX-OS from $DXOS_DIR"
  if dxos_run bash scripts/dev-stack.sh up 2>&1 | tee -a "$EVIDENCE_DIR/dxos-up.log"; then
    DXOS_UP=1
  else
    DXOS_UP=1
    return 1
  fi
  dxos_npm healthcheck 2>&1 | tee -a "$EVIDENCE_DIR/dxos-healthcheck.log"
  record_result "1" "DX-OS" "PASS" "healthcheck /health và /ready"
  if dxos_run timeout 900 npm run --silent test:integration 2>&1 | tee -a "$EVIDENCE_DIR/dxos-smoke.log"; then
    record_result "1" "DX-OS" "PASS" "npm run test:integration (smoke có sẵn)"
  else
    record_result "1" "DX-OS" "FAIL" "npm run test:integration (smoke có sẵn)"
    return 1
  fi
  dxos_npm healthcheck 2>&1 | tee -a "$EVIDENCE_DIR/dxos-healthcheck-after-smoke.log"
}

provision_identity() {
  note "provisioning the demo Directory and the operator/approver accounts"
  dxos_npm directory:provision -- --tenant "$TENANT" 2>&1 | tee -a "$EVIDENCE_DIR/dxos-directory-provision.log"
  dxos_npm env:provision -- --tenants "$TENANT" --base "$DXOS_PUBLIC_URL" 2>&1 | tee -a "$EVIDENCE_DIR/dxos-env-provision.log"
}

bootstrap_workspace_app() {
  note "bootstrapping the Workspace application client and portal environment"
  dxos_run node --env-file=.env "$ROOT/scripts/acceptance-setup.mjs" \
    --mode bootstrap --run-id "$RUN_ID" --tenant "$TENANT" \
    --base-url "$DXOS_PUBLIC_URL" --state-dir "$EVIDENCE_DIR" --secret-dir "$SECRET_DIR" \
    --pack-dir "$ROOT/examples/packs/education" --portal-env "$SECRET_DIR/portal-api.env" \
    --portal-origin "$PORTAL_ORIGIN" --dxos-dir "$DXOS_DIR" 2>&1 | tee -a "$EVIDENCE_DIR/setup-bootstrap.log"
}

# Append the optional contract overrides to the array named by $2.
pack_contract_args() {
  local pack=$1
  local -n out=$2
  local upper
  upper=$(printf '%s' "$pack" | tr '[:lower:]-' '[:upper:]_')
  local sender receiver workflow
  sender=$(eval "printf '%s' \"\${SENDER_UNIT_${upper}:-$SENDER_UNIT}\"")
  receiver=$(eval "printf '%s' \"\${RECEIVER_UNIT_${upper}:-$RECEIVER_UNIT}\"")
  workflow=$(eval "printf '%s' \"\${WORKFLOW_ID_${upper}:-$WORKFLOW_ID}\"")
  [[ -n "$sender" ]] && out+=(--sender-unit "$sender")
  [[ -n "$receiver" ]] && out+=(--receiver-unit "$receiver")
  [[ -n "$workflow" ]] && out+=(--workflow-id "$workflow")
  return 0
}

setup_pack() {
  local pack=$1
  local dir=$2
  local PACK_ARGS=()
  pack_contract_args "$pack" PACK_ARGS
  note "installing and configuring pack $pack from $dir${PACK_ARGS[*]:+ (${PACK_ARGS[*]})}"
  dxos_run node --env-file=.env "$ROOT/scripts/acceptance-setup.mjs" \
    --mode pack --run-id "$RUN_ID" --tenant "$TENANT" \
    --base-url "$DXOS_PUBLIC_URL" --state-dir "$EVIDENCE_DIR" --secret-dir "$SECRET_DIR" \
    --pack-name "$pack" --pack-dir "$dir" --portal-env "$SECRET_DIR/portal-api.env" \
    --portal-origin "$PORTAL_ORIGIN" --dxos-dir "$DXOS_DIR" "${PACK_ARGS[@]}" 2>&1 \
    | tee -a "$EVIDENCE_DIR/setup-$pack.log"
}

cleanup_acceptance_admins() {
  if [[ "$DXOS_UP" != "1" || ! -f "$SECRET_DIR/created-users.json" ]]; then
    return 0
  fi
  dxos_run node --env-file=.env "$ROOT/scripts/acceptance-setup.mjs" \
    --mode cleanup --run-id "$RUN_ID" --tenant "$TENANT" \
    --base-url "$DXOS_PUBLIC_URL" --state-dir "$EVIDENCE_DIR" --secret-dir "$SECRET_DIR" \
    --pack-dir "$ROOT/examples/packs/education" --portal-env "$SECRET_DIR/portal-api.env" \
    --portal-origin "$PORTAL_ORIGIN" --dxos-dir "$DXOS_DIR" 2>&1 \
    | tee -a "$EVIDENCE_DIR/setup-cleanup.log" || true
}

start_workspace() {
  local pack=$1
  local dir=$2
  write_override "$dir"
  note "starting the Workspace Compose project $COMPOSE_PROJECT_NAME for pack $pack"
  if compose up -d --build 2>&1 | tee -a "$EVIDENCE_DIR/workspace-up-$pack.log"; then
    WS_UP=1
  else
    WS_UP=1
    return 1
  fi
  if ! wait_portal; then
    compose logs --no-color >"$EVIDENCE_DIR/workspace-failure-$pack.log" 2>&1 || true
    die "the Workspace portal did not answer on $PORTAL_ORIGIN"
  fi
  compose logs --no-color >"$EVIDENCE_DIR/workspace-$pack.log" 2>&1 || true
  record_result "2" "Workspace" "PASS" "Compose project $COMPOSE_PROJECT_NAME phục vụ $pack"
}

run_full() {
  local pack=$1
  node "$ROOT/scripts/acceptance-run.mjs" --phase full --base "$PORTAL_ORIGIN" \
    --state "$EVIDENCE_DIR/state-$pack.json" --users "$SECRET_DIR/users-$pack.json" \
    --session "$EVIDENCE_DIR/session-$pack.json" --evidence "$EVIDENCE_DIR" 2>&1 | tee -a "$EVIDENCE_DIR/scenario-$pack.log"
}

run_verify() {
  local label=$1
  local state=$2
  local session=$3
  local users=$4
  node "$ROOT/scripts/acceptance-run.mjs" --phase verify --base "$PORTAL_ORIGIN" \
    --state "$state" --users "$users" --session "$session" --evidence "$EVIDENCE_DIR" \
    --label "$label" 2>&1 | tee -a "$EVIDENCE_DIR/verify-$label.log"
}

main() {
  collect_environment
  : >"$EVIDENCE_DIR/results.tsv"
  ensure_server_dependencies
  start_dxos
  provision_identity
  bootstrap_workspace_app
  record_result "2" "Operator" "PASS" "DX-OS provision + app enrollment + portal env"

  setup_pack education "$ROOT/examples/packs/education"
  start_workspace education "$ROOT/examples/packs/education"
  if run_full education; then
    record_result "2" "Giáo dục" "PASS" "kịch bản đầy đủ trên gói Giáo dục"
  else
    record_result "2" "Giáo dục" "FAIL" "kịch bản gói Giáo dục có kiểm tra không đạt (xem evidence)"
    OVERALL=1
  fi

  compose down >"$EVIDENCE_DIR/workspace-down-education.log" 2>&1 || true
  WS_UP=0
  setup_pack health "$ROOT/examples/packs/health"
  start_workspace health "$ROOT/examples/packs/health"
  if run_full health; then
    record_result "2" "Y tế" "PASS" "kịch bản đầy đủ trên gói Y tế"
  else
    record_result "2" "Y tế" "FAIL" "kịch bản gói Y tế có kiểm tra không đạt (xem evidence)"
    OVERALL=1
  fi

  note "recreating the Workspace containers while keeping DX-OS"
  compose down >"$EVIDENCE_DIR/workspace-down-recreate.log" 2>&1 || true
  WS_UP=0
  write_override "$ROOT/examples/packs/health"
  WS_UP=1
  compose up -d 2>&1 | tee -a "$EVIDENCE_DIR/workspace-up-recreate.log"
  wait_portal || die "the recreated Workspace portal did not answer"
  if [[ -f "$EVIDENCE_DIR/session-health.json" ]] && run_verify "recreate" "$EVIDENCE_DIR/state-health.json" \
      "$EVIDENCE_DIR/session-health.json" "$SECRET_DIR/users-health.json"; then
    record_result "3" "Workspace" "PASS" "down/up giữ DX-OS; dữ liệu hồ sơ, tệp, tài liệu, tin, audit còn nguyên"
  else
    record_result "3" "Workspace" "FAIL" "không đối chiếu được sau khi dựng lại container"
    OVERALL=1
  fi

  note "bumping the Health pack version and keeping the old case data readable"
  local BUMP_ARGS=()
  pack_contract_args health BUMP_ARGS
  dxos_run node --env-file=.env "$ROOT/scripts/acceptance-setup.mjs" \
    --mode bump --run-id "$RUN_ID" --tenant "$TENANT" --pack-name health \
    --base-url "$DXOS_PUBLIC_URL" --state-dir "$EVIDENCE_DIR" --secret-dir "$SECRET_DIR" \
    --pack-dir "$ROOT/examples/packs/health" --portal-env "$SECRET_DIR/portal-api.env" \
    --portal-origin "$PORTAL_ORIGIN" --dxos-dir "$DXOS_DIR" "${BUMP_ARGS[@]}" 2>&1 \
    | tee -a "$EVIDENCE_DIR/setup-bump.log"
  local bump_dir
  bump_dir=$(node -e 'const fs=require("node:fs"); const s=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); process.stdout.write(s.pack.dir);' "$EVIDENCE_DIR/state-health-bump.json")
  compose down >"$EVIDENCE_DIR/workspace-down-bump.log" 2>&1 || true
  WS_UP=0
  write_override "$bump_dir"
  WS_UP=1
  compose up -d 2>&1 | tee -a "$EVIDENCE_DIR/workspace-up-bump.log"
  wait_portal || die "the Workspace portal did not answer after the pack version bump"
  if [[ -f "$EVIDENCE_DIR/session-health.json" ]] && run_verify "bump" "$EVIDENCE_DIR/state-health-bump.json" \
      "$EVIDENCE_DIR/session-health.json" "$SECRET_DIR/users-health.json"; then
    record_result "4" "Gói" "PASS" "nâng phiên bản gói Health; dữ liệu cũ vẫn đọc được"
  else
    record_result "4" "Gói" "FAIL" "không đối chiếu được dữ liệu cũ sau khi nâng phiên bản gói"
    OVERALL=1
  fi

  cat >"$EVIDENCE_DIR/level3.md" <<'MD'
### Mức 3 — toàn bộ suite Y tế

**Chưa chạy** — cần Capability Registry và các ứng dụng Tầng 3 của suite Health
(Clinic, Hospital, MyHealth, Pharmacy, Insurance) dựng trên cùng stack. Phạm vi
nghiệm thu này không dựng các ứng dụng đó, nên không ghi kết quả mức 3.
MD
  record_result "5" "Mức 3" "SKIP" "chưa chạy, cần registry/app — không bịa kết quả"
  note "acceptance finished: evidence in $EVIDENCE_DIR"
  return "$OVERALL"
}

main "$@"
