import { Box } from '@mui/material';
import Field from '../kratix/form/Field';
import SelectField from '../kratix/form/SelectField';
import type { FormModule, FormProps, FormValues } from '../kratix/form/types';
import { collectErrors, name, oneOf, text } from '../kratix/form/validators';
import {
  GROUP_CHOICE_INITIAL,
  GroupChoiceFields,
  groupChoiceSpec,
  validateGroupChoice,
} from './resourceGroupChoice';

// The fields and checks of backstage/templates/keyvault-request.yaml and
// storage-account-request.yaml. The three Azure Promises take the same spec.
const ENVIRONMENTS = ['dev', 'tst', 'acc', 'prd'] as const;
const LOCATIONS = ['westeurope', 'northeurope'] as const;

export interface AzureResourceOptions {
  /** The request kind, as in the Promise's API. */
  kind: string;
  title: string;
  description: string;
  /** Ends the request name: `<application name>-<environment>-<suffix>`. */
  nameSuffix: string;
  /** Explains what the Promise creates, shown under the application name. */
  namingHelp: string;
  /**
   * True: the user picks a new or an existing resource group (Key Vault and
   * Storage Account). False: the team's group teknologi-eur1-<env>-<app>-rg.
   */
  resourceGroupChoice?: boolean;
}

/**
 * The form of a Promise that creates one Azure resource in a resource group:
 * a new or an existing one (`resourceGroupChoice`), or else the team's group
 * `teknologi-eur1-<environment>-<application name>-rg`.
 */
export function azureResourceForm(options: AzureResourceOptions): FormModule {
  function AzureResourceForm({ values, errors, onChange }: FormProps) {
    return (
      <Box display="flex" flexDirection="column" gap={2}>
        <Field
          name="appName"
          label="Application name"
          value={text(values.appName)}
          onChange={onChange}
          error={errors.appName}
          helperText={`Your onboarded team or application. ${options.namingHelp}`}
          required
        />
        <SelectField
          name="environment"
          label="Environment"
          value={text(values.environment)}
          options={ENVIRONMENTS.map(value => ({ value }))}
          onChange={onChange}
          error={errors.environment}
          required
        />
        <SelectField
          name="location"
          label="Azure region"
          value={text(values.location)}
          options={LOCATIONS.map(value => ({ value }))}
          onChange={onChange}
          error={errors.location}
        />
        {options.resourceGroupChoice && (
          <GroupChoiceFields values={values} errors={errors} onChange={onChange} />
        )}
      </Box>
    );
  }

  return {
    kind: options.kind,
    title: options.title,
    description: options.description,
    initialValues: {
      appName: '',
      environment: 'dev',
      location: 'westeurope',
      ...(options.resourceGroupChoice ? GROUP_CHOICE_INITIAL : {}),
    },
    Form: AzureResourceForm,
    validate: (values: FormValues) =>
      collectErrors({
        appName: name(values.appName, 'Application name', {
          pattern: /^[a-z][a-z0-9-]*$/,
          patternMessage:
            'Application name must start with a lowercase letter and contain only lowercase letters, digits and hyphens',
          maxLength: 20,
        }),
        environment: oneOf(values.environment, 'Environment', ENVIRONMENTS),
        location: oneOf(values.location, 'Azure region', LOCATIONS),
        ...(options.resourceGroupChoice ? validateGroupChoice(values) : {}),
      }),
    requestName: values =>
      `${text(values.appName)}-${text(values.environment)}-${options.nameSuffix}`,
    toSpec: values => ({
      appName: text(values.appName),
      environment: text(values.environment),
      location: text(values.location),
      ...(options.resourceGroupChoice
        ? groupChoiceSpec(values, text(values.environment))
        : {
            resourceGroupName: `teknologi-eur1-${text(values.environment)}-${text(
              values.appName
            )}-rg`,
          }),
    }),
  };
}
