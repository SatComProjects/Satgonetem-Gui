#!/usr/bin/env bash
set -euo pipefail

DATA_DIR="${SATGONETEM_GUI_DATA_DIR:-/data}"
CONFIG_FILE="${SATGONETEM_GUI_GONETEM_CONFIG:-/etc/gonetem/config.yaml}"
NETNS_DIR="${SATGONETEM_GUI_NETNS_DIR:-/run/netns}"
PULL_MODE="${SATGONETEM_GUI_PULL_IMAGES:-core}"
DOCKERD_TIMEOUT="${SATGONETEM_GUI_DOCKERD_TIMEOUT:-60}"
DOCKERD_LOG="${SATGONETEM_GUI_DOCKERD_LOG:-${DATA_DIR}/dockerd.log}"
DOCKERD_PIDFILE="${SATGONETEM_GUI_DOCKERD_PIDFILE:-/var/run/docker.pid}"
DOCKERD_STORAGE_DRIVER="${SATGONETEM_GUI_DOCKERD_STORAGE_DRIVER:-overlay2}"
IMAGE_VERSION="${SATGONETEM_GUI_IMAGE_VERSION:-0.6.0}"

CORE_IMAGES=(
  "mroy31/gonetem-frr:${IMAGE_VERSION}"
  "mroy31/gonetem-host:${IMAGE_VERSION}"
  "mroy31/gonetem-server:${IMAGE_VERSION}"
  "mroy31/gonetem-ovs:${IMAGE_VERSION}"
  "mroy31/gonetem-bmv2:${IMAGE_VERSION}"
  "jariassuarez/sgnt:satellite"
  "jariassuarez/sgnt:ground-station"
)

export SATGONETEM_GUI_HOST="${SATGONETEM_GUI_HOST:-0.0.0.0}"
export SATGONETEM_GUI_PORT="${SATGONETEM_GUI_PORT:-8000}"
export SATGONETEM_GUI_SAVE_ROOT="${SATGONETEM_GUI_SAVE_ROOT:-${DATA_DIR}/projects}"

DOCKERD_PID=""
SERVER_PID=""
GUI_PID=""
SHUTTING_DOWN=0

log() {
  printf '[satgonetem-gui-entrypoint] %s\n' "$*" >&2
}

stop_pid() {
  local name="$1"
  local pid="$2"
  if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
    log "Stopping ${name} (pid ${pid})..."
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
}

cleanup() {
  if [[ "$SHUTTING_DOWN" -eq 1 ]]; then
    return
  fi
  SHUTTING_DOWN=1
  stop_pid "SatGoNetEm GUI" "$GUI_PID"
  stop_pid "gonetem-server" "$SERVER_PID"
  stop_pid "dockerd" "$DOCKERD_PID"
}

on_signal() {
  cleanup
  exit 0
}

trap on_signal SIGTERM SIGINT
trap cleanup EXIT

prepare_dirs() {
  mkdir -p \
    "${DATA_DIR}/workdir" \
    "$(dirname "${DOCKERD_LOG}")" \
    "${SATGONETEM_GUI_SAVE_ROOT}" \
    "${NETNS_DIR}"
}

apply_sysctls() {
  if [[ -f /etc/sysctl.d/99-custom-network.conf ]]; then
    sysctl -p /etc/sysctl.d/99-custom-network.conf >/dev/null 2>&1 || true
  fi
}

start_dockerd() {
  rm -f "${DOCKERD_PIDFILE}" 2>/dev/null || true
  log "Starting inner dockerd (storage-driver=${DOCKERD_STORAGE_DRIVER})..."
  dockerd --storage-driver="${DOCKERD_STORAGE_DRIVER}" >"${DOCKERD_LOG}" 2>&1 &
  DOCKERD_PID=$!

  local elapsed=0
  while ! docker info >/dev/null 2>&1; do
    if ! kill -0 "$DOCKERD_PID" 2>/dev/null; then
      log "ERROR: inner dockerd exited prematurely. Check ${DOCKERD_LOG}."
      cat "${DOCKERD_LOG}" >&2 || true
      exit 1
    fi
    if (( elapsed >= DOCKERD_TIMEOUT )); then
      log "ERROR: inner dockerd did not become ready within ${DOCKERD_TIMEOUT}s."
      exit 1
    fi
    sleep 1
    elapsed=$((elapsed + 1))
  done
  log "Inner dockerd is ready."
}

cleanup_stale_containers() {
  local stale
  stale="$(docker ps -aq --filter status=exited --filter 'name=^/ntm' 2>/dev/null || true)"
  if [[ -n "$stale" ]]; then
    log "Removing stale exited GoNetEm containers..."
    # shellcheck disable=SC2086
    docker rm -f $stale >/dev/null 2>&1 || true
  fi
}

pull_images() {
  local images=()
  case "${PULL_MODE}" in
    none)
      log "Skipping node image pull (SATGONETEM_GUI_PULL_IMAGES=none)."
      return
      ;;
    core|all)
      images=("${CORE_IMAGES[@]}")
      ;;
    *)
      log "WARNING: unknown SATGONETEM_GUI_PULL_IMAGES='${PULL_MODE}'; defaulting to 'core'."
      images=("${CORE_IMAGES[@]}")
      ;;
  esac

  for img in "${images[@]}"; do
    if docker image inspect "$img" >/dev/null 2>&1; then
      log "Image already cached: ${img}"
    else
      log "Pulling node image: ${img}..."
      docker pull "$img"
    fi
  done
}

start_gonetem() {
  log "Starting gonetem-server (config=${CONFIG_FILE})..."
  gonetem-server -conf-file "${CONFIG_FILE}" &
  SERVER_PID=$!
}

start_gui() {
  log "Starting SatGoNetEm GUI on ${SATGONETEM_GUI_HOST}:${SATGONETEM_GUI_PORT}..."
  python -m satgonetem_gui.main &
  GUI_PID=$!
}

prepare_dirs
apply_sysctls
start_dockerd
cleanup_stale_containers
pull_images
start_gonetem
start_gui

set +e
wait -n "$SERVER_PID" "$GUI_PID"
status=$?
set -e
log "A child process exited (status ${status}); shutting down."
exit "${status}"
