# Runtime Conditions: an app declares its needs, Konstruct provides them

## Goal and scope

A team submits an **Application** request containing a container image and a [Runtime Conditions](https://runtimeconditions.io/) profile. Konstruct reads the profile, provisions the Azure resources it asks for through the existing Crossplane compositions, and deploys the app to the workload cluster with the env vars the profile names. The reference demo (`runtimeconditions/rc-demos`, Promise `application-release`) uses the same Kratix pattern.

Runtime Conditions is a draft spec: envelope `runtimeconditions.io/v1alpha1`, `RuntimeConditionsProfile`, sixth draft. Its site says it is "seeking adoption by an established parent project". No license was found for the spec or its tooling.

Out of scope: giving the app an Azure identity (Workload Identity on AKS), team-level authorization per condition, and a Backstage template.

## Options considered

1. **Vocabulary.** The standard extension `common-integrations` v1alpha2 only knows `api`, `datastore` (relational or document) and `cache`. Konstruct's Promises are Key Vault, Storage Account and Namespace.
   - (a) **Own Konstruct extension, selected.** Reuses the existing compositions, with no new Azure service or provider.
   - (b) A new Promise for a standard kind (for example Redis). Closer to the spec, but adds a provider and Azure costs.
2. **Scope.**
   - (a) Provision only.
   - (b) **Provision and deploy the app with env vars, selected.** This matches the reference demo.
3. **Tooling.** The `rc` CLI and the profiler libraries have no license we could find. The pipeline therefore parses and validates profiles with its own Go code, written against the published spec and extension YAML. Nothing is vendored.

## Konstruct extension

The extension lives at `promises/application/extension/konstruct-azure-v1alpha1.yaml` (`RuntimeConditionsExtensionDefinition`). Its id is versioned and Konstruct-owned.

| Condition `kind` | `interface.type` | Provisions | `configuration.env[].property` |
|---|---|---|---|
| `secret_store` | `azure_key_vault` | XKeyVault | `url` (vault URI), `name` |
| `object_storage` | `azure_blob` | XStorageAccount | `url` (blob endpoint), `name` |

- The namespace `<appName>-<environment>` is always created and is not a condition.
- Env var names come from the standard `env-configuration` extension (`configuration.env[]` with `property` and `name`).
- The rules are strict:
  - an unknown extension, kind or interface fails the request;
  - so do a missing env name, a duplicate env name, or more than one condition of the same kind.
  - Nothing is half-provisioned.

## Promise `application`

- Request kind `ApplicationRequest` (`marketplace.kratix.io/v1alpha1`) in `kratix-workloads`.
- Spec fields:
  - required: `appName`, `environment` (enum dev, tst, acc, prd), `image`, `profile` (the YAML as a string);
  - optional: `location` (default westeurope), `port` (default 8080), `replicas` (default 1).
- Pipelines follow `promises/team-onboarding`:
  1. `configure-application` (Go) reads and validates the profile, maps conditions to XRs, and renders a Deployment, Service and NetworkPolicy into `<app>-<env>` with env vars.
  2. The existing `kratix-ownership` gate reserves XR and Azure targets before publication.
  3. The existing `kratix-notify` stage-1 message.
  
  The persistent `notify-watcher` already reports XR Ready ("live").
- Azure names are deterministic. The pipeline reuses the formula and legacy resolution from `promises/team-onboarding/workflows/resource/configure/azure_name.go`, copied with identical test vectors, as the resource-naming plan prescribes for isolated Docker contexts.
- Env values are deterministic from the resolved names:
  - Key Vault: `https://<vault>.vault.azure.net/`.
  - Storage Account: `https://<account>.blob.core.windows.net/`.
- Network: the app namespace gets the same private or public NetworkPolicy model as the Namespace Promise.

## Authorization

- A new `application-requester` ClusterRole and RoleBindings in `promises/application/rbac.yaml`:
  - the brokers (`backstage/default`, `rest-api/rest-api`);
  - the Entra group platform-core only.
- An Application request can create a Key Vault and a Storage Account, which Commerce may not request directly. Widening access needs a per-condition team check first; that is a follow-up.
- The Headlamp owner policy covers `applicationrequests`. Its Ruby test asserts that every request kind is covered.

## Verification and rollout

- **Go tests (table driven) for:**
  - valid profiles: secret_store only, object_storage only, both;
  - failures: unknown kind, unknown extension, missing or duplicate env name, duplicate kind;
  - name parity with team-onboarding vectors;
  - rendered Deployment env.
- `go vet`, `kubectl kustomize promises/application`, the Ruby tests, and the image tag commit by CI after the merge.
- **Live** (needs `teknologi-eur1-prd-platform-rg`):
  - a request with both conditions leads to XRs Ready in Azure, the app pod running with the right env vars, and Slack "accepted" and "live";
  - an unknown kind is refused with a clear message;
  - deleting the request lets Crossplane and Argo CD remove the resources.
- Known production gap: the app gets URLs but no Azure identity on k3d.
