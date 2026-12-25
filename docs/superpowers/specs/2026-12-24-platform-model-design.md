# Platform model, resource groups and composed onboarding

## Intent

Three things that belong together, decided by Ashwin on 2026-12-24:

1. **One source of truth (SSoT)** for business units, their Entra groups and who may request which Promise. Today this is hardcoded in four places: the `business-unit-groups` ConfigMap, `promises/*/rbac.yaml`, the Headlamp RBAC and the Backstage templates and permission policy.
2. **A ResourceGroup Promise.** Key Vault and Storage Account live in a resource group that is created or chosen explicitly. Today a resource group is only a side effect of Team onboarding, and Key Vault and Storage Account take a free-text name.
3. **Team onboarding as a composer.** It registers a team and, after one approval, creates requests for the other Promises. It no longer writes Crossplane manifests of its own.

The rights matrix itself is not part of this document: it was applied in PR #96 and is the first data of the SSoT.

| Business unit | Entra group | Can request |
|---|---|---|
| `platform` | `konstruct-platform` | everything, cluster-admin on the hub |
| `product` | `konstruct-product` | team-onboarding, namespace, storage-account, keyvault |
| `research` | `konstruct-research` | namespace, keyvault |

`resource-group` is requestable directly by `platform` only (decision 2026-12-24). Product and Research get a new resource group only through a Key Vault, Storage Account or onboarding request.

## Design

### 1. Platform model (SSoT)

A directory `platform-model/` with one file, `platform-model/model.yaml`:

```yaml
businessUnits:
  platform: {displayName: Platform, groupName: konstruct-platform, groupObjectId: <id>, admin: true}
  product:  {displayName: Product,  groupName: konstruct-product,  groupObjectId: <id>}
  research: {...}
promises:
  namespace:        {resource: namespacerequests,       requesters: [platform, product, research]}
  keyvault:         {resource: keyvaultrequests,        requesters: [platform, product, research]}
  ...
```

`scripts/render-model.rb` (Ruby stdlib only: `yaml` and `erb`; the repo already runs Ruby tests) renders the files below. `--check` renders in memory, compares with the files on disk and exits 1 on drift. CI runs `--check`, so nobody edits a rendered file by hand.

| Rendered file | From |
|---|---|
| `promises/<promise>/rbac.yaml` (whole file, with a GENERATED header) | `promises[*].requesters`, the Backstage service account as broker |
| `tenants/platform/kratix/base/configs/workload/business-unit-groups.yaml` | `businessUnits[*].groupObjectId` |
| `tenants/platform/headlamp/base/configs/rbac.yaml` (whole file) | all business units (view), the admin unit (cluster-admin), all request kinds |
| `backstage/app/packages/backend/src/accessLevels.generated.ts` | `promises[*].requesters` |

Not generated, but checked by `tests/platform_model_test.rb` against the model: the business-unit enum of the Team onboarding CRD, the `businessUnit` enums of the Backstage templates, each template's `teknologi.io/access` label (value = Promise name), the Backstage `Group` entities, and `adminBusinessUnit` in the Headlamp plugin config. A mismatch fails the test with the file and the expected value.

Backstage access levels change from the three ad-hoc labels of PR #96 (`features-only`, `product-platform`, `platform-only`) to one label per Promise, `teknologi.io/access: <promise>`. The policy then asks the generated map "may this group request this Promise".

Adding a business unit is one block in `model.yaml`, `scripts/render-model.rb`, and the Entra group (by Ashwin).

### 2. ResourceGroup Promise

New Promise `resource-group`, kind `ResourceGroupRequest` (`marketplace.kratix.io/v1alpha1`):

```yaml
spec:
  name: platform         # short name, lowercase, hyphenated
  environment: dev       # dev|tst|acc|prd
  location: westeurope
```

- The pipeline computes the Azure name `teknologi-eur1-{environment}-{name}-rg` (the pattern Team onboarding uses today), writes the manifest `XResourceGroup`, and writes `status.resourceGroupName`.
- The ownership gate reserves `azure-resourcegroup/<azure name>`, so two different requests cannot claim the same group.
- The XRD `xresourcegroups.platform.teknologi.io` and its Composition move from the Team onboarding Promise to this one (they are `dependencies:`). The new Promise installs the XRD, so it stays available: Team onboarding keeps writing `XResourceGroup` manifests until PR 5 (the composer), and those need the `resource-group` Promise to be installed.
- The list of existing resource groups is the list of `ResourceGroupRequest`s in `kratix-workloads` (decision 2026-12-24), filtered to the user's business unit by the existing `teknologi.io/business-unit` label. No new registry.

### 3. Key Vault and Storage Account: new or existing resource group

`resourceGroupName` stays the full Azure name, so existing requests and the REST API keep working. One new optional field, `createResourceGroup` (boolean, default `false`):

- `false`: the resource group must already exist. A form lists it from the existing `ResourceGroupRequest`s.
- `true`: the pipeline parses `resourceGroupName` as `teknologi-eur1-{environment}-{name}-rg`, requires the environment to equal the request's, and creates a `ResourceGroupRequest` named `{name}-{environment}-rg` in `kratix-workloads`, with the owner annotation and business-unit label of the parent. If it exists already, nothing happens (so a second Key Vault in the same group is fine). The child is not owned by the Key Vault: both resources share it, and deleting the Key Vault must not delete the group.

The pipeline's service account gets `create` and `get` on `resourcegrouprequests` in `kratix-workloads`. The child is created by a service account, so the admission policy (only `oidc:` users) does not apply to it; RBAC for people is unchanged, which is how Research gets a new group through its own Key Vault request without being allowed to request a ResourceGroup.

`storage-account-terraform` is out of scope: it is Platform only and keeps its free-text group.

### 4. Team onboarding as a composer

Spec, new `resources` shape:

```yaml
resources:
  namespace: true                 # mandatory: the CRD rejects false
  keyvault: false
  storageAccount: false
  resourceGroup: false            # create the team's group: teknologi-eur1-{env}-{appName}-rg
  existingResourceGroup: ""       # or: use this existing group (full Azure name)
```

The CRD enforces with `x-kubernetes-validations`: `namespace` must be `true`; `resourceGroup` and `existingResourceGroup` are mutually exclusive; if `keyvault` or `storageAccount` is `true`, exactly one of them is set.

Flow:
1. `configure` is unchanged: it opens the approval PR in the STATE repo with the team definition and the chosen options. **One approval covers all children** (decision 2026-12-24).
2. After the merge, `pr-watcher` (still the only provisioning gate: it provisions only from what is on `main`) creates, idempotently, the child requests in `kratix-workloads`:

| Child | Name | When | Spec |
|---|---|---|---|
| `NamespaceRequest` | `{appName}-{env}-ns` | always | `namespaceName: {appName}-{env}`, the same naming as the Namespace Promise |
| `ResourceGroupRequest` | `{appName}-{env}-rg` | `resourceGroup: true` | `name: {appName}` |
| `KeyVaultRequest` | `{appName}-{env}-kv` | `keyvault: true` | the resolved resource group name |
| `StorageAccountRequest` | `{appName}-{env}-sa` | `storageAccount: true` | the resolved resource group name |

Key Vault and Storage Account share the resolved group by construction. The children carry the parent's owner annotation and business-unit label and an `ownerReference` to the TeamOnboardingRequest, so deleting the team deletes its children (Kubernetes garbage collection). The parent writes `status.children`.
3. The Azure naming and its ownership reservations are no longer duplicated in Team onboarding: the children's own pipelines do it. The legacy name resolution in the watcher goes away.

The pipeline service account gets `create`, `get` and `delete` on the four child kinds and `update` on `teamonboardingrequests/finalizers` (needed to set an `ownerReference` when the `OwnerReferencesPermissionEnforcement` admission plugin is on).

Today's Namespace naming is already the same in both Promises (`{appName}-{env}`; the `-ns` suffix is only on the request name), so the namespace itself does not change name.

### 5. Forms

- **Headlamp** `kratix-console`: the Request page lists only the Promises the user may create (one `SelfSubjectAccessReview` per kind; it is a display filter, RBAC still enforces). Key Vault and Storage Account forms get a resource-group choice (existing: dropdown from `ResourceGroupRequest`s of the user's business units; new: short name). The Team onboarding form gets the new `resources` shape. A ResourceGroup form is added.
- **Backstage**: the templates get the same fields; the "existing" group is a typed name, because a picker over cluster objects would need a custom scaffolder field (out of scope, listed below). Backstage access labels follow section 1.

## Decisions and alternatives

| Decision | Chosen | Not chosen, why |
|---|---|---|
| SSoT location | git `platform-model/` plus a generator and a CI drift check | Backstage live: RBAC would depend on a running Backstage, and Backstage requests are themselves checked by RBAC |
| Generator language | Ruby stdlib | Go or Python: they need a YAML module (a new dependency); Ruby 2.6 on macOS and the repo's Ruby tests already have it |
| `resourceGroupName` | stays the full name, plus `createResourceGroup` | A new object field would break existing requests and the REST API |
| Approval | one PR covers all children | One PR per child: noisy, and a half-provisioned team |
| Who creates groups | `platform` directly; others through their own request | All business units directly (more rights than the matrix gives) |
| Group registry | the `ResourceGroupRequest` objects | A second list in the catalog: two sources for one fact |

## Risks

- **Existing onboarded teams.** Re-running the new pipeline on a team that was provisioned by the old one would remove its old XR outputs and create children (destroying and recreating Azure resources). The hub has no requests today (checked 2026-12-24). Before this lands anywhere with real teams, a migration step is needed; PR 5 refuses to run the composer on a request that has old outputs and says so in its status.
- **Deleting a resource group deletes everything in it** (Crossplane `deletionPolicy` is the default `Delete`). A shared group outlives each Key Vault and Storage Account request, but deleting the `ResourceGroupRequest` removes all of them. Out of scope: an `Orphan` policy.
- **Pipeline service accounts can now create requests.** They are scoped to named kinds in `kratix-workloads`. A bug there could create requests that no person approved, which is why Team onboarding creates children only from content that is on `main`.
- **Kratix SA names** (`<promise>-resource-configure-<container>`) are derived by Kratix; PR 3 and PR 4 add the bindings and a test that checks the names against the Promise files.
- **Not live-tested.** Every PR is tested offline (Go unit and envtest tests, Ruby, vitest, kustomize). The live check on the clusters is Ashwin's, step by step, in each PR body.

## Out of scope

- Terraform Storage Account and a resource group for it.
- A Backstage picker over existing resource groups.
- An `Orphan` deletion policy, resource-group quotas, cost tags.
- Migrating teams that were onboarded with the old pipeline.
- Changing the REST API.
