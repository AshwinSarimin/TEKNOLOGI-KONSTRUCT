# Platform model

`model.yaml` is the single source of truth for business units, their Entra
groups and who may request which Promise.

- Change a right or add a business unit: edit `model.yaml`, run
  `ruby scripts/render-model.rb`, commit the model and the rendered files.
- CI runs `ruby scripts/render-model.rb --check` and `tests/platform_model_test.rb`.
  A hand edit of a rendered file fails the check.
- Rendered: `promises/*/rbac.yaml`, the `business-unit-groups` ConfigMap, the
  Headlamp RBAC and `accessLevels.generated.ts` (Backstage). Checked, not
  rendered: the business-unit enums, the template access labels, the Backstage
  `Group` entities and `adminBusinessUnit` in the Headlamp plugin.
- A new business unit also needs its Entra group (by hand), a Backstage `Group`
  entity and a label value in the Team onboarding enum; the tests name what is missing.
