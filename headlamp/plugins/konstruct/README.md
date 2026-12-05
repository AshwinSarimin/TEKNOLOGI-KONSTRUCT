# Kratix plugin for Headlamp

A [Headlamp](https://headlamp.dev) plugin for platforms built on [Kratix](https://kratix.io).
It adds a **Platform** section to the sidebar:

- **Requests**: every request of every installed Promise in the request namespace,
  updated live. For each request it shows the kind, business unit, owner, status
  (Ready, In progress, Waiting for approval, Rejected or Failed) and, for Promises that need
  approval, the approval state with a link to where it is decided. You see your own
  business units by default; members of the admin business unit can also see all
  requests.
- **Request**: a placeholder for the request forms.

The plugin uses the Kubernetes API as the signed-in user. It filters for
convenience only; Kubernetes RBAC and admission policies decide what a user may
see and create.

## What it expects on the cluster

- Requests carry a business unit label and an owner annotation.
- A ConfigMap in the request namespace maps each business unit (key) to the group
  name its members carry (value), for example `commerce: "oidc:<group-object-id>"`.
- Promises that need approval write `status.approval` on the request:
  `state` (`Pending`, `Approved` or `Rejected`), and optionally `url`,
  `approvedBy` and `approvedAt`.

## Configuration

The generic code in `src/kratix/` contains no platform-specific names. The label,
annotation, namespace, ConfigMap name and admin business unit come from a
`KratixPluginConfig` (`src/kratix/config.ts`). This repository's values are in
`src/konstrukt.config.ts`; change them there to fit another platform.

## Build and test

Run from this folder:

```sh
npm ci            # install the exact dependencies from package-lock.json
npm test          # unit tests (vitest)
npm run tsc       # type check
npm run lint      # eslint
npm run build     # bundle into dist/main.js
```

`npm run start` runs the plugin against a local Headlamp for development. The
`@kinvolk/headlamp-plugin` version is pinned to match the Headlamp version it is
deployed with.
