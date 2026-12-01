#!/usr/bin/env bash
# Bootstrap Konstruct on the two k3d clusters created by scripts/k3d-up.sh:
# Argo CD on both clusters, the GitHub App repository credentials, the ESO
# Key Vault credentials, then the root Applications in bootstrap/.
#
# Secrets are read from Azure Key Vault with your `az login` session and are
# never printed or written outside a private temp directory.
# Safe to run again: every step creates or updates.
#
# Usage: scripts/bootstrap.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

HUB_CTX="k3d-k3d-teknologi-hub-cluster"
WORKLOAD_CTX="k3d-k3d-teknologi-workload-cluster"
ARGOCD_CHART_VERSION="10.9.2"
REPO_URL="https://github.com/AshwinSarimin/TEKNOLOGI-KONSTRUCT.git"

PLATFORM_CONFIG="tenants/platform/kratix/base/configs/workload/platform-config.yaml"
STORE="tenants/platform/external-secrets/base/configs/cluster-secret-store.yaml"

value() { awk -v k="$1:" '$1 == k { gsub(/"/, "", $2); print $2; exit }' "$2"; }

TENANT_ID="$(value azureTenantId "$PLATFORM_CONFIG")"
CLOUD_CLIENT_ID="$(value cloudClientId "$PLATFORM_CONFIG")"
SUBSCRIPTION_ID="$(value cloudSubscriptionId "$PLATFORM_CONFIG")"
KV_NAME="$(value vaultUrl "$STORE" | sed -E 's#https://([^.]+)\..*#\1#')"

for v in TENANT_ID CLOUD_CLIENT_ID SUBSCRIPTION_ID KV_NAME; do
  [ -n "${!v}" ] || { echo "Could not read $v from the repo config"; exit 1; }
done

for tool in az helm kubectl; do
  command -v "$tool" >/dev/null || { echo "Missing tool: $tool (see README Prerequisites)"; exit 1; }
done

for ctx in "$HUB_CTX" "$WORKLOAD_CTX"; do
  kubectl --context "$ctx" get nodes >/dev/null || { echo "Cluster $ctx is not reachable. Run scripts/k3d-up.sh first."; exit 1; }
done

az account show >/dev/null 2>&1 || { echo "Not logged in to Azure. Run: az login --tenant $TENANT_ID"; exit 1; }

echo "== Preflight: cloud service principal credential expiry"
az ad app credential list --id "$CLOUD_CLIENT_ID" --query "[].endDateTime" -o tsv

SECRETS="$(mktemp -d)"
chmod 700 "$SECRETS"
trap 'rm -rf "$SECRETS"' EXIT

# Command substitution drops the trailing newline az adds, so IDs stay clean
# integers in the Secret; a multi-line private key keeps its inner newlines.
kv() {
  local v
  v="$(az keyvault secret show --subscription "$SUBSCRIPTION_ID" --vault-name "$KV_NAME" \
    --name "$1" --query value -o tsv)"
  [ -n "$v" ] || { echo "Key Vault secret $1 is empty or unreadable"; exit 1; }
  printf '%s\n' "$v" > "$SECRETS/$2"
  [ "$2" = github-app-private-key ] || printf '%s' "$v" > "$SECRETS/$2"
}

echo "== Reading bootstrap secrets from Key Vault $KV_NAME"
kv platform-github-app-id github-app-id
kv platform-github-app-installation-id github-app-installation-id
kv platform-github-app-private-key github-app-private-key
kv platform-cloud-client-secret cloud-client-secret

apply_secret() { kubectl --context "$1" apply -f - >/dev/null; }

for side in hub workload; do
  if [ "$side" = hub ]; then ctx="$HUB_CTX"; else ctx="$WORKLOAD_CTX"; fi
  echo "== $side: Argo CD $ARGOCD_CHART_VERSION"
  helm upgrade --install argocd argo-cd \
    --repo https://argoproj.github.io/argo-helm \
    --version "$ARGOCD_CHART_VERSION" \
    -n argocd --create-namespace \
    --set 'server.extraArgs[0]=--insecure' \
    -f tenants/platform/argocd/base/helm-values.yaml \
    -f "tenants/platform/argocd/overlays/dev/$side/helm-values.yaml" \
    --kube-context "$ctx" >/dev/null
  kubectl --context "$ctx" -n argocd wait --for=condition=available \
    deployment/argocd-server --timeout=300s

  echo "== $side: GitHub App repository credentials"
  kubectl --context "$ctx" -n argocd create secret generic github-app-creds \
    --from-literal=type=git \
    --from-literal=url="$REPO_URL" \
    --from-file=githubAppID="$SECRETS/github-app-id" \
    --from-file=githubAppInstallationID="$SECRETS/github-app-installation-id" \
    --from-file=githubAppPrivateKey="$SECRETS/github-app-private-key" \
    --dry-run=client -o yaml | apply_secret "$ctx"
  kubectl --context "$ctx" -n argocd label secret github-app-creds \
    argocd.argoproj.io/secret-type=repository --overwrite >/dev/null

  echo "== $side: ESO Key Vault credentials"
  kubectl --context "$ctx" create namespace external-secrets \
    --dry-run=client -o yaml | kubectl --context "$ctx" apply -f - >/dev/null
  kubectl --context "$ctx" -n external-secrets create secret generic azure-kv-credentials \
    --from-literal=clientId="$CLOUD_CLIENT_ID" \
    --from-file=clientSecret="$SECRETS/cloud-client-secret" \
    --from-literal=tenantId="$TENANT_ID" \
    --dry-run=client -o yaml | apply_secret "$ctx"

  echo "== $side: root Application"
  kubectl --context "$ctx" apply -f "bootstrap/k3d-teknologi-$side-cluster.yaml"
done

echo "== Done. Argo CD now syncs everything else; follow it with: scripts/status.sh"
