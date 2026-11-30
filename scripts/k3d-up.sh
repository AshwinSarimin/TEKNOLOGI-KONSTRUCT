#!/usr/bin/env bash
# Create (or start) the Konstruct hub and workload k3d clusters on this Mac.
# Safe to run again: an existing cluster is started, not recreated.
# Usage: scripts/k3d-up.sh
set -euo pipefail

HUB="k3d-teknologi-hub-cluster"
WORKLOAD="k3d-teknologi-workload-cluster"
PROXY_ARG='--kube-proxy-arg=proxy-mode=ipvs@server:*'

for tool in colima docker k3d kubectl; do
  command -v "$tool" >/dev/null || { echo "Missing tool: $tool (see README Prerequisites)"; exit 1; }
done

docker info >/dev/null 2>&1 || { echo "Docker is not reachable. Start Colima first (README: Colima)."; exit 1; }
echo "Docker context: $(docker context show)"

up() {
  local name="$1" api="$2" http="$3" https="$4"
  if k3d cluster get "$name" >/dev/null 2>&1; then
    echo "Cluster $name exists, starting it"
    k3d cluster start "$name"
  else
    k3d cluster create "$name" --api-port "$api" --servers 1 \
      -p "$http:80@loadbalancer" -p "$https:443@loadbalancer" \
      --k3s-arg "$PROXY_ARG"
  fi
}

up "$HUB" 6550 8080 443
up "$WORKLOAD" 6551 9080 9443

kubectl config get-contexts "k3d-$HUB" "k3d-$WORKLOAD"
