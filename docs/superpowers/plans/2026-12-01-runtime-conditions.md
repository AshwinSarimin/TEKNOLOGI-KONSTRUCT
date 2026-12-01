# Runtime Conditions Application Promise Implementation Plan

> **For agentic workers:** Implement task by task. Track progress with the checkboxes (`- [ ]`). Each PR follows the repo workflow: branch from `origin/main`, validate, open a PR, and Ashwin merges. Start after the Headlamp PR 2 (owner policy) is merged.

**Goal:** An `ApplicationRequest` with an image and a Runtime Conditions profile provisions a Key Vault and/or Storage Account and deploys the app with env vars on the workload cluster.

**Spec:** `docs/superpowers/specs/2026-12-01-runtime-conditions-design.md`

**Tech stack:** Go (the version of the team-onboarding module), Kratix Pipelines, Crossplane XRs (`platform.teknologi.io/v1alpha1`), Kustomize, GitHub Actions buildx, Ruby Minitest, TypeScript (Headlamp plugin).

## Global constraints

- No `rc` CLI or Runtime Conditions libraries: parse and validate with own Go code.
- Reuse the existing compositions, the ownership gate, notify, and the naming formula.
- Fail the whole request on any invalid profile.
- Platform Core only.
- No new controller, credential or cross-cluster access.

## PR 1: Extension, Promise and provisioning

**Files:**
- `promises/application/{promise.yaml,kustomization.yaml,rbac.yaml,example-request.yaml}`
- `promises/application/extension/konstruct-azure-v1alpha1.yaml`
- `promises/application/workflows/resource/configure/{main.go,profile.go,profile_test.go,azure_name.go,azure_name_test.go,xrs.go,xrs_test.go,go.mod,Dockerfile}`
- `appsets/hub/kratix-promises.yaml` (if Promises are listed there)
- `.github/workflows/build-kratix-promises.yml` (matrix)
- `scripts/pin_promise_images.py` (MANIFESTS and IMAGES)
- `tenants/platform/kratix/base/configs/workload/request-owner-policy.yaml` (add the kind)

- [ ] **Step 1: Write the extension YAML** with the kinds and interface types from the spec, and `env` properties `url` and `name`.
- [ ] **Step 2: Write failing `profile_test.go`:**
  - valid: secret_store, object_storage, both;
  - invalid: unknown extension, unknown kind or interface, missing or duplicate env name, duplicate kind, wrong `apiVersion` or `kind`.
- [ ] **Step 3: Implement `profile.go`.** Define Go structs for the envelope (`apiVersion`, `kind`, `metadata`, `workload`, `extensions`, `conditions`) and validate them. Return a list of resolved needs, each with a kind and an env map.
- [ ] **Step 4:** Copy `azure_name.go` and its test vectors from `promises/team-onboarding/workflows/resource/configure/`, then assert that the vectors are identical.
- [ ] **Step 5: Write `xrs.go`.** Emit XNamespace, XKeyVault and XStorageAccount in the same shape as team-onboarding's watcher output. Write `notify.json`. Test the YAML output.
- [ ] **Step 6: Write `promise.yaml`.**
  - The CRD from the spec.
  - Destination selectors, like the other Promises.
  - Pipelines: configure-application, then the ownership gate, then notify, with images pinned by digest after CI.
- [ ] **Step 7:** Write `rbac.yaml`: the `application-requester` ClusterRole and bindings for the brokers and the platform-core group.
- [ ] **Step 8:** Add the Promise to the CI matrix and to the pin script. Add `applicationrequests` to the owner policy.
- [ ] **Step 9:** Validate:
  - `go test ./...` and `go vet ./...`;
  - `kubectl kustomize promises/application`;
  - the Ruby and Python tests, including the owner-policy coverage test.

## PR 2: Deploy the app with env vars, plus an example app

**Files:**
- `promises/application/workflows/resource/configure/{workload.go,workload_test.go}`
- `examples/rc-hello/{main.go,go.mod,Dockerfile,profile.yaml}`
- the CI matrix entry for `rc-hello`
- `promises/application/example-request.yaml`

- [ ] **Step 1: Write failing tests.** For a resolved profile, the Deployment has the image, port and replicas, env names that map to the right URLs, the restricted securityContext, a Service, and a NetworkPolicy.
- [ ] **Step 2:** Implement `workload.go`, writing to `/kratix/output` with namespace `<app>-<env>`.
- [ ] **Step 3: Write the example app.** A tiny Go HTTP server with `/ready`, and a page that shows which declared env vars are set (values masked). Its `profile.yaml` asks for one secret_store and one object_storage.
- [ ] **Step 4:** Validate with Go tests, `go vet`, and a Docker build of the example (CI multi-arch).

## PR 3: Headlamp profile field

**Files:** `headlamp/plugins/konstruct/src/schemaForm.ts` (and its tests), `src/requestForm.tsx`.

- [ ] **Step 1:** Render string fields named `profile` (or with `x-konstruct-ui: textarea` in the CRD) as a multi-line text box, and test it.
- [ ] **Step 2:** Validate with plugin `tsc`, lint and tests.

## After delivery

- [ ] Live checks from the spec, including the resource group, Azure resources, the app env and Slack.
- [ ] Repo: a README section on how to request an Application, and an example profile.
- [ ] Vault (after Ashwin's yes per change):
  - Architecture.md: the Promise catalogue, the Runtime Conditions decision, and the production gap (no app identity).
  - Implementation.md: the progress.
  - Experiments.md: any gotchas.
