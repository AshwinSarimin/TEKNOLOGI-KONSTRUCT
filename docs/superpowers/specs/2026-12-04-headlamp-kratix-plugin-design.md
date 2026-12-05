# Headlamp Kratix plugin: request, approve and follow platform resources

Supersedes PR 2 and PR 3 of [the 2026-12-01 Headlamp plan](../plans/2026-12-01-headlamp.md) (spec: [2026-12-01-headlamp-design.md](2026-12-01-headlamp-design.md)). PR 1 of that plan (Headlamp with Entra sign-in) is live and unchanged. The identity, RBAC and deployment sections of the 2026-12-01 spec still hold, except where this document changes them.

## Intent and why

Customers request platform resources in Headlamp. They follow those requests in Headlamp until the resources are live. They never need Backstage, Teams or a ticket. Backstage stays as the heavier portal, so this plugin is a second front door and not a replacement. Architecture.md's principle "Pluggable access layer" holds: the Promise API is the stable contract, and the portal can be swapped.

Why Headlamp:
- Backstage takes too much work to build and maintain.
- Guida already uses Headlamp as the UI for its customers.
- Many users want only Headlamp.

Why it matters beyond Konstrukt:
- As far as we found (2026-12-04), there is no Kratix plugin for Headlamp.
- After it works in Konstrukt, the plugin moves to its own public open-source repo.
- It is material for blogs, talks and the Kratix community.

The story to tell: the plugin stays thin because Kratix does the hard work. Kratix handles the orchestration, the approval, the pipelines, the multi-cluster placement and the notifications.

First user story:
1. A customer needs a namespace. Today they ask in Teams.
2. Instead, they open Headlamp on the management (hub) cluster, pick the Promise, fill in its fields and submit.
3. Depending on the Promise, the request is provisioned straight away, or a platform reviewer must merge an approval PR on the state repo first.
4. The customer sees the status in Headlamp, with a link to the PR while it waits for approval.
5. Slack messages come from Kratix as they do today.

## Goals, non-goals, anti-goals

Goals:
- A request form per Promise, written in code.
- One requests screen, the same for customers and the platform team:
  - a customer sees their business unit's requests by default;
  - Platform Core can see everything;
  - each request shows its status, its approval with the PR link, and any failure.
- The approval flow is exactly the existing Kratix flow (team-onboarding: the PR on TEKNOLOGI-KONSTRUCT-STATE, `pr-watcher`). Headlamp adds no approval mechanism of its own.
- The plugin does not depend on the state store. It shows what the Promise pipeline writes into the request status, so GitHub, GitLab or a bucket only change the pipeline.
- The code is ready to be split into its own repo: the generic Kratix parts are separate from the Konstrukt forms.

Non-goals for this version:
- a separate platform screen (an overview across teams, or a stuck-requests view beyond the status filter);
- approving inside Headlamp;
- teams below the business units;
- other state stores;
- Guida;
- publishing to Artifact Hub.

Anti-goals:
- A plugin that only works with Konstrukt's names.
- Security that depends on the plugin. The plugin filters for convenience; Kubernetes RBAC and admission policy enforce.
- A namespace per team on the hub. This was rejected twice in the Architecture.md Decision Log (2026-06-10, 2026-07-26). It would also copy every pipeline secret into every team namespace, because Kratix runs pipelines in the request's namespace.

## Approaches considered

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | The plugin talks to the Kubernetes API as the signed-in user. One plugin, with a form module per Promise and shared Kratix parts in their own folder. | Each new Promise needs a plugin release. No backend; RBAC and admission see the real user. | **Selected** (Ashwin, 2026-12-04) |
| B | The plugin calls the REST API broker. | An extra hop, and Kubernetes sees the broker, not the user. It is useless outside Konstrukt. | Rejected |
| C | A shared `headlamp-kratix` library, and each Promise ships its own small plugin. | The most open-source friendly, but too much packaging for a first version. | Later. A is laid out so it can split into C |
| | Forms generated from the Promise schema (the 2026-12-01 plan) | Plug and play, but less control over the UX. | Rejected by Ashwin: forms are written in code |
| | A namespace per team for requests, so RBAC separates the views | It goes against the Decision Log and copies secrets into each namespace. | Rejected; one namespace, `kratix-workloads` |

## Design

### Request ownership and the business unit label

Every request created in `kratix-workloads` carries:
- the annotation `teknologi.io/request-owner: <username>`, from the 2026-12-01 spec (unchanged);
- the label `teknologi.io/business-unit: <bu>`, where `<bu>` is one of `platform-core`, `product`, `research` or `commerce` (new).

The business units map one to one to the four existing Entra groups. The mapping lives in one ConfigMap on the hub, `kratix-workloads/business-unit-groups`:

```yaml
data:
  platform-core: "oidc:f9863138-c260-46b4-bd2e-6f1525df9b15"
  product:       "oidc:3d9e6a13-c479-4d12-8f85-38b1ccb8236b"
  research:      "oidc:ee30e4b0-08d2-4327-9ad2-f16d7fda862e"
  commerce:      "oidc:e09d0b83-07d9-405b-b9de-ee6b79478fe9"
```

The admission policy and the plugin both read this ConfigMap, so there is one mapping. Group object IDs are not secrets.

### Admission policy (replaces PR 2's policy)

A ValidatingAdmissionPolicy (built into Kubernetes, no new dependency) and a Binding:
- **Applies to:** CREATE and UPDATE of every request kind in `kratix-workloads`.
- **matchConditions:** `oidc:` users only, as in 2026-12-01. Backstage, the REST API and the Kratix controllers are not affected.
- **paramKind:** ConfigMap, with a `paramRef` to `business-unit-groups`.
- **Rules:**
  - Owner, as in 2026-12-01:
    - CREATE: the owner annotation equals `request.userInfo.username`.
    - UPDATE: the old and the new owner both equal the user.
  - Business unit, new:
    - CREATE: the label must be present and must be a key of the ConfigMap. The user's groups must contain that key's group, unless the user is in the platform-core group.
    - UPDATE: the label cannot change.
- **Actions:** `failurePolicy: Fail`, `validationActions: [Deny]`.

RBAC (who may create which kind) is unchanged from the 2026-12-01 spec: Team Model RoleBindings per Promise, no delete rights.

### Approval status contract

Each Promise that needs approval writes one block into the request status:

```yaml
status:
  approval:
    state: Pending            # Pending | Approved | Rejected
    url: https://github.com/AshwinSarimin/TEKNOLOGI-KONSTRUCT-STATE/pull/42   # optional
    approvedBy: <login>       # set when Approved
    approvedAt: <RFC 3339>    # set when Approved
```

- The plugin shows only this block, so it never needs to know what kind of state store is behind it. A Promise without approval does not write the block.
- Today's team-onboarding status has the top-level fields `phase`, `prUrl`, `approvedBy` and `approvedAt`. They are replaced in one step (Ashwin, 2026-12-04):
  - `prUrl`, `approvedBy` and `approvedAt` move into `approval`;
  - `phase` stays, because it describes the whole request, not only the approval.
- No transition period is needed. Only the CRD status schema in `promise.yaml` declares these fields (checked 2026-12-04); Backstage, the REST API and the notify code don't read them.
- Who writes what:
  - the configure stage (`configure.go`) writes `Pending` and the PR link;
  - `writeWatcherStatus` (`watcher.go`) writes `Approved` and who approved;
  - a PR closed without merging becomes `Rejected`: the watcher writes `Rejected` with a `message` (ask the platform team to delete the request, then submit it again: requesters have no delete right), then writes `workflow-control.yaml` with `suspend: true` and exits 0. A non-zero exit would stop Kratix from applying the status.
- Pipelines write the status to `/kratix/metadata/status.yaml`, the only status file Kratix reads (`status.json` is ignored). The content may be JSON, which is valid YAML.
- Pending and Rejected set `approvedBy` and `approvedAt` to `null`: Kratix applies status as a JSON merge patch, so only an explicit null removes a stale record. The already-onboarded fast path in configure writes `Approved` without `approvedBy`.
- `promise.yaml` declares `approval` in the status schema of every Promise that writes it. Undeclared status fields were silently dropped before (vault, "DHL design review — Kratix findings" #1).
- These are our own fields, not Kratix's. Kratix has no approval fields (checked against docs.kratix.io/main/reference/resources/status, 2026-12-04). For everything else the plugin uses what Kratix sets itself:
  - `status.message`;
  - the conditions `ConfigureWorkflowCompleted`, `WorksSucceeded` and `Reconciled`;
  - `status.kratix.workflows`, a map keyed by workflow whose entries each hold `pipelines[]` (with `phase`), used for the "failed" filter. The plugin reads `pipelines[]` from every entry, and also accepts a flat `workflows.pipelines[]`.

This contract is meant to be proposed to the Kratix community later, as a shared approval shape that any portal can show.

### Plugin

TypeScript, built with `@kinvolk/headlamp-plugin` (the dev dependency approved on 2026-12-01). It lives in `headlamp/plugins/konstruct/`:

```
src/
  kratix/            generic and kept free of Konstrukt names (becomes the library, approach C)
    requests.ts        list the request kinds from the installed Promises (spec.api), and watch the requests
    RequestList.tsx    the requests screen: filters, columns, status and approval
    ApprovalCell.tsx   shows status.approval (state, link, approver)
    form/              field components, validation, the submit helper (SelfSubjectReview, owner, label, create)
    config.ts          label and annotation keys, the request namespace and the mapping ConfigMap name, in one place
  promises/          Konstrukt-specific: one form module per Promise
    namespace/
    team-onboarding/
  index.tsx          sidebar section "Platform", routes: Request (Promise picker, then form) and Requests
```

**Request screen:**
1. It lists the Promises that are installed (`promises.platform.kratix.io`) and have a form module. Promises without one are listed as "no form yet".
2. The form module renders the fields and validates them.
3. Submit does four things:
   - reads the user and their groups with `SelfSubjectReview`;
   - reads `business-unit-groups`;
   - picks the business unit. With one match it is set automatically. With more than one, a select appears. Platform Core sees all four.
   - sets the owner annotation and the label, and creates the request.
4. RBAC and policy errors are shown as they come back.

**Requests screen:**
- The list covers every request kind and is updated live.
- By default it shows the user's business units. Platform Core has an "All" toggle, which is a filter, not access control.
- Columns: name, kind, business unit, owner, Ready condition and message, approval (state, PR link, approver), age.
- A status filter shows all, waiting for approval, rejected, failed, in progress or ready. "Failed" means `Ready=False` with a failure reason, or a failed pipeline. "Rejected" means `approval.state` is `Rejected` (a failure takes precedence). This filter is the first step toward the later platform overview.

**First version:** the Namespace form (provisioned straight away) and the TeamOnboarding form (with PR approval). Together they show both paths. The KeyVault and Storage Account forms come after that.

**Delivery:**
- As in the 2026-12-01 plan: a busybox-based plugin image, which a Headlamp initContainer copies into `/headlamp/plugins`.
- Change from 2026-12-01: there is no `:latest`. CI builds the image for amd64 and arm64 and tags it with the commit SHA. The tag job commits that tag into the Headlamp values, the same as for the Promise images (`.github/scripts/commit-image-tag.sh`, the `prd` environment).

### Backstage parity

The Backstage templates add the same `teknologi.io/business-unit` label to the requests they create.
- The policy doesn't check Backstage requests, because they don't come from an `oidc:` user.
- Without the label, Backstage requests would not appear in the business unit view in Headlamp.
- Backstage already knows the user's group from its catalog.

The drift between Backstage's catalog groups and the Entra groups remains a known follow-up (2026-12-01 spec, "One source of team membership").

### Slack

No change. The Kratix pipelines (`promises/shared/notify`) and `notify-watcher` send the messages. The message to the platform team about a new PR, and to the customer about approval and live, already exist for team-onboarding.

## Tests

No Ruby (Ashwin, 2026-12-04).

- **Plugin:** TypeScript tests (`headlamp-plugin test`) for:
  - each form module's validation;
  - the business unit choice, for zero, one or several groups, and for platform-core;
  - the filter logic;
  - `ApprovalCell`, for each state and with or without a URL.
- **Team-onboarding status:** Go tests next to the existing `approval_test.go`, covering the `approval` block for Pending, Approved and Rejected.
- **Admission policy:** a Go test with `envtest` (Ashwin, 2026-12-04).
  - It starts a real kube-apiserver binary, so the real CEL engine evaluates the policy and its ConfigMap params.
  - Cases: right owner and business unit allowed; wrong owner denied; a business unit the user is not in denied; platform-core allowed for any business unit; a missing or unknown label denied; a label change on UPDATE denied; a non-`oidc:` user not affected.
  - Chainsaw and live-only checks were considered: Chainsaw is a new dependency and needs a cluster in CI, and live-only checks leave nothing in CI.
  - The live impersonation dry-runs from the 2026-12-01 spec stay as the after-merge check.
- **Offline:** `kubectl kustomize` of the changed overlays and `helm template` of the Headlamp values.
- **Live:**
  - A Commerce test user requests a Namespace in Headlamp. The request carries the right owner and label, appears in Commerce's view and not in Product's, and the namespace appears on the workload cluster.
  - A request with another business unit's label is denied.
  - A TeamOnboarding request shows Pending with the PR link. After the merge it shows Approved, with who approved and when.
  - Backstage and the REST API still work.

## Risks

- **Kratix status writes.** Check that a later pipeline stage (pr-watcher) does not erase the `approval` block written by an earlier stage, or that the watcher writes the complete block again. Verify this during the build.
- **Entra group overage.** Above 200 groups the token carries no groups, and the policy would deny the request. That does not happen in this tenant (2026-12-01 spec).
- **The plugin API can change** between Headlamp versions. Pin the `@kinvolk/headlamp-plugin` version to the Headlamp chart version.
- **The mapping ConfigMap can drift from Entra.** It changes only when a business unit is added, through a PR.

## Out of scope

- A platform screen.
- Approving in Headlamp.
- An Entra group per team.
- Other state stores.
- Guida.
- Publishing the plugin and moving it to its own repo. That is a later decision, possibly together with the Konstrukt fresh start.
- The KeyVault and Storage Account forms, which come after the first version.

## Decisions (Ashwin, 2026-12-04)

1. The policy test is a Go test with `envtest`.
2. The business unit is a label that the plugin sets and the policy validates. The mapping lives in one ConfigMap used as policy params.
3. Team-onboarding's approval fields move into `status.approval` in one step, with no transition period.
