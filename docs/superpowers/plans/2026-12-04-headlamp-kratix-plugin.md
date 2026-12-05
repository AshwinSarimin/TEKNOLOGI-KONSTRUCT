# Headlamp Kratix plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each PR follows the repo workflow: branch from `origin/main`, validate, open a PR, and Ashwin merges.

**Goal:** Customers request Promises in Headlamp and follow those requests, including the approval with its PR link, in one requests screen filtered by business unit.

**Architecture:**
- The plugin talks to the hub Kubernetes API as the signed-in Entra user.
- A ValidatingAdmissionPolicy enforces the owner annotation and the business-unit label. The `business-unit-groups` ConfigMap supplies its params.
- Team-onboarding writes a `status.approval` block, which the plugin shows next to Kratix's own conditions.

**Tech Stack:**
- TypeScript and React, with `@kinvolk/headlamp-plugin` pinned to the Headlamp 0.46.0 chart's app version.
- Go 1.21+ with `sigs.k8s.io/controller-runtime/pkg/envtest`.
- ValidatingAdmissionPolicy `admissionregistration.k8s.io/v1`.
- GitHub Actions, and ACR `teknologieur1acr.azurecr.io`.

**Spec:** [docs/superpowers/specs/2026-12-04-headlamp-kratix-plugin-design.md](../specs/2026-12-04-headlamp-kratix-plugin-design.md). It replaces PR 2 and PR 3 of [2026-12-01-headlamp.md](2026-12-01-headlamp.md).

## Global Constraints

- **Request namespace:** `kratix-workloads` only. No per-team hub namespaces.
- **Owner annotation:** `teknologi.io/request-owner`. **Business unit label:** `teknologi.io/business-unit`. Values: `platform-core`, `product`, `research`, `commerce`.
- **ConfigMap `kratix-workloads/business-unit-groups`:**
  - `platform-core: oidc:f9863138-c260-46b4-bd2e-6f1525df9b15`
  - `product: oidc:3d9e6a13-c479-4d12-8f85-38b1ccb8236b`
  - `research: oidc:ee30e4b0-08d2-4327-9ad2-f16d7fda862e`
  - `commerce: oidc:e09d0b83-07d9-405b-b9de-ee6b79478fe9`
- **The policy applies only to users whose name starts with `oidc:`.** `failurePolicy: Fail`, `validationActions: [Deny]`.
- **Approval block:** `status.approval.{state, url, approvedBy, approvedAt}`, where `state` is one of `Pending`, `Approved` or `Rejected`. `phase` stays at the top level. `prUrl` and the top-level `approvedBy` and `approvedAt` are removed.
- **No Ruby tests.** Policy tests are Go and `envtest`. Plugin tests are `headlamp-plugin test`.
- **No delete rights** for any group on request kinds.
- **Images** are multi-arch (amd64 and arm64) and tagged with the commit SHA. The CI tag job commits the tag (`.github/scripts/commit-image-tag.sh`, the `prd` environment). Never `:latest`.
- **Generic code** in `headlamp/plugins/konstruct/src/kratix/` contains no Konstrukt names. Every key and name it needs comes from `src/kratix/config.ts`.
- **README** changes go in the same PR as the code.

## Review Focus

1. **A user in two business-unit groups.** The form must make them choose, and must not pick the first match without saying so. Task 5 tests this.
2. **A Promise installed without a form module.** The Request screen lists it as "no form yet" and must not crash. Task 5 tests this.
3. **A request without the business-unit label,** created by Backstage before Task 3 or by the REST API. Platform Core's "All" view shows it with business unit `-`; the business-unit view does not. Task 4 tests this.
4. **The watcher stage overwrites the approval block from configure.** Kratix merges maps key by key, but the watcher must still write the complete block. Task 2 tests this.
5. **A request kind whose CRD the user may not list** (RBAC denies the list). The requests screen shows the other kinds and a note, and does not show a blank error page. Task 4 tests this.

---

## PR 1: Admission policy, business units and team request rights

### Task 1: Policy, params ConfigMap and RBAC

**Files:**
- Create: `tenants/platform/kratix/base/configs/workload/business-unit-groups.yaml`, the ConfigMap with the values from Global Constraints.
- Create: `tenants/platform/kratix/base/configs/workload/request-admission-policy.yaml`, the ValidatingAdmissionPolicy `konstruct-request-admission` and its Binding `konstruct-request-admission`.
- Modify: `tenants/platform/kratix/base/kustomization.yaml`, to add both files.
- Modify: `promises/{namespace,keyvault,storage-account,storage-account-terraform,team-onboarding}/rbac.yaml`. Add `Group` subjects `oidc:<id>` to the existing `<promise>-requester` RoleBinding, following the Team Model:
  - Platform Core: all Promises;
  - Product and Research: keyvault and namespace;
  - Commerce: namespace;
  - team-onboarding: all four groups.
- Modify: `tenants/platform/headlamp/base/configs/rbac.yaml`. Add a Role `business-unit-groups-reader` (get on `configmaps`, `resourceNames: [business-unit-groups]`, in `kratix-workloads`) and a RoleBinding for the four groups. Also grant get, list and watch on the request kinds in `kratix-workloads` to the four groups, if they don't have it yet. Update the header comment, which still says "request rights come later".
- Test: `tests/policy/` (new Go module `konstruct/policy-tests`): `admission_test.go` and `go.mod`.

**Interfaces:**
- Produces:
  - the policy name `konstruct-request-admission`;
  - the ConfigMap `kratix-workloads/business-unit-groups`, which Task 4's `config.ts` and Task 5 read.

- [ ] **Step 1: Write the failing test** in `tests/policy/admission_test.go`.
  - **Setup:**
    - Start `envtest` with `ValidatingAdmissionPolicy` enabled.
    - Install a minimal test CRD `NamespaceRequest` (`marketplace.kratix.io/v1alpha1`, namespaced), the namespace `kratix-workloads`, and the two YAML files from this task, read from disk.
    - Create objects with an impersonating client: `rest.ImpersonationConfig{UserName, Groups}`.
  - **Table test `TestRequestAdmission`, one case per row:**

    | Case | Request | Expected |
    |---|---|---|
    | `owner and bu match` | user `oidc:alice@x`, groups `[oidc:e09d…e9fe9]`, owner `oidc:alice@x`, bu `commerce` | allowed |
    | `wrong owner` | owner `oidc:bob@x` | denied, message contains `request-owner` |
    | `bu not member` | commerce user, bu `product` | denied, message contains `business-unit` |
    | `missing bu label` | no label | denied |
    | `unknown bu` | bu `finance` | denied |
    | `platform core any bu` | groups `[oidc:f986…df9b15]`, bu `research` | allowed |
    | `bu change on update` | create as commerce, update the label to `product` | denied |
    | `owner change on update` | | denied |
    | `non-oidc user untouched` | user `system:serviceaccount:backstage:default`, no label, no owner | allowed |

- [ ] **Step 2: Run it and check that it fails.**
  Run: `cd tests/policy && go test ./...`
  Expected: FAIL, because the policy file doesn't exist yet.
- [ ] **Step 3: Write the policy.**
  - `matchConstraints`: CREATE and UPDATE on `marketplace.kratix.io/*` resources in namespace `kratix-workloads`.
  - `paramKind`: `v1/ConfigMap`. The Binding uses `paramRef` with name `business-unit-groups`, namespace `kratix-workloads`, `parameterNotFoundAction: Deny`.
  - `matchConditions`: `request.userInfo.username.startsWith('oidc:')`.
  - One `validations` entry per rule in spec § "Admission policy", each with its own `messageExpression` naming the field.
- [ ] **Step 4: Run it and check that it passes.**
  Run: `cd tests/policy && go test ./...`
  Expected: PASS, all 9 cases.
- [ ] **Step 5: Validate the overlays.**
  Run `kubectl kustomize tenants/platform/kratix/base`, and `kubectl kustomize promises/<name>` for each of the 5 Promises.
  Expected: the commands render, and none of the RoleBindings grants `delete`.
- [ ] **Step 6: Add a CI workflow,** `.github/workflows/test-policies.yaml`.
  - It runs on PRs that touch `tests/policy/**`, `tenants/platform/kratix/**` or `promises/*/rbac.yaml`.
  - It uses `actions/setup-go`, then `go run sigs.k8s.io/controller-runtime/tools/setup-envtest@latest use -p path`, then `go test ./...` with `KUBEBUILDER_ASSETS` set.
- [ ] **Step 7: Update the README** "Headlamp" section: who can request which Promise, and that requests need the business-unit label.
- [ ] **Step 8: Commit, push and open PR 1.**
- [ ] **Step 9 (after the merge, run by an admin):** the live dry-runs.
  - Run `kubectl create --dry-run=server --as=oidc:<email> --as-group=oidc:<commerce-id>` with the `owner and bu match` case and with the `bu not member` case.
  - Expected: the first is created, the second is denied. Also check that the cluster has the API (`kubectl api-resources | grep validatingadmissionpolicies`).

## PR 2: Approval status contract and Backstage parity

### Task 2: Team-onboarding writes `status.approval`

**Files:**
- Modify: `promises/team-onboarding/workflows/resource/configure/configure.go`, the status written around line 174.
- Modify: `promises/team-onboarding/workflows/resource/configure/watcher.go`, `writeWatcherStatus` and the closed-without-merge branch around line 106.
- Create: `promises/team-onboarding/workflows/resource/configure/approval_status.go`.
- Modify: `promises/team-onboarding/promise.yaml`, the status schema. Add `approval` with `state` (an enum of `Pending`, `Approved` and `Rejected`), `url`, `approvedBy` and `approvedAt`. Remove `prUrl`, `approvedBy` and `approvedAt` from the top level.
- Test: `promises/team-onboarding/workflows/resource/configure/approval_status_test.go`.

**Interfaces:**
- Produces:
  - `type Approval struct { State, URL, ApprovedBy, ApprovedAt string }`, with JSON tags `state`, `url`, `approvedBy` and `approvedAt` (`omitempty` on the last three);
  - `func pendingStatus(req Request, prURL string) map[string]interface{}`;
  - `func approvedStatus(req Request, approvedBy, approvedAt string) map[string]interface{}`;
  - `func rejectedStatus(req Request, prURL string) map[string]interface{}`.

  Each returns the complete status map: `phase`, `appName`, `environment` and `approval`.

- [ ] **Step 1: Write the failing test** `TestApprovalStatus`, with these cases:
  - `pending`: `phase == "waiting-for-pr-merge"`, `approval.state == "Pending"`, `approval.url == prURL`, and there is no `prUrl` key.
  - `approved`: `phase == "provisioning"`, `approval.state == "Approved"`, and `approvedBy` and `approvedAt` are set. The `url` is kept when it is known.
  - `approved fast path`: an empty `approvedBy` gives `state: Approved` with no `approvedBy` key.
  - `rejected`: `state == "Rejected"`.
- [ ] **Step 2: Run it and check that it fails.**
  Run: `cd promises/team-onboarding/workflows/resource/configure && go test ./...`
  Expected: FAIL, because the functions are undefined.
- [ ] **Step 3: Implement** the three functions. Call them from `configure.go` and `watcher.go`.
  - The watcher reads the existing `status.approval.url` from `/kratix/input/object.yaml`, so `approved` still carries the link.
  - On a PR closed without merging, write `rejectedStatus` with a `message`, then `workflow-control.yaml` with `suspend: true`, and exit 0 (Kratix does not apply status after a failed container).
- [ ] **Step 4: Run it and check that it passes.** The existing `approval_test.go` must also pass. Don't change it unless a removed field forces you to, and say so in the PR.
- [ ] **Step 5:** Run `kubectl kustomize promises/team-onboarding`. Expected: it renders.

### Task 3: Backstage templates set the business-unit label

**Files:**
- Modify: `backstage/templates/{namespace-request,keyvault-request,storage-account-request,capabilities-request,onboarding-wizard}.yaml`.

- [ ] **Step 1:**
  - Add the label `teknologi.io/business-unit` to the manifest of each `kratix:apply` step.
  - The onboarding wizard uses its existing `businessUnit` parameter.
  - The other templates get a required `businessUnit` enum parameter with the four values.
- [ ] **Step 2:** Validate with the Backstage `yarn` checks, as the repo already runs them (`backstage/app`: `yarn tsc` and `yarn test`, if templates are covered). Also run a YAML parse of each template: `python3 -c 'import yaml,sys;[yaml.safe_load(open(f)) for f in sys.argv[1:]]' backstage/templates/*.yaml`.
- [ ] **Step 3:** Update the README section on Backstage requests, then commit, push and open PR 2. It covers Tasks 2 and 3.
- [ ] **Step 4 (after the merge):** a TeamOnboarding request from Backstage shows `status.approval.state: Pending` with the PR link. After you merge the STATE PR, it shows `Approved` with `approvedBy`.

## PR 3: Plugin core (generic Kratix parts and the requests screen)

### Task 4: Scaffold, config and the requests screen

**Files:**
- Create: `headlamp/plugins/konstruct/`, scaffolded with `npx --yes @kinvolk/headlamp-plugin create konstruct`. Pin the version to the chart's Headlamp app version.
- Create: `src/kratix/config.ts`:
  ```ts
  export interface KratixPluginConfig {
    requestNamespace: string;
    ownerAnnotation: string;
    businessUnitLabel: string;
    businessUnitConfigMap: string;
    adminBusinessUnit: string;
  }
  ```
  Also create `src/konstrukt.config.ts`, which exports the values from Global Constraints. `adminBusinessUnit` is `platform-core`.
- Create: `src/kratix/requests.ts`:
  - `requestKindsFromPromises(promises: Promise[]): RequestKind[]`, which reads `spec.api` (group, version, kind, plural);
  - `useRequests(kinds: RequestKind[]): { items: KratixRequest[]; deniedKinds: string[] }`;
  - `requestPhase(r: KratixRequest): 'Ready' | 'Failed' | 'WaitingForApproval' | 'InProgress'`;
  - `filterRequests(items, { businessUnits: string[] | 'all', phase?: RequestPhase }): KratixRequest[]`.
- Create: `src/kratix/RequestList.tsx` and `src/kratix/ApprovalCell.tsx`.
- Create: `src/index.tsx`:
  - the sidebar section `Platform`, with entries `Request` (`/platform/request`) and `Requests` (`/platform/requests`);
  - `Request` is only a placeholder until Task 5.
- Test: `src/kratix/requests.test.ts` and `src/kratix/ApprovalCell.test.tsx`.

**Interfaces:**
- Consumes: the ConfigMap from Task 1, and `status.approval` from Task 2.
- Produces:
  - `KratixRequest`, which has `metadata`, `kind`, `status.approval?`, `status.conditions?` and `status.kratix?.workflows?.pipelines?`;
  - `requestPhase`;
  - `filterRequests`;
  - `businessUnitsForGroups(groups: string[], mapping: Record<string,string>): string[]`, in `src/kratix/businessUnits.ts`, which Task 5 uses.

- [ ] **Step 1: Write the failing tests.**
  - **`requestPhase`:**
    - `approval.state=Pending` gives `WaitingForApproval`, even while `Reconciled` is False;
    - any `pipelines[].phase=Failed` gives `Failed`;
    - `Reconciled=True` with no Pending approval gives `Ready`;
    - otherwise `InProgress`.
  - **`filterRequests`:**
    - with `businessUnits ['commerce']`, only requests with that label are returned;
    - `'all'` includes requests without the label (Review Focus 3);
    - the phase filter works.
  - **`businessUnitsForGroups`:**
    - no matching group gives `[]`;
    - one match gives `['commerce']`;
    - two matches give both, in a stable order;
    - the platform-core group gives all four keys.
  - **`ApprovalCell`:**
    - each state renders its label;
    - when there is a `url`, the cell renders a link with `target=_blank` and `rel=noopener`;
    - with no `approval` the cell is empty.
  - **`useRequests`, with a mocked API:** a 403 on one kind fills `deniedKinds` and still returns the other kinds' items (Review Focus 5).
- [ ] **Step 2: Run the tests** with `npm test` in `headlamp/plugins/konstruct`. Expected: they FAIL.
- [ ] **Step 3: Implement.**
  - `useRequests` uses `makeCustomResourceClass` once per kind, and `useList` scoped to `requestNamespace`.
  - `RequestList` has the columns from spec § "Requests screen", a business unit picker (default: the user's own, `All` only for the admin business unit) and a phase filter.
- [ ] **Step 4: Run** `npm test`, `npm run tsc` and `npm run lint`. Expected: they PASS.
- [ ] **Step 5: Run it locally.** `npm run start` against the hub, signed in to Headlamp as Ashwin. Expected: the Requests screen lists the requests, or shows the empty state when there are none.
- [ ] **Step 6:** Commit, push and open PR 3. The plugin is not deployed yet; that happens in PR 4.

## PR 4: Forms, image and deployment

### Task 5: Request screen, form kit and the two forms

**Files:**
- Create: `src/kratix/form/` with:
  - `Field.tsx`, `SelectField.tsx` and `BooleanField.tsx`;
  - `submitRequest.ts`, with `submitRequest(kind: RequestKind, name: string, spec: object, businessUnit: string): Promise<void>`;
  - `useIdentity.ts`, with `useIdentity(): { username: string; groups: string[]; businessUnits: string[] }`, which uses `SelfSubjectReview` and the ConfigMap.
- Create: `src/kratix/RequestPage.tsx`. It shows the Promise picker, then the form module, then the business unit select.
- Create: `src/promises/registry.ts`, with `formModules: Record<string /* request kind */, FormModule>`. Define `FormModule` in `src/kratix/form/types.ts`:
  ```ts
  { kind: string; title: string; Form: React.FC<FormProps>; validate(values): Record<string,string> }
  ```
- Create: `src/promises/namespace/NamespaceForm.tsx`. Its fields match `backstage/templates/namespace-request.yaml`: `appName` (pattern `^[a-z][a-z0-9-]*$`, max 20), `environment` (dev, tst, acc or prd), and `networkVisibility` (private or public). The request name is `<appName>-<environment>-ns`.
- Create: `src/promises/team-onboarding/TeamOnboardingForm.tsx`, with the fields of the TeamOnboardingRequest spec in `promises/team-onboarding/promise.yaml`.
- Test: `src/kratix/form/submitRequest.test.ts`, `src/kratix/RequestPage.test.tsx`, and `src/promises/*/*.test.ts`.

**Interfaces:**
- Consumes: `businessUnitsForGroups` and `KratixPluginConfig` from Task 4.

- [ ] **Step 1: Write the failing tests.**
  - **`submitRequest`:** it sends the owner annotation set to `username`, the label set to the chosen business unit, and namespace `requestNamespace`. When the API rejects the request, the error message is passed through unchanged.
  - **`RequestPage`, business unit choice:**
    - with one business unit, no select appears and that unit is used;
    - with two, a required select appears and Submit stays disabled until the user picks one (Review Focus 1);
    - with none, the page shows "You are not in a business unit group" and no form.
  - **`RequestPage`, Promise list:** an installed Promise without a form module is listed as "no form yet", and the page renders (Review Focus 2).
  - **The form modules' `validate`:**
    - `appName` `Bad_Name` is rejected;
    - a 21-character `appName` is rejected;
    - a valid `appName` passes.
- [ ] **Step 2: Run the tests.** Expected: they FAIL.
- [ ] **Step 3: Implement.** Expected: `npm test`, `tsc` and `lint` PASS.

### Task 6: Plugin image, CI tag and Headlamp loading

**Files:**
- Create: `headlamp/plugins/konstruct/Dockerfile`. A node build stage runs `npm ci` and `npm run build`. The busybox runtime stage copies the build to `/plugins/konstruct` and runs as a non-root user.
- Create: `.github/workflows/build-headlamp-plugin.yaml`.
  - It is copied from `build-rest-api.yaml`: Azure login, QEMU, buildx, amd64 and arm64.
  - It pushes `teknologieur1acr.azurecr.io/headlamp-plugin-konstruct:${{ github.sha }}`.
  - It runs `npm test` before the build.
  - It has a tag job with `environment: prd` that uses the GitHub App token, like `build-kratix-promises.yml`.
- Modify: `.github/scripts/set-image-tag.py` and `commit-image-tag.sh`. Add the `headlamp-plugin-konstruct` image reference and the file `tenants/platform/headlamp/base/helm-values.yaml`. Keep the default behaviour for the Promise images.
- Modify: `tenants/platform/headlamp/base/helm-values.yaml`.
  - Add an `initContainers` entry, with the plugin image at its SHA tag, that copies `/plugins/konstruct` to an `emptyDir` mounted at `/headlamp/plugins`.
  - Set `imagePullSecrets: [acr-credentials]` and `config.pluginsDir: /headlamp/plugins`.
  - The initContainer meets PSS restricted, like the pod.
- Create: `tenants/platform/headlamp/base/configs/acr-credentials.yaml`. It is an ExternalSecret, copied from `tenants/platform/kratix/base/configs/workload/acr-credentials.yaml` with namespace `headlamp`, and added to the kustomization.
- Modify: the `headlamp/base/configs/networkpolicy.yaml` NetworkPolicy only if an initContainer needs egress. It shouldn't.

- [ ] **Step 1:** Test `set-image-tag.py` with a plugin reference. Run it against a temp copy of `helm-values.yaml` with tag `abc123`.
  Expected: only the plugin image line changes.
- [ ] **Step 2:** Run `helm template headlamp headlamp/headlamp --version 0.46.0 -f tenants/platform/headlamp/base/helm-values.yaml`.
  Expected: there is an initContainer with the plugin image, no `:latest`, and no ClusterRoleBinding to cluster-admin.
- [ ] **Step 3:** Run `kubectl kustomize tenants/platform/headlamp/base`. Expected: it renders.
- [ ] **Step 4:** Build the image locally with `docker buildx build --platform linux/arm64 headlamp/plugins/konstruct`, then run `ls /plugins/konstruct` in it. Expected: `main.js` and `package.json`.
- [ ] **Step 5:** README: a section on how the plugin is built and loaded, and how to use the Request and Requests screens.
- [ ] **Step 6:** Commit, push and open PR 4. It covers Tasks 5 and 6.
- [ ] **Step 7 (after the merge, end to end):**
  - The CI tag commit lands, and `headlamp-controllers` is Synced and Healthy.
  - A Commerce test user requests a Namespace in Headlamp. It appears in Commerce's view and not in Product's, and the namespace appears on the workload cluster.
  - Changing the label in the YAML editor to `product` is denied.
  - A TeamOnboarding request shows Pending with the PR link. After the merge it shows Approved, with who and when.
  - Backstage `namespace-request` and REST API `/apply` still work.

## Docs after delivery

- [ ] Mark PR 2 and PR 3 of `2026-12-01-headlamp.md` as superseded, with a link to this plan (in PR 1).
- [ ] Vault, after Ashwin's yes for each change:
  - `Architecture.md` gets the business-unit label, the policy and the approval status contract, in the Access Control Model and the Decision Log;
  - `Implementation.md` gets progress;
  - `Experiments.md` gets any gotchas, such as Kratix status merging or envtest with VAP.
