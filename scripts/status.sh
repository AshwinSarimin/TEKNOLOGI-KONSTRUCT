#!/usr/bin/env bash
# Read-only health overview of both Konstruct clusters. Prints no secrets.
# Usage: scripts/status.sh
set -uo pipefail

for ctx in k3d-k3d-teknologi-hub-cluster k3d-k3d-teknologi-workload-cluster; do
  echo "################ $ctx"
  echo "== Argo CD Applications"
  kubectl --context "$ctx" -n argocd get applications \
    -o custom-columns='NAME:.metadata.name,SYNC:.status.sync.status,HEALTH:.status.health.status,REVISION:.status.sync.revision'
  echo "== ExternalSecrets"
  kubectl --context "$ctx" get externalsecrets -A \
    -o custom-columns='NS:.metadata.namespace,NAME:.metadata.name,READY:.status.conditions[0].status,REASON:.status.conditions[0].reason'
  echo "== Certificates"
  kubectl --context "$ctx" get certificates -A 2>/dev/null
  echo "== Pods not Running/Completed"
  kubectl --context "$ctx" get pods -A --no-headers | awk '$4 != "Running" && $4 != "Completed"'
  echo "== Node memory"
  kubectl --context "$ctx" top nodes 2>/dev/null || echo "(metrics not ready yet)"
done
