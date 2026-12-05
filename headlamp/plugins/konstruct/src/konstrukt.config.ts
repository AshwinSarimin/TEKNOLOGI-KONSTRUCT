import type { KratixPluginConfig } from './kratix/config';

/** Konstrukt's values for the generic Kratix parts of the plugin. */
export const konstruktConfig: KratixPluginConfig = {
  requestNamespace: 'kratix-workloads',
  ownerAnnotation: 'teknologi.io/request-owner',
  businessUnitLabel: 'teknologi.io/business-unit',
  businessUnitConfigMap: 'business-unit-groups',
  adminBusinessUnit: 'platform-core',
};
