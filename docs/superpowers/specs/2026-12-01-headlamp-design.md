# Headlamp next to Backstage, with Entra ID sign-in

## Goal and scope

Teams can see Kratix Promises and request them from Headlamp, signed in as themselves through Entra ID. Headlamp is a fourth access layer next to Backstage, kubectl and the REST API. It does not replace Backstage. The Promise CRD stays the only API ("pluggable access layer" principle in Architecture.md).

In scope: the hub cluster only, where Promises and requests live. Out of scope: a view of the workload cluster, because it would need the first cross-cluster Kubernetes credential (rejected in the Architecture decision log, 2026-08-14). Live status of requests is the separate Runtime Conditions and status work.

## Options considered

1. **Sign-in.** (a) One ServiceAccount token per team persona: simple, but not real users. (b) **Entra ID OIDC, selected:** people use their own identity, which matches how Headlamp is used in practice. The hub API server must trust Entra tokens.
2. **Request path.** (a) The plugin calls the REST API broker with one API key: reuses the broker's owner code, but every Headlamp user looks like the same caller. (b) **The Kubernetes API as the signed-in user, selected,** with a built-in `ValidatingAdmissionPolicy` that enforces the owner annotation in the cluster.

## Identity and authentication

- Headlamp reuses the existing Entra app registration that Argo CD and Backstage use for sign-in (Ashwin's decision, 2026-12-01). It needs two additions:
  - the redirect URI `https://headlamp.konstruct.teknologik8s.nl/oidc-callback`;
  - group claims (security groups) and the optional `email` claim. Argo CD and Backstage then also receive a `groups` claim; neither uses it.
- **Accepted trade-off:** the hub API server trusts every token issued for this app, so Argo CD and Backstage hold tokens that are also valid on the Kubernetes API, with the user's own rights. If either service were compromised, those tokens could be used there. This is acceptable for the local PoC. It goes in Architecture.md "Known Production Gaps"; the production fix is a separate app registration for the API server.
- Four Entra security groups: platform-core, product, research and commerce.
- Hub API server flags, set by `scripts/k3d-up.sh`:
  - `oidc-issuer-url=https://login.microsoftonline.com/<tenant>/v2.0`
  - `oidc-client-id=<client ID of the existing Argo CD/Backstage app>`
  - `oidc-username-claim=email`, `oidc-username-prefix=oidc:`
  - `oidc-groups-claim=groups`, `oidc-groups-prefix=oidc:`
- Users appear as `oidc:<email>` and groups as `oidc:<group-object-id>`.
- The client and tenant IDs are not secrets (Architecture.md, "Non-secret shared config"). They live in a committed ConfigMap that `k3d-up.sh` reads.
- No new Key Vault secret. ESO syncs the existing `platform-authentication-client-id` and `platform-authentication-client-secret` into the `headlamp` namespace, as it does for `argocd` and `backstage`.
- k3d cannot change API server flags on an existing cluster, so the hub is recreated once. Check first that no Kratix requests are live.

## Authorization

- Headlamp's own ServiceAccount gets no ClusterRoleBinding. The chart default binds it to `cluster-admin`; that default is turned off. Every API call uses the user's token.
- **View:** a new ClusterRole `promise-viewer` (get, list and watch on `promises.platform.kratix.io`), plus get, list and watch on the request kinds in `kratix-workloads`, for all four groups.
- **Request:** RoleBindings in each Promise's own `promises/<name>/rbac.yaml` reuse the existing `<promise>-requester` ClusterRoles, following the Team Model:
  - Platform Core: all Promises.
  - Product and Research: KeyVault and Namespace.
  - Commerce: Namespace.
  - TeamOnboarding: all four groups.
- No delete rights, the same as the brokers.
- **Owner rule:** a `ValidatingAdmissionPolicy` and its Binding on all request kinds in `kratix-workloads`.
  - `matchConditions` limit it to `request.userInfo.username.startsWith('oidc:')`. Backstage (`backstage/default`), the REST API (`rest-api/rest-api`) and Kratix controllers are not affected; the brokers keep enforcing their own owner rule.
  - CREATE: `teknologi.io/request-owner` must equal `request.userInfo.username`.
  - UPDATE: the existing owner must equal the user, and the owner cannot change.
  - Owners from different channels stay separate (`backstage:…`, `rest-api:…`, `oidc:…`), matching the existing ownership design.

## Headlamp deployment

- Chart `headlamp` 0.46.0 from `https://kubernetes-sigs.github.io/headlamp/`, image `ghcr.io/headlamp-k8s/headlamp`. These are new dependencies, approved by Ashwin on 2026-12-01.
- A new tenant, `tenants/platform/headlamp/`, with the same layout as Backstage:
  - Ingress (traefik) and a cert-manager Certificate (`letsencrypt-staging`, DNS-01);
  - an ExternalSecret for the OIDC secret;
  - a default-deny NetworkPolicy that allows DNS, the API server, Entra on 443, and Traefik inbound;
  - small resource limits.
- A matrix entry in `tenant-platform-controllers` and the hub label `platform.headlamp: "true"`.

## Plugin "Konstruct"

- TypeScript, built with `@kinvolk/headlamp-plugin` (a new dev dependency), in `headlamp/plugins/konstruct/`.
- **Promises:** a list of Promises and whether each is available.
- **Request:** a form generated from the Promise's `spec.api` `openAPIV3Schema.spec`.
  - Supports string, enum, default, required, boolean, integer, string arrays and nested objects, which covers all 5 current Promises.
  - Anything else falls back to Headlamp's YAML editor.
  - No new form library.
- **Submit:**
  1. Read the username from `SelfSubjectReview` (`authentication.k8s.io/v1`).
  2. Set `teknologi.io/request-owner` to that username.
  3. Create the request in `kratix-workloads`.
  4. Show any RBAC or policy error as is.
- **My requests:** the user's own requests, filtered by owner, with their conditions and message.
- **Delivery:** a busybox-based image, built multi-arch by a new workflow. Headlamp loads it through an initContainer that copies the plugin into `/headlamp/plugins`. The image uses `:latest` with `pullPolicy: Always`, the same convention as Backstage and the REST API.

## Verification and rollout

- **Offline:**
  - `kubectl kustomize` of the changed overlays.
  - `helm template` of the chart with base and dev values, asserting there is no cluster-admin binding.
  - The repo's Ruby and Python tests, plus a new Ruby test that every request kind is covered by the policy and has its team bindings.
  - For the plugin: `tsc`, lint and tests.
- **Live, after the hub is recreated:**
  - `headlamp-controllers` is Synced and Healthy.
  - Entra sign-in works.
  - `kubectl auth whoami` with an Entra token shows `oidc:<email>`.
- **Policy, run by an admin with impersonation:** `--dry-run=server --as=oidc:… --as-group=oidc:…`. A wrong owner is denied, the right owner is allowed, and updating another user's request is denied.
- **End to end:**
  - A Commerce member requests a Namespace in Headlamp. The request carries the right owner, and the namespace appears on the workload cluster.
  - A KeyVault request from Commerce is denied, and the UI shows the error.
  - Backstage templates and REST API `/apply` still work.
