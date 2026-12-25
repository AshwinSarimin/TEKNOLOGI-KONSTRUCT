import { Box } from '@mui/material';
import Field from '../../kratix/form/Field';
import SelectField from '../../kratix/form/SelectField';
import type { FormModule, FormProps, FormValues } from '../../kratix/form/types';
import { collectErrors, name, oneOf, text } from '../../kratix/form/validators';
import { NEW_GROUP_PATTERN, newGroupFullName } from '../resourceGroupChoice';

// The ResourceGroupRequest spec in promises/resource-group/promise.yaml.
// Platform only: the others get a group through their own request.
const ENVIRONMENTS = ['dev', 'tst', 'acc', 'prd'] as const;
const LOCATIONS = ['westeurope', 'northeurope'] as const;

function ResourceGroupForm({ values, errors, onChange }: FormProps) {
  return (
    <Box display="flex" flexDirection="column" gap={2}>
      <Field
        name="name"
        label="Name"
        value={text(values.name)}
        onChange={onChange}
        error={errors.name}
        helperText={`Created as ${newGroupFullName(
          text(values.environment) || '<environment>',
          text(values.name) || '<name>'
        )}.`}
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
    </Box>
  );
}

export const resourceGroupForm: FormModule = {
  kind: 'ResourceGroupRequest',
  title: 'Azure Resource Group',
  description: 'An Azure resource group (platform only)',
  initialValues: { name: '', environment: 'dev', location: 'westeurope' },
  Form: ResourceGroupForm,
  validate: (values: FormValues) =>
    collectErrors({
      name: name(values.name, 'Name', {
        pattern: NEW_GROUP_PATTERN,
        patternMessage:
          'Name must be lowercase letters, digits and single hyphens, starting with a letter',
        maxLength: 40,
      }),
      environment: oneOf(values.environment, 'Environment', ENVIRONMENTS),
      location: oneOf(values.location, 'Azure region', LOCATIONS),
    }),
  requestName: values => `${text(values.name)}-${text(values.environment)}-rg`,
  toSpec: values => ({
    name: text(values.name),
    environment: text(values.environment),
    location: text(values.location),
  }),
};
