import { Box } from '@mui/material';
import Field from '../../kratix/form/Field';
import SelectField from '../../kratix/form/SelectField';
import type { FormModule, FormProps, FormValues } from '../../kratix/form/types';
import { collectErrors, name, oneOf, text } from '../../kratix/form/validators';

// The fields and checks of backstage/templates/namespace-request.yaml.
const ENVIRONMENTS = ['dev', 'tst', 'acc', 'prd'] as const;
const NETWORK_VISIBILITIES = ['private', 'public'] as const;

function NamespaceForm({ values, errors, onChange }: FormProps) {
  return (
    <Box display="flex" flexDirection="column" gap={2}>
      <Field
        name="appName"
        label="Application name"
        value={text(values.appName)}
        onChange={onChange}
        error={errors.appName}
        helperText="Lowercase, hyphenated, at most 20 characters. The namespace is named <application name>-<environment>."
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
        name="networkVisibility"
        label="Network visibility"
        value={text(values.networkVisibility)}
        options={NETWORK_VISIBILITIES.map(value => ({ value }))}
        onChange={onChange}
        error={errors.networkVisibility}
        helperText="Private allows ingress only from pods in this namespace; public adds no namespace ingress policy. External access needs a separate route."
      />
    </Box>
  );
}

export const namespaceForm: FormModule = {
  kind: 'NamespaceRequest',
  title: 'Kubernetes namespace',
  description: 'A namespace on the workload cluster, provisioned without approval',
  initialValues: { appName: '', environment: 'dev', networkVisibility: 'private' },
  Form: NamespaceForm,
  validate: (values: FormValues) =>
    collectErrors({
      appName: name(values.appName, 'Application name', {
        pattern: /^[a-z][a-z0-9-]*$/,
        patternMessage:
          'Application name must start with a lowercase letter and contain only lowercase letters, digits and hyphens',
        maxLength: 20,
      }),
      environment: oneOf(values.environment, 'Environment', ENVIRONMENTS),
      networkVisibility: oneOf(
        values.networkVisibility,
        'Network visibility',
        NETWORK_VISIBILITIES
      ),
    }),
  requestName: values => `${text(values.appName)}-${text(values.environment)}-ns`,
  toSpec: values => ({
    namespaceName: `${text(values.appName)}-${text(values.environment)}`,
    environment: text(values.environment),
    networkVisibility: text(values.networkVisibility),
  }),
};
