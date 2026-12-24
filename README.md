# TEKNOLOGI-KONSTRUCT
Complete setup of Kratix platform with ArgoCD, Backstage, Crossplane, and multi-cluster GitOps.

**Repositories**

- [TEKNOLOGI-KONSTRUCT](https://github.com/AshwinSarimin/TEKNOLOGI-KONSTRUCT) - contains source code
- [TEKNOLOGI-KONSTRUCT-STATE](https://github.com/AshwinSarimin/TEKNOLOGI-KONSTRUCT-STATE) - contains workloads manifests created by Kratix

**URLs**
Kratix ArgoCD:   https://argocd.konstruct.teknologik8s.nl
Workload ArgoCD: https://argocd.workload.teknologik8s.nl:9443
Backstage:       https://backstage.konstruct.teknologik8s.nl
Headlamp:        https://headlamp.konstruct.teknologik8s.nl
REST API:        https://rest-api.konstruct.teknologik8s.nl

## Prerequisites

Any Apple Silicon MacBook. Konstruct runs as two k3d clusters (hub and workload)
inside one Colima VM:

- **Colima**: runs a Linux VM with the Docker engine. k3d needs a Docker engine.
- **k3d**: creates k3s clusters as Docker containers in that VM.

Give the Colima VM at least 6 CPUs and 8 GiB of memory (Konstruct uses about
6 GiB; more if other clusters share the VM). Check the usage with
`scripts/status.sh` once everything is running.

```bash
brew install colima docker k3d kubectl helm argocd gh azure-cli jq python3
```

## Another Mac

The GitHub, Azure, Entra, Slack and Key Vault setup under
[One-time Setup](#one-time-setup) is done once for the platform, not per Mac:
every Mac uses the same hostnames, redirect URIs and secrets. On another Mac,
do only [Prerequisites](#prerequisites), [Resolve locally](#resolve-locally) and
[Clusters Bootstrap](#clusters-bootstrap), after `az login` and a clone of this
repository.

All Macs write to the same `TEKNOLOGI-KONSTRUCT-STATE` repository and Azure
subscription. Submit requests from one Mac at a time.

## One-time Setup

### Resolve locally

The URLs need to resolve locally to the k3d load balancers on `127.0.0.1`.
```bash
echo "127.0.0.1 argocd.konstruct.teknologik8s.nl" | sudo tee -a /etc/hosts
echo "127.0.0.1 backstage.konstruct.teknologik8s.nl" | sudo tee -a /etc/hosts
echo "127.0.0.1 headlamp.konstruct.teknologik8s.nl" | sudo tee -a /etc/hosts
echo "127.0.0.1 argocd.workload.teknologik8s.nl" | sudo tee -a /etc/hosts
echo "127.0.0.1 rest-api.konstruct.teknologik8s.nl" | sudo tee -a /etc/hosts
```

The certificates come from Let's Encrypt staging, so browsers warn once and
`curl` needs `-k`.

### Open the apps from another device on the same network

Optional. Skip this to keep the apps on the Mac that runs the clusters only
(see [Colima](#colima)). With these steps, other devices on the same network
(wifi) reach all apps through that Mac.

1. On the cluster Mac, Lima (inside Colima) forwards the four app ports to
   every address of the Mac. Put these rules in
   `~/.colima/_lima/_config/override.yaml` (create it if missing). If that
   file already has `portForwards` rules, for example one that keeps every
   port on `127.0.0.1`, put these four first: Lima uses the first rule that
   matches. The Kubernetes API ports (6550, 6551) stay on `127.0.0.1`.
   ```yaml
   portForwards:
     - {guestIP: 0.0.0.0, guestIPMustBeZero: true, guestPort: 443,  hostIP: 0.0.0.0, proto: tcp}
     - {guestIP: 0.0.0.0, guestIPMustBeZero: true, guestPort: 8080, hostIP: 0.0.0.0, proto: tcp}
     - {guestIP: 0.0.0.0, guestIPMustBeZero: true, guestPort: 9443, hostIP: 0.0.0.0, proto: tcp}
     - {guestIP: 0.0.0.0, guestIPMustBeZero: true, guestPort: 9080, hostIP: 0.0.0.0, proto: tcp}
   ```
   Then restart the VM with `colima stop` and `colima start` (this restarts
   every cluster in it). Check with
   `lsof -nP -iTCP:443,8080,9080,9443 -sTCP:LISTEN`: each port shows
   `*:<port>`. macOS may ask once to allow incoming connections: allow it.
   Colima's `network.hostAddresses` setting is not enough on its own.
2. Find the Mac's address: `ipconfig getifaddr en0`. Give the Mac a fixed
   address in the router (DHCP reservation), or the next step has to be redone
   whenever the address changes.
3. On the other device, point the hostnames at that address (macOS and Linux:
   `/etc/hosts`; Windows: `C:\Windows\System32\drivers\etc\hosts` as
   administrator):
   ```
   <mac-ip> argocd.konstruct.teknologik8s.nl
   <mac-ip> backstage.konstruct.teknologik8s.nl
   <mac-ip> headlamp.konstruct.teknologik8s.nl
   <mac-ip> rest-api.konstruct.teknologik8s.nl
   <mac-ip> argocd.workload.teknologik8s.nl
   ```
4. Use the URLs above. Sign-in with Entra works the same, because the
   redirect goes through the browser of that device.

Anyone on the network can reach the sign-in pages and the REST API; access
still needs an Entra account or an API key.

### GitHub Action

An Azure managed identity is necessary for the GitHub Action workflows to push to the ACR.
I'm using the existing managed identity teknologi-eur1-prd-github-mi.

```bash
# Variables
TENANT_ID="99f9af3a-fd8b-41ec-b487-483a0c562b5c"
SUBSCRIPTION_ID="e229909d-d13f-44aa-ae26-046922d181eb"
RESOURCE_GROUP_NAME="teknologi-eur1-prd-management-rg"
LOCATION="westeurope"
IDENTITY_NAME="teknologi-eur1-prd-github-mi"
GH_USERNAME="AshwinSarimin"
GH_REPO_NAME="TEKNOLOGI-KONSTRUCT"
GH_ENV_NAME="prd"

az login --tenant "$TENANT_ID" --use-device-code

OWNER_ID=$(gh api users/$GH_USERNAME --jq .id)
REPO_ID=$(gh api repos/$GH_USERNAME/$GH_REPO_NAME --jq .id)

# Create federated identity credentials
az identity federated-credential create \
    --resource-group "$RESOURCE_GROUP_NAME" \
    --identity-name "$IDENTITY_NAME" \
    --name "$GH_REPO_NAME" \
    --issuer "https://token.actions.githubusercontent.com" \
    --subject "repo:${GH_USERNAME}/${GH_REPO_NAME}:environment:${GH_ENV_NAME}" \
    --audiences "api://AzureADTokenExchange"

IDENTITY=$(az identity show \
    --name "$IDENTITY_NAME" \
    --resource-group "$RESOURCE_GROUP_NAME" \
    --output json)

# Output subscription id, client id and tenant id
SUBSCRIPTION_ID=$(az account show --query id -o tsv)
CLIENT_ID=$(echo "$IDENTITY" | jq -r '.clientId')
TENANT_ID=$(echo "$IDENTITY" | jq -r '.tenantId')

# Create JSON output
OUTPUT=$(jq -n \
    --arg sub "$SUBSCRIPTION_ID" \
    --arg client "$CLIENT_ID" \
    --arg tenant "$TENANT_ID" \
    '{SUBSCRIPTION_ID: $sub, CLIENT_ID: $client, TENANT_ID: $tenant}')

echo "$OUTPUT"

# Set GitHub secrets
gh auth login

gh secret set SUBSCRIPTION_ID --body "$SUBSCRIPTION_ID" --env "$GH_ENV_NAME" --repo ${GH_USERNAME}/${GH_REPO_NAME}
gh secret set CLIENT_ID --body "$CLIENT_ID" --env "$GH_ENV_NAME" --repo ${GH_USERNAME}/${GH_REPO_NAME}
gh secret set TENANT_ID --body "$TENANT_ID" --env "$GH_ENV_NAME" --repo ${GH_USERNAME}/${GH_REPO_NAME}
```

### Github App

A GitHub App is necessary to connect to a private repo for:
- ArgoCD
- Kratix (write to orchestration repo) 
- Backstage (GitHub Signin and retrieve templates from private repositories)

More information: https://docs.kratix.io/main/reference/statestore/gitstatestore#github-app 

**Create App**
- Developer settings > New GitHub App
  - GitHub App name: TEKNOLOGI-KONSTRUCT
  - Homepage URL
  - Permissions: 
    - Commit statuses: Read-only (Will be used by Backstage to create a PR)
    - Contents: Read and write (Will be used by ArgoCD to read, and by Kratix to write CRD's)
    - Pull request: Read and write (To be used by Kratix)

**Install App on repositories**
- Developer settings > GitHub Apps > TEKNOLOGI-KONSTRUCT
  - Install App
  - Repositories: TEKNOLOGI-KONSTRUCT & TEKNOLOGI-KONSTRUCT-STATE

**Generate a private key**
- https://github.com/settings/apps/teknologi-konstruct
  - Generate a private key

**Create client secret for Backstage**
- https://github.com/settings/apps/TEKNOLOGI-KONSTRUCT

The following data will be stored in the platform configmaps `tenants/platform/kratix/base/configs/workload/platform-config.yaml` and `tenants/platform/backstage/base/configs/platform-config`

- `githubAppId` = [https://github.com/settings/apps/teknologi-konstruct](https://github.com/settings/apps/teknologi-konstruct)
- `githubAppInstallationId` = [https://github.com/settings/installations](https://github.com/settings/installations) > Select App > Check the URL for the installation id.
- `githubAppClientId` = [https://github.com/settings/apps/teknologi-konstruct](https://github.com/settings/apps/teknologi-konstruct) as Backstage's own copy only, Kratix pipelines don't need it.

The following secret data will be stored in Key Vault, so the External Secrets Operator can sync it into the cluster. Note the values below, you'll add them to Key Vault in [KeyVault secrets](#keyvault-secrets).

- PRIVATE_KEY_LOCATION = The location to the private key that is stored locally
- CLIENT_SECRET
- GITHUB_APP_ID = necessary for the GitStateStore
- GITHUB_APP_INSTALLATION_ID = necessary for the GitStateStore

**GitHub Signin**

The GitHub App needs configurations for Backstage to have GitHub signin:
- https://github.com/settings/apps 
- General → Identifying and authorizing users:
  - Enable "Request user authorization (OAuth) during installation" (this is what turns on "Sign in with GitHub App")
  - Add the Callback URL field: https://backstage.konstruct.teknologik8s.nl/api/auth/github/handler/frame

### Azure resources

#### Terraform storage account

The Terraform backend uses the existing storage account `teknologieur1sa` in
`teknologi-eur1-prd-management-rg`, with the `terraform` blob container. These
values are configured for the Kratix pipeline in
`tenants/platform/kratix/base/configs/workload/platform-config.yaml`.
Each storage-account request uses the state key
`storage-account-{appName}-{environment}.tfstate` inside that container. The
backend resource group is separate from `teknologi-eur1-prd-platform-rg`,
which holds the Azure resources created by the platform.

```bash
RESOURCE_GROUP="teknologi-eur1-prd-management-rg"
LOCATION="westeurope"
SA_NAME="teknologieur1sa"
CONTAINER_NAME="terraform"

az storage container create \
  --name "$CONTAINER_NAME" \
  --account-name "$SA_NAME" \
  --auth-mode login

az storage container show \
  --name "$CONTAINER_NAME" \
  --account-name "$SA_NAME" \
  --auth-mode login
```

#### Platform resource group

Promise requests create their Azure resources in `teknologi-eur1-prd-platform-rg`
(see `promises/*/example-request.yaml`). Create it once per subscription:

```bash
az group create --subscription e229909d-d13f-44aa-ae26-046922d181eb \
  --name teknologi-eur1-prd-platform-rg --location westeurope
```

#### Azure KeyVault

The Key Vault `teknologi-eur1-kv` will be used to store secrets

### Service Principals

The following service principals are necessary for the platform, and the secret data will be stored in Key Vault, so the External Secrets Operator can sync it into the cluster. Note the values below, you'll add them to Key Vault in [KeyVault secrets](#keyvault-secrets):

**teknologi-konstruct-acr**
- Pull from ACR from within the cluster

**teknologi-konstruct-cloud**
- Terraform tfstate in Storage Account: teknologieur1sa
- External Secrets Operator access to KeyVault
- Contributor to workload resource group(s) to create the resources with Terraform/Crossplane

**teknologi-konstruct-authentication**
- Backstage Entra sign-in provider
- ArgoCD Entra sign-in provider


```bash
ACRSPNAME="teknologi-konstruct-acr"
CLOUDSPNAME="teknologi-konstruct-cloud"
AUTHSPNAME="teknologi-konstruct-authentication"
ACRNAME="teknologieur1acr"
RESOURCE_GROUP="teknologi-eur1-prd-management-rg"
SA_NAME="teknologieur1sa"
KV_NAME="teknologi-eur1-kv"

## teknologi-konstruct-acr
ACR_REGISTRY_ID=$(az acr show --name "$ACRNAME" --query id --output tsv)

ACR_SP=$(az ad sp create-for-rbac \
  --name "$ACRSPNAME" \
  --scopes $ACR_REGISTRY_ID \
  --role acrpull \
  --output json)

ACR_SP_CLIENT_ID=$(echo $ACR_SP | jq -r '.appId')
ACR_SP_PASSWORD=$(echo $ACR_SP | jq -r '.password')

## teknologi-konstruct-cloud

CLOUD_SP=$(az ad sp create-for-rbac \
  --name "$CLOUDSPNAME" \
  --skip-assignment \
  --output json)

CLOUD_SP_CLIENT_ID=$(echo $CLOUD_SP | jq -r '.appId')
CLOUD_SP_PASSWORD=$(echo $CLOUD_SP | jq -r '.password')

# Role assignment 1: Terraform tfstate backend
STORAGE_ACCOUNT_ID=$(az storage account show \
  --name "$SA_NAME" \
  --resource-group "$RESOURCE_GROUP" \
  --query id -o tsv)

az role assignment create \
  --assignee "$CLOUD_SP_CLIENT_ID" \
  --role "Storage Blob Data Contributor" \
  --scope "$STORAGE_ACCOUNT_ID"

# Role assignment 2: ESO reads secrets from Key Vault
KEY_VAULT_ID=$(az keyvault show \
  --name "$KV_NAME" \
  --resource-group "$RESOURCE_GROUP" \
  --query id -o tsv)

az role assignment create \
  --assignee "$CLOUD_SP_CLIENT_ID" \
  --role "Key Vault Secrets User" \
  --scope "$KEY_VAULT_ID"

# Role assignment 3: Contributor on subcription level for Terraform and Crossplane
az role assignment create \
  --assignee "$CLOUD_SP_CLIENT_ID" \
  --role Contributor \
  --scope /subscriptions/e229909d-d13f-44aa-ae26-046922d181eb

## teknologi-konstruct-authentication

AUTH_SP=$(az ad app create \
  --display-name "$AUTHSPNAME" \
  --web-redirect-uris "https://backstage.konstruct.teknologik8s.nl/api/auth/microsoft/handler/frame" "https://argocd.konstruct.teknologik8s.nl/auth/callback" "https://argocd.workload.teknologik8s.nl:9443/auth/callback" "https://headlamp.konstruct.teknologik8s.nl/oidc-callback" \
  --sign-in-audience AzureADMyOrg \
  --output json)
AUTH_SP_CLIENT_ID=$(echo $AUTH_SP | jq -r '.appId')

# If this App Registration already exists (not a fresh create), add the redirect URIs instead of recreating it:
# az ad app update --id "$AUTH_SP_CLIENT_ID" --web-redirect-uris "https://backstage.konstruct.teknologik8s.nl/api/auth/microsoft/handler/frame" "https://argocd.konstruct.teknologik8s.nl/auth/callback" "https://argocd.workload.teknologik8s.nl:9443/auth/callback" "https://headlamp.konstruct.teknologik8s.nl/oidc-callback"

az ad app permission add --id "$AUTH_SP_CLIENT_ID" \
  --api 00000003-0000-0000-c000-000000000000 \
  --api-permissions e1fe6dd8-ba31-4d61-89e7-88639da4683d=Scope
# permission grant needs a Service Principal for the app in this tenant
# az ad app create only creates the App Registration, not the SP
az ad sp create --id "$AUTH_SP_CLIENT_ID"
az ad app permission grant --id "$AUTH_SP_CLIENT_ID" --api 00000003-0000-0000-c000-000000000000 --scope User.Read

# Hub API server sign-in (Headlamp, kubectl): the ID token carries the email
# and the object IDs of the user's security groups (Entra ID Free: all of them).
az ad app update --id "$AUTH_SP_CLIENT_ID" \
  --set groupMembershipClaims=SecurityGroup \
  --optional-claims '{"idToken":[{"name":"email","essential":false}]}'

# Team groups. Put their object IDs in tenants/platform/headlamp/base/configs/rbac.yaml
# and the app's client ID in tenants/platform/headlamp/base/configs/oidc-config.yaml.
for g in konstruct-platform konstruct-product konstruct-research; do
  az ad group create --display-name "$g" --mail-nickname "$g" --query id -o tsv
done

AUTH_SP_PASSWORD=$(az ad app credential reset --id "$AUTH_SP_CLIENT_ID" --query password -o tsv)


echo "ACR_SP_CLIENT_ID:  $ACR_SP_CLIENT_ID"
echo "ACR_SP_PASSWORD: $ACR_SP_PASSWORD"
echo "CLOUD_SP_CLIENT_ID:  $CLOUD_SP_CLIENT_ID"
echo "CLOUD_SP_PASSWORD: $CLOUD_SP_PASSWORD"
echo "AUTH_SP_CLIENT_ID:  $AUTH_SP_CLIENT_ID"
echo "AUTH_SP_PASSWORD:  $AUTH_SP_PASSWORD"
```

### Slack integration

Slack will be used by Kratix to send messages about the Promise worklows

Create incoming webhook
1. Create a Slack App: 
  - api.slack.com/apps → Create New App → From scratch
  - App name: TEKNOLOGI-KONSTRUCT
  - Pick your workspace → Create App
2. Enable Incoming Webhooks
  - In the app settings sidebar → Incoming Webhooks → toggle Activate Incoming Webhooks to ON
3. Add a webhook to a channel
  - Scroll down → Add New Webhook to Workspace → pick the channel (e.g. #platform-notifications) → Allow
  - You'll get a URL like: https://hooks.slack.com/services/xxxxxxx/xxxxxx/xxxxxxxxxxxxxxx
4. Test it immediately
```bash
curl -X POST -H 'Content-type: application/json' --data '{"text":"Hello, World!"}' https://hooks.slack.com/services/xxxxxxx/xxxxxx/xxxxxxxxxxxxxxx
```
Should reply ok and post in the channel.

The webhook URL will be stored in Key Vault, so the External Secrets Operator can sync it into the cluster. Note the webhook URL value, you'll add them to Key Vault in [KeyVault secrets](#keyvault-secrets).

### KeyVault secrets

The following secret data must be stored in Key Vault, so the External Secrets Operator can sync it into the cluster.

```bash
KV_NAME="teknologi-eur1-kv"

GITHUB_APP_PRIVATE_KEY_LOCATION="" # path to the downloaded .pem file
GITHUB_APP_CLIENT_SECRET=""
GITHUB_APP_ID=""
GITHUB_APP_INSTALLATION_ID=""
ACR_SP_CLIENT_ID=""
ACR_SP_PASSWORD=""
CLOUD_SP_CLIENT_SECRET=""

AUTHENTICATION_SP_CLIENT_ID=""
AUTHENTICATION_SP_CLIENT_SECRET=""

SLACK_WEBHOOK=""

# GitHub App
az keyvault secret set --vault-name "$KV_NAME" --name "platform-github-app-private-key" --file "$GITHUB_APP_PRIVATE_KEY_LOCATION"
az keyvault secret set --vault-name "$KV_NAME" --name "platform-github-app-client-secret" --value "$GITHUB_APP_CLIENT_SECRET"
az keyvault secret set --vault-name "$KV_NAME" --name "platform-github-app-id" --value "$GITHUB_APP_ID"
az keyvault secret set --vault-name "$KV_NAME" --name "platform-github-app-installation-id" --value "$GITHUB_APP_INSTALLATION_ID"

# ACR credentials (teknologi-konstruct-acr SP)
az keyvault secret set --vault-name "$KV_NAME" --name "platform-acr-username" --value "$ACR_SP_CLIENT_ID"
az keyvault secret set --vault-name "$KV_NAME" --name "platform-acr-password" --value "$ACR_SP_PASSWORD"

# Terraform Azure credentials (teknologi-konstruct-cloud SP)
az keyvault secret set --vault-name "$KV_NAME" --name "platform-cloud-client-secret" --value "$CLOUD_SP_CLIENT_SECRET"

# Entra authentication login — clientId stays a Key Vault secret (not moved to
# platform-config) specifically because ArgoCD's oidc.config reads it via
# `$argocd-entra-id:clientID`, a substitution mechanism that only resolves
# against labeled Secrets, never ConfigMaps.
az keyvault secret set --vault-name teknologi-eur1-kv --name platform-authentication-client-id --value "$AUTHENTICATION_SP_CLIENT_ID"
az keyvault secret set --vault-name teknologi-eur1-kv --name platform-authentication-client-secret --value "$AUTHENTICATION_SP_CLIENT_SECRET"

# Slack webhook
az keyvault secret set --vault-name "$KV_NAME" --name "platform-slack-webhook-url" --value "$SLACK_WEBHOOK"

# REST API: one distinct token per caller, keyed by a stable caller ID.
# Keep IDs stable when rotating tokens; do not share a token between callers.
REST_API_KEYS_FILE="$(mktemp)"
jq -n --arg token "$(openssl rand -hex 32)" \
  '{"platform-automation": $token}' > "$REST_API_KEYS_FILE"
az keyvault secret set --vault-name "$KV_NAME" --name "platform-rest-api-keys" \
  --file "$REST_API_KEYS_FILE" --output none
rm "$REST_API_KEYS_FILE"
```

### Releasing Promise pipeline images

Promise pipelines and the notify watcher use images tagged with the commit SHA
they were built from. **Build and push Kratix Promises to ACR** builds every
image for `linux/amd64` (AKS) and `linux/arm64` (k3d on Apple Silicon) on each
push to `main` that changes Promise pipeline source. When all images are
built, its last job commits the new tag into every `promises/*/promise.yaml`
and the notify-watcher Deployment on `main` (`[skip ci]`), and Argo CD rolls
it out. No manual step.

- To rebuild without a source change, run the workflow from the Actions tab
  (`workflow_dispatch`).
- If a build fails, no tag is committed and the previous images stay.
- Roll back by reverting the tag commit.
- The job pushes to `main` with a token of the GitHub App
  TEKNOLOGI-KONSTRUCT (see "Github App"; it already has Contents: Read and
  write on this repo). The `main` ruleset blocks the workflow's own token, and
  a personal repo cannot add GitHub Actions to the bypass list.

One-time setup:

1. Repo → Settings → Environments → `prd` (the environment the build jobs
   already use):
   - Environment variable `ACTION_GITHUB_APP_ID` = the App ID of
     TEKNOLOGI-KONSTRUCT.
   - Environment secret `ACTION_GITHUB_PRIVATE_KEY` = a private key of that
     app (the whole `.pem` file).
2. Repo → Settings → Rules → `main` → Bypass list → Add bypass →
   TEKNOLOGI-KONSTRUCT, mode **Always**.

### Releasing the Headlamp plugin

The Kratix console Headlamp plugin (`headlamp/plugins/kratix-console`, image
`teknologieur1acr.azurecr.io/headlamp-plugin-kratix-console`) is released the same
way. **Build and push the Headlamp plugin to ACR** runs on each push to `main`
that changes `headlamp/plugins/kratix-console/**` (or from the Actions tab): it runs
`npm test`, builds the image for `linux/amd64` and `linux/arm64` with the
commit SHA as tag, and commits that tag into
`tenants/platform/headlamp/base/helm-values.yaml` on `main` (`[skip ci]`). It
uses the same `prd` environment values and GitHub App as the Promise images.

Headlamp loads the plugin at start: an initContainer copies `/plugins/kratix-console`
from the image into an `emptyDir` at `/headlamp/plugins`. The image is pulled
with the `acr-credentials` Secret in the `headlamp` namespace (ESO, the same
Key Vault secrets as the other ACR pull secrets). After a tag commit, Argo CD
restarts Headlamp with the new plugin; roll back by reverting the tag commit.

Develop, test and build the plugin locally: `headlamp/plugins/kratix-console/README.md`.

### REST API caller credentials and request ownership

For an existing installation, create `platform-rest-api-keys` using the commands
above **before** syncing the updated REST API manifests. Supply a JSON object
containing every caller that needs access, for example two independently generated
tokens under `team-a-ci` and `team-b-ci`. Caller IDs must be lowercase letters,
digits or hyphens, start and end with a letter or digit, and be at most 63
characters. Tokens must be distinct and contain 32–256 non-space ASCII characters;
use `openssl rand -hex 32`. Store this file securely outside the repository.
Writing the Key Vault secret replaces the entire caller map. The legacy shared
`platform-rest-api-key` is no longer accepted by the updated service.

After committing and pushing the code, wait for both image builds to succeed and
for ArgoCD to sync the manifests. Refresh ESO and restart the REST API so it loads
the new credentials and image (also required after token rotation):

Plan a maintenance window for this migration: ArgoCD can sync the new `API_KEYS`
environment and reduced RBAC before CI finishes building the new image. The old
image may fail startup until the build succeeds and the deployment is restarted.

```bash
kubectl --context k3d-k3d-teknologi-hub-cluster -n rest-api annotate externalsecret rest-api-key \
  force-sync="$(date +%s)" --overwrite
kubectl --context k3d-k3d-teknologi-hub-cluster -n rest-api wait \
  --for=jsonpath='{.data.apiKeys}' secret/rest-api-key --timeout=120s
kubectl --context k3d-k3d-teknologi-hub-cluster -n rest-api rollout restart deployment/rest-api
kubectl --context k3d-k3d-teknologi-hub-cluster -n rest-api rollout status deployment/rest-api
```

For a rotation, wait until `ExternalSecret.status.refreshTime` advances after the
refresh annotation before restarting; an existing `apiKeys` entry alone does not
prove that the new value has arrived. Rebuild and roll out Backstage after its image
build succeeds as well. This is required before its submissions acquire owners.

Submit with the token for the intended caller:

```bash
REST_API_TOKEN="$(az keyvault secret show --vault-name "$KV_NAME" \
  --name platform-rest-api-keys --query value -o tsv | jq -r '.["platform-automation"]')"
curl -k --fail-with-body https://rest-api.konstruct.teknologik8s.nl/apply \
  -H "Authorization: Bearer $REST_API_TOKEN" -H 'Content-Type: application/json' \
  --data '{"kind":"NamespaceRequest","name":"example-dev-ns","spec":{"appName":"example","environment":"dev","networkVisibility":"public"}}'
unset REST_API_TOKEN
```

The endpoint returns `201` for a new request and `200` for the same owner's retry
or update. A different owner or an existing unowned request returns `403`; a
concurrent change returns `409` and can be retried. Backstage uses the authenticated
user's entity reference as owner. Ownership is separate for REST API callers and
Backstage users, and cannot be supplied in a request body or template manifest.

Existing requests require an administrator to review and assign an owner before
either broker can update them. Inspect the request first, then use its current
resourceVersion to avoid overwriting a concurrent change. For example:

```bash
REQUEST_KIND="keyvaultrequests"
REQUEST_NAME="replace-with-reviewed-request"
REQUEST_OWNER="rest-api:platform-automation" # or backstage:user:default/<actual-user>
kubectl --context k3d-k3d-teknologi-hub-cluster -n kratix-workloads \
  get "$REQUEST_KIND" "$REQUEST_NAME" -o yaml
# Copy resourceVersion from the object you reviewed above.
REQUEST_RESOURCE_VERSION="replace-with-reviewed-resource-version"
kubectl --context k3d-k3d-teknologi-hub-cluster -n kratix-workloads \
  annotate "$REQUEST_KIND" "$REQUEST_NAME" \
  teknologi.io/request-owner="$REQUEST_OWNER" \
  --resource-version="$REQUEST_RESOURCE_VERSION"
```

### Backstage requests and business units

The Backstage request templates (namespace, KeyVault, storage account, resource group and the
onboarding wizard) have a required **Business unit** field with the values `platform`,
`product` or `research`. They write it as the label
`teknologi.io/business-unit` on the request in `kratix-workloads`.
The Headlamp business-unit view filters on this label. Requests without the label
(created before this change, or through the REST API without it) appear only in the
"All" view, with business unit `-`.

The Key Vault and Storage Account forms (Backstage and Headlamp) ask for a new or an existing
resource group: a new one is created as `teknologi-eur1-{environment}-{name}-rg` and sent as
`createResourceGroup: true`; an existing one is typed as its full name. The onboarding form asks
for no group, a new group or an existing one; the namespace is always included. The Headlamp
request page lists only the Promises the signed-in user may create (a SelfSubjectAccessReview per
kind); the API server still decides at submit. The resource group template is for the platform
business unit.

A TeamOnboarding request whose approval PR is closed without merging shows
`status.approval.state: Rejected` and its workflow is suspended. Requesters cannot
delete requests: Platform deletes it, after which the requester submits it again.

```bash
kubectl --context k3d-k3d-teknologi-hub-cluster -n kratix-workloads delete teamonboardingrequests <name>
```

### Resource target reservations

The five Promise pipelines reserve XR names and their Kubernetes or Azure targets
in `kratix-workloads` ConfigMaps before publishing manifests or running Terraform.
New Azure Key Vault and Storage Account names use a ten-character digest of the
exact application name and environment, so names such as `a-b` and `ab` resolve
to distinct Azure targets. An existing request keeps its earlier Azure name
while its matching request-UID reservation remains. XR names and Terraform
state keys retain their existing formats. If name resolution fails, inspect
the configure Job's reservation lookup and the request UID before retrying.
Inspect the reservations for a request UID with:

```bash
REQUEST_UID="replace-with-request-uid"
kubectl --context k3d-k3d-teknologi-hub-cluster -n kratix-workloads \
  get configmaps -l teknologi.io/ownership-reservation=true -o json |
  jq -r --arg uid "$REQUEST_UID" '.items[] | select(.data.ownerUID == $uid) | [.metadata.name, .data.target] | @tsv'
```

Reservations remain after request deletion. For each target, first verify that
the corresponding workload XR and Kubernetes or Azure resource are gone. For a
Terraform target, the request's delete workflow verifies ownership and runs
`terraform destroy` before Kratix removes its Work. A failed destroy keeps the
request in deletion with its claims intact. Once destroy succeeds, verify that
the Azure account is gone, then delete and verify its now-empty backend state
blob. The workflow leaves reservations in place until that check and downstream
Work cleanup are complete.

If the delete workflow fails, inspect the `destroy-tf` Job and correct the
backend or state issue. A missing or unexpected state resource requires manual
review; the workflow will not run `destroy` against it. After correcting the
issue, trigger a new delete attempt on the terminating request:

```bash
kubectl --context k3d-k3d-teknologi-hub-cluster -n kratix-workloads \
  label storageaccountterraformrequest replace-with-request-name \
  kratix.io/manual-reconciliation=true --overwrite
```

After a successful delete, verify that the backend state blob has no tracked
resources before removing it. Use the account and container documented in
[Terraform storage account](#terraform-storage-account), with the state key
`storage-account-{appName}-{environment}.tfstate`.

Then remove only the verified reservation:

```bash
TARGET="azure-storage/replace-with-account-name"
RESERVATION="ownership-$(printf '%s' "$TARGET" | shasum -a 256 | cut -c1-32)"
kubectl --context k3d-k3d-teknologi-hub-cluster -n kratix-workloads \
  get configmap "$RESERVATION" -o yaml
kubectl --context k3d-k3d-teknologi-hub-cluster -n kratix-workloads \
  delete configmap "$RESERVATION"
```

Keep `legacy-unowned` reservations until an administrator has resolved the
corresponding older XR. Recreating a request creates a new UID and cannot reuse
its old reservation until the above cleanup is complete.

## Clusters Bootstrap

All secrets come from Key Vault (see [KeyVault secrets](#keyvault-secrets)).
Run the steps from the repository root.

### Colima

Colima forwards every port the VM listens on to all of the Mac's network
interfaces. A Lima override in `~/.colima/_lima/_config/override.yaml` sets
which ports are reachable from where. Choose one per Mac:

| Choice | App ports 443, 8080, 9443, 9080 | All other ports, including the Kubernetes APIs |
|---|---|---|
| This Mac only (default) | `127.0.0.1` | `127.0.0.1` |
| Apps on the network | every address of the Mac | `127.0.0.1` |

Create the "this Mac only" override before the first `colima start` (skip if
the file already exists, for example because another project in the same VM
made it). For "apps on the network", add the four rules from
[Open the apps from another device](#open-the-apps-from-another-device-on-the-same-network)
above it.

```bash
mkdir -p ~/.colima/_lima/_config
cat > ~/.colima/_lima/_config/override.yaml <<'YAML'
portForwards:
  - guestIP: 0.0.0.0
    guestIPMustBeZero: true
    guestPortRange: [1, 65535]
    hostIP: 127.0.0.1
    proto: any
YAML
```

Start the VM. If Colima already runs for another project, reuse it and make
sure it has the CPUs and memory from [Prerequisites](#prerequisites).

```bash
colima start --cpu 6 --memory 8 --disk 60 --kubernetes=false
docker context use colima
```

`scripts/k3d-up.sh` stops if the Docker context is not Colima.

With "this Mac only", `lsof` can still show `*:443`: macOS lets Lima open a
port below 1024 only on all addresses, and Lima then refuses connections from
other machines. Check from another device that the apps do not answer.

### k3d clusters

```bash
scripts/k3d-up.sh
```

Creates `k3d-teknologi-hub-cluster` (API 6550, HTTP 8080, HTTPS 443) and
`k3d-teknologi-workload-cluster` (API 6551, HTTP 9080, HTTPS 9443), or starts
them if they exist. Both use IPVS kube-proxy mode instead of iptables. This
avoids an iptables DNAT/conntrack race on single-endpoint Services (e.g. the
`kubernetes` service itself) that causes intermittent "connection refused"
errors on a pod's second or later connection to it.

The k3s server on each cluster runs with Go memory limits (`GOGC`,
`GOMEMLIMIT`, set at the top of `scripts/k3d-up.sh`). These also apply only
at create: recreate a cluster to change them. Check memory with:

```bash
docker stats --no-stream k3d-k3d-teknologi-hub-cluster-server-0 k3d-k3d-teknologi-workload-cluster-server-0
```

The hub API server also accepts Entra ID tokens of the
`teknologi-konstruct-authentication` app (issuer and client ID from
`tenants/platform/headlamp/base/configs/oidc-config.yaml`). k3d sets these flags
only at create, so recreate the hub after a change to that file, or when the
hub was created before these flags existed. First check that no Kratix
requests are live, then:

```bash
kubectl --context k3d-k3d-teknologi-hub-cluster get promises
kubectl --context k3d-k3d-teknologi-hub-cluster -n kratix-workloads get keyvaultrequests,namespacerequests,storageaccountrequests,storageaccountterraformrequests,teamonboardingrequests
k3d cluster delete k3d-teknologi-hub-cluster
scripts/k3d-up.sh
scripts/bootstrap.sh
```

### Argo CD, credentials and root Applications

```bash
az login --tenant 99f9af3a-fd8b-41ec-b487-483a0c562b5c
scripts/bootstrap.sh
```

The script, on both clusters:

1. Shows the expiry dates of the `teknologi-konstruct-cloud` credentials.
2. Installs Argo CD (chart `10.9.2`) with the base and per-cluster values.
3. Creates the `github-app-creds` repository Secret from Key Vault.
4. Creates `external-secrets/azure-kv-credentials`, the credential ESO uses to
   reach Key Vault. Everything else syncs from Key Vault through ESO.
5. Applies `bootstrap/k3d-teknologi-<hub|workload>-cluster.yaml`: the cluster
   Secret with its `platform.*` labels and the root Application.

Run it again after changing the Argo CD Helm values: `argocd-configs` only
reconciles the Kustomize resources, not Helm. The hub server cannot patch or
delete workload objects through the UI; sync and prune run through the
application-controller.

On a fresh workload cluster, Argo CD applies everything already in
`TEKNOLOGI-KONSTRUCT-STATE` under `k3d-teknologi-workload-cluster/`, including
Crossplane resources for Azure. Review that folder before bootstrapping.

### Read-only kubeconfig for the Konstruct agent

Argo CD creates the ServiceAccount `kube-system/konstruct-reader` on both
clusters (`tenants/platform/konstruct-reader`: the `view` role plus read on the
platform's API groups, no Secrets). Build its kubeconfig with your admin
kubeconfig, after `bootstrap.sh` has synced, after every cluster recreate and
before the one-year token expires:

```bash
scripts/konstruct-reader-kubeconfig.sh
```

It writes `~/.kube/konstruct-reader.yaml` (mode 600) with the same context
names as the admin contexts, and refuses to write it if the reader can list
Secrets.

### Check

```bash
scripts/status.sh
```

Shows Argo CD Applications, ExternalSecrets, Certificates, failing pods and
node memory for both clusters. A full sync takes about 15 minutes.

Argo CD UI without DNS, using the admin password as a fallback for Entra SSO
(SSO works once ESO has synced `argocd-entra-id`):

```bash
kubectl --context k3d-k3d-teknologi-hub-cluster -n argocd port-forward svc/argocd-server 8090:80
kubectl --context k3d-k3d-teknologi-hub-cluster -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d
```

For the workload cluster use `k3d-k3d-teknologi-workload-cluster` and port `8091`.

Headlamp: `https://headlamp.konstruct.teknologik8s.nl`, sign in with Entra ID.
Members of the `konstruct-*` groups can view Promises and the requests in
`kratix-workloads`. Members of `konstruct-platform` are cluster-admin on
the hub.

Who can request which Promise (`platform-model/model.yaml` is the source; `ruby scripts/render-model.rb`
renders `promises/<name>/rbac.yaml`, the `business-unit-groups` ConfigMap, the Headlamp RBAC and the
Backstage access map, and CI fails when a rendered file differs; no group can
delete a request):

| Promise | Groups |
|---|---|
| namespace | platform, product, research |
| keyvault | platform, product, research |
| storage-account | platform, product |
| storage-account-terraform | platform |
| team-onboarding | platform, product |
| resource-group | platform |

A `ResourceGroupRequest` (`promises/resource-group/example-request.yaml`) creates the Azure
resource group `teknologi-eur1-{environment}-{name}-rg` through Crossplane. Only the platform
business unit can request it directly. The Promise also installs the `XResourceGroup`
definition.

Key Vault and Storage Account requests take `resourceGroupName` (the full Azure name) and an
optional `createResourceGroup: true`. With it, the pipeline also creates the `ResourceGroupRequest`
for that group (with the owner and business unit of the request), so Product and Research get a
new group without being allowed to request one. Without it, the group must exist. The group is
shared and is not deleted with the Key Vault or Storage Account.

A `TeamOnboardingRequest` composes the other Promises. `resources.namespace` is always true.
`resources.resourceGroup: true` makes a new group `teknologi-eur1-{environment}-{appName}-rg`;
`resources.existingResourceGroup` names an existing one (not both). `keyvault` and `storageAccount`
need one of the two and share it. The approval PR covers everything: when it is merged, the
pr-watcher creates a `NamespaceRequest` (`{appName}-{environment}-ns`), a `ResourceGroupRequest`
(`{appName}-{environment}-rg`, only for a new group), a `KeyVaultRequest` (`-kv`) and a
`StorageAccountRequest` (`-sa`) in `kratix-workloads`, owned by the onboarding request
(deleting it deletes them). They appear under `status.children`. The Namespace, ResourceGroup,
KeyVault and StorageAccount Promises must be installed. See
`promises/team-onboarding/example-request.yaml`.

A request created or changed with an Entra identity (Headlamp, kubectl) must
carry, checked by the ValidatingAdmissionPolicy `konstruct-request-admission`:

- the annotation `teknologi.io/request-owner: oidc:<email>`, the signed-in user;
- the label `teknologi.io/business-unit`: `platform`, `product` or
  `research` (the keys of the ConfigMap
  `kratix-workloads/business-unit-groups`). The user must be in that business
  unit's group; Platform may use any. The label cannot change afterwards.

Backstage offers each template to the same groups (`backend/src/permissionPolicy.ts`).

In Headlamp, the plugin adds a **Platform** section to the sidebar:

- **Request**: pick a Promise, fill in its form and submit. The request is
  created in `kratix-workloads` as you, with the owner annotation and the
  business unit label set. If you are in more than one business unit, choose
  one. Promises without a form are listed as "no form yet"; request them with
  kubectl or Backstage.
- **Requests**: the requests of your business units, updated live, with
  status and, for TeamOnboarding, the approval state and a link to the pull
  request. Platform can switch to **All**.

Backstage and the REST API are not checked by `konstruct-request-admission`.
Test the policies offline (Go, downloads the envtest binaries):

```bash
cd tests/policy
export KUBEBUILDER_ASSETS="$(go run sigs.k8s.io/controller-runtime/tools/setup-envtest@v0.25.3 use 1.33.x --bin-dir ~/.cache/envtest -p path)"
go test -v ./...
```

### After a reboot

```bash
colima start
scripts/k3d-up.sh
scripts/status.sh
```

To stop without deleting: `k3d cluster stop k3d-teknologi-hub-cluster k3d-teknologi-workload-cluster`.
