#!/bin/sh
# Installs or updates Homestream: curl -fsSL https://raw.githubusercontent.com/ulaskavuncuoglu/homestream/main/install.sh | sh
# Run it again to update. Settings and history stay.
set -eu

REPO="${HOMESTREAM_REPO:-ulaskavuncuoglu/homestream}"
DIR="${HOMESTREAM_DIR:-$HOME/homestream}"
say() { printf '%s\n' "$*"; }

if ! command -v docker >/dev/null 2>&1; then
  if [ "$(uname)" = Linux ]; then
    say "Docker is not installed. Installing it with Docker's own script (get.docker.com)..."
    curl -fsSL https://get.docker.com | sh
  else
    say "Docker is needed. Install Docker Desktop from https://docs.docker.com/get-docker/ and run this again."
    exit 1
  fi
fi
SUDO=""
docker info >/dev/null 2>&1 || SUDO="sudo" # a fresh Docker may need sudo until you log in again
$SUDO docker compose version >/dev/null 2>&1 || { say "Docker Compose is missing. Update Docker and run this again."; exit 1; }

# This machine's address on the home network: the TV plays from it.
if [ "$(uname)" = Darwin ]; then
  IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"
else
  IP="$(ip route get 1.1.1.1 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "src") print $(i + 1)}' | head -n 1)"
fi

mkdir -p "$DIR"
cd "$DIR"
curl -fsSL "https://raw.githubusercontent.com/$REPO/main/compose.yaml" -o compose.yaml
# First run only: take the default ports, or the next free one (macOS's AirPlay Receiver holds 7000).
busy() {
  if command -v ss >/dev/null 2>&1; then ss -ltnH "sport = :$1" | grep -q .
  else lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; fi
}
free() { p="$1"; while busy "$p"; do p=$((p + 1)); done; printf '%s' "$p"; }
if [ ! -f .env ]; then
  printf 'HOST_IP=%s\nUPDATE_REPO=%s\nAPP_IMAGE=ghcr.io/%s:latest\nAPP_PORT=%s\nHTTPS_PORT=%s\nTS_PORT=%s\n' \
    "$IP" "$REPO" "$(printf '%s' "$REPO" | tr '[:upper:]' '[:lower:]')" "$(free 7000)" "$(free 7443)" "$(free 8090)" > .env
fi

$SUDO docker compose pull
$SUDO docker compose up -d --no-build --remove-orphans

PORT="$(sed -n 's/^APP_PORT=//p' .env)"
say ""
say "Homestream is running. Open the panel and finish the setup there:"
say "  http://${IP:-<this machine>}:${PORT:-7000}"
