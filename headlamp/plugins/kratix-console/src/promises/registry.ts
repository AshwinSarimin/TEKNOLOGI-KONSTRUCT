import type { FormModules } from '../kratix/form/types';
import { namespaceForm } from './namespace/NamespaceForm';
import { teamOnboardingForm } from './team-onboarding/TeamOnboardingForm';

/**
 * This platform's request forms, by request kind. To add a form for another
 * Promise, write a FormModule in its own folder and list it here.
 */
export const formModules: FormModules = Object.fromEntries(
  [namespaceForm, teamOnboardingForm].map(module => [module.kind, module])
);
