#!/usr/bin/env bash
# Create (or start) the Konstruct hub and workload k3d clusters on this Mac.
# Safe to run again: an existing cluster is started, not recreated.
# Usage: scripts/k3d-up.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

HUB="k3d-teknologi-hub-cluster"
WORKLOAD="k3d-teknologi-workload-cluster"
PROXY_ARG='--kube-proxy-arg=proxy-mode=ipvs@server:*'
OIDC_CONFIG="$ROOT/tenants/platform/headlamp/base/configs/oidc-config.yaml"

# Go runtime limits for the k3s server process (API server, controllers,
# scheduler, kubelet and kine in one binary). Measured on 2026-12-03 before
# these limits: hub 1160 MB RSS, workload 1480 MB. One user, no load.
# - GOGC=50: collect when the heap grows 50% over the live heap, not 100%,
#   so the peak heap is about 1.5x the live heap instead of 2x.
# - GOMEMLIMIT: a soft cap. Above it the Go GC runs more often (at most about
#   half the CPU); it never kills the process. Set above the live heap.
# Verify after a recreate: `docker stats --no-stream` for the server
# containers, and `kubectl top node` for CPU. Raise GOMEMLIMIT if the server
# CPU stays high.
K3S_GOGC="50"
HUB_GOMEMLIMIT="768MiB"
WORKLOAD_GOMEMLIMIT="1024MiB"

for tool in colima docker k3d kubectl; do
  command -v "$tool" >/dev/null || { echo "Missing tool: $tool (see README Prerequisites)"; exit 1; }
done

docker info >/dev/null 2>&1 || { echo "Docker is not reachable. Start Colima first (README: Colima)."; exit 1; }
# The clusters must land in Colima, also on a Mac that has another Docker engine.
CONTEXT="$(docker context show)"
case "$CONTEXT" in
  colima*) echo "Docker context: $CONTEXT" ;;
  *) echo "Docker context is '$CONTEXT', not Colima. Run: docker context use colima"; exit 1 ;;
esac

# Same helper as scripts/bootstrap.sh: the value of "key: value" in a file.
value() { awk -v k="$1:" '$1 == k { gsub(/"/, "", $2); print $2; exit }' "$2"; }

OIDC_ISSUER="$(value issuerUrl "$OIDC_CONFIG")"
OIDC_CLIENT_ID="$(value clientId "$OIDC_CONFIG")"
for v in OIDC_ISSUER OIDC_CLIENT_ID; do
  [ -n "${!v}" ] || { echo "Could not read $v from $OIDC_CONFIG"; exit 1; }
done

# Hub only: the API server trusts Entra ID tokens of the Konstruct app, so
# people (Headlamp, kubectl) act as themselves. Users become oidc:<email>,
# groups oidc:<group object ID> (RBAC in tenants/platform/headlamp).
HUB_ARGS=(
  --env "GOGC=$K3S_GOGC@server:*"
  --env "GOMEMLIMIT=$HUB_GOMEMLIMIT@server:*"
  --k3s-arg "--kube-apiserver-arg=oidc-issuer-url=$OIDC_ISSUER@server:*"
  --k3s-arg "--kube-apiserver-arg=oidc-client-id=$OIDC_CLIENT_ID@server:*"
  --k3s-arg "--kube-apiserver-arg=oidc-username-claim=email@server:*"
  --k3s-arg "--kube-apiserver-arg=oidc-username-prefix=oidc:@server:*"
  --k3s-arg "--kube-apiserver-arg=oidc-groups-claim=groups@server:*"
  --k3s-arg "--kube-apiserver-arg=oidc-groups-prefix=oidc:@server:*"
)

WORKLOAD_ARGS=(
  --env "GOGC=$K3S_GOGC@server:*"
  --env "GOMEMLIMIT=$WORKLOAD_GOMEMLIMIT@server:*"
)

up() {
  local name="$1" api="$2" http="$3" https="$4"
  shift 4
  if k3d cluster get "$name" >/dev/null 2>&1; then
    echo "Cluster $name exists, starting it (API server flags and k3s env apply only at create)"
    k3d cluster start "$name"
  else
    k3d cluster create "$name" --api-port "$api" --servers 1 \
      -p "$http:80@loadbalancer" -p "$https:443@loadbalancer" \
      --k3s-arg "$PROXY_ARG" "$@"
  fi
}

up "$HUB" 6550 8080 443 "${HUB_ARGS[@]}"
up "$WORKLOAD" 6551 9080 9443 "${WORKLOAD_ARGS[@]}"

kubectl config get-contexts "k3d-$HUB" "k3d-$WORKLOAD"
