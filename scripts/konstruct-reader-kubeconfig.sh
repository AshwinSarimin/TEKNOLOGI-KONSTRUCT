#!/usr/bin/env bash
# Build the read-only kubeconfig for the Konstruct agent: ~/.kube/konstruct-reader.yaml
# (mode 600), with the same context names as the admin contexts, for both
# clusters. Each context uses the ServiceAccount kube-system/konstruct-reader
# (tenants/platform/konstruct-reader, synced by Argo CD) with a one-year token
# from the TokenRequest API. No token is stored in the cluster or printed.
#
# Run it with your own (admin) kubeconfig after scripts/bootstrap.sh, after
# every cluster recreate, and before the token expires.
# Usage: scripts/konstruct-reader-kubeconfig.sh [output file]
set -euo pipefail

OUT="${1:-$HOME/.kube/konstruct-reader.yaml}"
SA="konstruct-reader"
NS="kube-system"
DURATION="8760h"
CONTEXTS=(k3d-k3d-teknologi-hub-cluster k3d-k3d-teknologi-workload-cluster)

command -v kubectl >/dev/null || { echo "Missing tool: kubectl"; exit 1; }

umask 077
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
NEW="$TMP/kubeconfig"

for ctx in "${CONTEXTS[@]}"; do
  kubectl --context "$ctx" -n "$NS" get serviceaccount "$SA" >/dev/null || {
    echo "No $NS/$SA on $ctx yet: wait for the konstruct-reader-configs Application to sync"; exit 1; }

  server="$(kubectl config view --raw --minify --context "$ctx" -o jsonpath='{.clusters[0].cluster.server}')"
  kubectl config view --raw --minify --context "$ctx" \
    -o jsonpath='{.clusters[0].cluster.certificate-authority-data}' | base64 -d > "$TMP/ca.crt"
  token="$(kubectl --context "$ctx" -n "$NS" create token "$SA" --duration "$DURATION")"

  KUBECONFIG="$NEW" kubectl config set-cluster "$ctx" --server "$server" \
    --certificate-authority "$TMP/ca.crt" --embed-certs=true >/dev/null
  KUBECONFIG="$NEW" kubectl config set-credentials "$SA-$ctx" --token "$token" >/dev/null
  KUBECONFIG="$NEW" kubectl config set-context "$ctx" --cluster "$ctx" --user "$SA-$ctx" >/dev/null
  unset token
done
KUBECONFIG="$NEW" kubectl config use-context "${CONTEXTS[0]}" >/dev/null

for ctx in "${CONTEXTS[@]}"; do
  echo "$ctx: $(KUBECONFIG="$NEW" kubectl --context "$ctx" auth whoami -o jsonpath='{.status.userInfo.username}')"
  if KUBECONFIG="$NEW" kubectl --context "$ctx" auth can-i list secrets -A >/dev/null 2>&1; then
    echo "$ctx: the reader can list Secrets; not writing $OUT"; exit 1
  fi
done

mkdir -p "$(dirname "$OUT")"
mv "$NEW" "$OUT"
chmod 600 "$OUT"
echo "Wrote $OUT (token valid for $DURATION)"
