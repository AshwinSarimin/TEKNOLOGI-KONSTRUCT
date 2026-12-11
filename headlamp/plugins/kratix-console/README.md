# Kratix plugin for Headlamp

A [Headlamp](https://headlamp.dev) plugin for platforms built on [Kratix](https://kratix.io).
It adds a **Platform** section to the sidebar:

- **Requests**: every request of every installed Promise in the request namespace,
  updated live. For each request it shows the kind, business unit, owner, status
  (Ready, In progress, Waiting for approval, Rejected or Failed) and, for Promises that need
  approval, the approval state with a link to where it is decided. You see your own
  business units by default; members of the admin business unit can also see all
  requests.
- **Request**: pick an installed Promise, fill in its form and submit the request.
  The request is created in the request namespace as the signed-in user, with the
  owner annotation set to your username and the business unit label set to your
  business unit. In one business unit, that unit is used; in more than one, you
  choose. Installed Promises without a form are listed as "no form yet". Errors
  from RBAC or an admission policy are shown as the API server returns them.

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
`src/platform.config.ts`; change them there to fit another platform.

## Adding a form for a Promise

Forms are written in code, one module per Promise, in `src/promises/<promise>/`:

1. Write a `FormModule` (`src/kratix/form/types.ts`): the request `kind` from the
   Promise's API, a `title`, the `initialValues`, a `Form` component, `validate`,
   `requestName` and `toSpec`. Build the form from the fields in `src/kratix/form/`
   (`Field`, `SelectField`, `BooleanField`) and the checks in `validators.ts`.
   `toSpec` receives the business unit chosen on the page, for a spec field that
   must match the label.
2. Add the module to `src/promises/registry.ts`.
3. Test `validate`, `requestName` and `toSpec` next to the module.

The Namespace (`src/promises/namespace/`) and TeamOnboarding
(`src/promises/team-onboarding/`) forms are examples. The Key Vault, Storage
Account and Storage Account (Terraform) forms take the same spec, so they share
one builder (`src/promises/azureResourceForm.tsx`, used in `azureForms.ts`).
A user can only submit a form their group may create (see the Team Model table
in the main README); the API refuses the rest.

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
