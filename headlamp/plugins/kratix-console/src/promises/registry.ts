import type { FormModules } from '../kratix/form/types';
import { keyVaultForm, storageAccountForm, storageAccountTerraformForm } from './azureForms';
import { namespaceForm } from './namespace/NamespaceForm';
import { resourceGroupForm } from './resource-group/ResourceGroupForm';
import { teamOnboardingForm } from './team-onboarding/TeamOnboardingForm';

/**
 * This platform's request forms, by request kind. To add a form for another
 * Promise, write a FormModule in its own folder and list it here.
 */
export const formModules: FormModules = Object.fromEntries(
  [
    namespaceForm,
    resourceGroupForm,
    teamOnboardingForm,
    keyVaultForm,
    storageAccountForm,
    storageAccountTerraformForm,
  ].map(module => [module.kind, module])
);
