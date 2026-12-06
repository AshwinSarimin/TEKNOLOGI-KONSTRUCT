/**
 * Settings for the generic Kratix parts of this plugin.
 *
 * Nothing under `src/kratix/` hard-codes a label, annotation, namespace or
 * business unit name: every value it needs comes from an object of this type,
 * which the platform-specific entry point passes in.
 */
export interface KratixPluginConfig {
  /** Namespace on the platform cluster where all resource requests live. */
  requestNamespace: string;
  /** Annotation that records who created a request (the Kubernetes username). */
  ownerAnnotation: string;
  /** Label that records the business unit a request belongs to. */
  businessUnitLabel: string;
  /**
   * Name of the ConfigMap, in `requestNamespace`, that maps each business unit
   * (key) to the group name a member of that unit carries (value).
   */
  businessUnitConfigMap: string;
  /** Business unit whose members may act for, and see, every business unit. */
  adminBusinessUnit: string;
}
