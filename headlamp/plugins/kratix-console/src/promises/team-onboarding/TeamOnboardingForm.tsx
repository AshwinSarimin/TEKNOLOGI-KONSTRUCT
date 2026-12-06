import { Box, Typography } from '@mui/material';
import BooleanField from '../../kratix/form/BooleanField';
import Field from '../../kratix/form/Field';
import SelectField from '../../kratix/form/SelectField';
import type { FormModule, FormProps, FormValues } from '../../kratix/form/types';
import { collectErrors, name, oneOf, required, text } from '../../kratix/form/validators';

// The TeamOnboardingRequest spec in promises/team-onboarding/promise.yaml, with
// the checks of the Backstage onboarding wizard
// (backstage/templates/onboarding-wizard.yaml). `spec.businessUnit` is not a
// field here: it is the business unit chosen on the request page, so the spec
// and the business unit label always agree.
const ENVIRONMENTS = [
  { value: 'dev', label: 'Development' },
  { value: 'tst', label: 'Test' },
  { value: 'acc', label: 'Acceptance' },
  { value: 'prd', label: 'Production' },
];
const LOCATIONS = [
  { value: 'westeurope', label: 'West Europe' },
  { value: 'northeurope', label: 'North Europe' },
];

function TeamOnboardingForm({ values, errors, onChange }: FormProps) {
  return (
    <Box display="flex" flexDirection="column" gap={2}>
      <Field
        name="appName"
        label="Team name"
        value={text(values.appName)}
        onChange={onChange}
        error={errors.appName}
        helperText="Unique team identifier, lowercase and hyphenated, for example commerce-payments."
        required
      />
      <Field
        name="displayName"
        label="Display name"
        value={text(values.displayName)}
        onChange={onChange}
        error={errors.displayName}
        helperText='Human-readable name, for example "Commerce Payments".'
        required
      />
      <Field
        name="description"
        label="Description"
        value={text(values.description)}
        onChange={onChange}
        helperText="What does your team own or build?"
        multiline
      />
      <Field
        name="productOwner"
        label="Product owner"
        value={text(values.productOwner)}
        onChange={onChange}
        error={errors.productOwner}
        helperText="Catalog entity ref, for example user:default/jane-doe."
        required
      />
      <Field
        name="engineeringManager"
        label="Engineering manager"
        value={text(values.engineeringManager)}
        onChange={onChange}
        helperText="Catalog entity ref."
      />
      <Field
        name="teamMembers"
        label="Team members"
        value={text(values.teamMembers)}
        onChange={onChange}
        helperText="Catalog entity refs, separated by commas."
      />
      <SelectField
        name="environment"
        label="Environment"
        value={text(values.environment)}
        options={ENVIRONMENTS}
        onChange={onChange}
        error={errors.environment}
        required
      />
      <SelectField
        name="location"
        label="Azure region"
        value={text(values.location)}
        options={LOCATIONS}
        onChange={onChange}
        error={errors.location}
        required
      />
      <Typography variant="subtitle2">Resources</Typography>
      <BooleanField
        name="namespace"
        label="Kubernetes namespace"
        value={values.namespace === true}
        onChange={onChange}
        helperText="A namespace on the workload cluster for the team's workloads."
      />
      <BooleanField
        name="keyvault"
        label="Azure Key Vault"
        value={values.keyvault === true}
        onChange={onChange}
        helperText="For credentials, API keys and certificates."
      />
      <BooleanField
        name="storageAccount"
        label="Azure Storage Account"
        value={values.storageAccount === true}
        onChange={onChange}
        helperText="Blob and file storage."
      />
    </Box>
  );
}

/** Splits a comma-separated list, dropping empty entries. */
function list(value: unknown): string[] {
  return text(value)
    .split(',')
    .map(item => item.trim())
    .filter(item => item !== '');
}

export const teamOnboardingForm: FormModule = {
  kind: 'TeamOnboardingRequest',
  title: 'Team onboarding',
  description: 'Register a team and its resources; a platform engineer approves the pull request',
  initialValues: {
    appName: '',
    displayName: '',
    description: '',
    productOwner: '',
    engineeringManager: '',
    teamMembers: '',
    environment: 'dev',
    location: 'westeurope',
    namespace: true,
    keyvault: false,
    storageAccount: false,
  },
  Form: TeamOnboardingForm,
  validate: (values: FormValues) =>
    collectErrors({
      appName: name(values.appName, 'Team name', {
        pattern: /^[a-z0-9-]+$/,
        patternMessage: 'Team name may contain only lowercase letters, digits and hyphens',
      }),
      displayName: required(values.displayName, 'Display name'),
      productOwner: required(values.productOwner, 'Product owner'),
      environment: oneOf(
        values.environment,
        'Environment',
        ENVIRONMENTS.map(e => e.value)
      ),
      location: oneOf(
        values.location,
        'Azure region',
        LOCATIONS.map(l => l.value)
      ),
    }),
  // As the Backstage onboarding wizard names it: <team name>-<environment>-onboarding.
  requestName: values => `${text(values.appName)}-${text(values.environment)}-onboarding`,
  toSpec: (values, { businessUnit }) => ({
    appName: text(values.appName),
    displayName: text(values.displayName),
    businessUnit,
    description: text(values.description),
    productOwner: text(values.productOwner),
    engineeringManager: text(values.engineeringManager),
    teamMembers: list(values.teamMembers),
    environment: text(values.environment),
    location: text(values.location),
    resources: {
      namespace: values.namespace === true,
      keyvault: values.keyvault === true,
      storageAccount: values.storageAccount === true,
    },
  }),
};
