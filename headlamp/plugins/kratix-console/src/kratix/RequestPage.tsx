import {
  Alert,
  AlertTitle,
  Box,
  Button,
  CircularProgress,
  List,
  ListItemButton,
  ListItemText,
  Typography,
} from '@mui/material';
import { useMemo, useState } from 'react';
import type { KratixPluginConfig } from './config';
import SelectField from './form/SelectField';
import { submitRequest } from './form/submitRequest';
import type { FormModule, FormModules, FormValues } from './form/types';
import { RequestKind, requestKindsFromPromises, usePromises } from './requests';
import { kindKey, useAllowedKinds } from './useAllowedKinds';
import { useUserBusinessUnits } from './useBusinessUnits';

export interface RequestPageProps {
  config: KratixPluginConfig;
  /** The form for each request kind. Installed Promises without one are listed as "no form yet". */
  formModules: FormModules;
}

/**
 * The request screen: pick an installed Promise, fill in its form, choose the
 * business unit, and create the request as the signed-in user.
 *
 * Built from plain MUI components; wrap it in a Headlamp `SectionBox` for the
 * page title.
 */
export default function RequestPage({ config, formModules }: RequestPageProps) {
  const { promises, error } = usePromises();
  const identity = useUserBusinessUnits(config);
  const installed = useMemo(() => requestKindsFromPromises(promises ?? []), [promises]);
  // Only the kinds the user may create: the API server decides at submit, this keeps the list honest.
  const allowed = useAllowedKinds(installed, config.requestNamespace);
  const kinds = useMemo(
    () => (allowed ? installed.filter(kind => allowed.has(kindKey(kind))) : []),
    [installed, allowed]
  );
  const [selected, setSelected] = useState<RequestKind | null>(null);

  if (error) {
    return <Alert severity="error">Could not list the installed Promises: {error}</Alert>;
  }
  if (identity.error) {
    return (
      <Alert severity="error">Could not determine your business units: {identity.error}</Alert>
    );
  }
  if (promises === null || identity.loading || allowed === null) {
    return <CircularProgress aria-label="Loading" />;
  }
  if (identity.businessUnits.length === 0) {
    return (
      <Alert severity="info">
        <AlertTitle>You are not in a business unit group</AlertTitle>
        Requests are made for a business unit. Ask your platform team to add you to the group of
        your business unit.
      </Alert>
    );
  }
  if (kinds.length === 0) {
    return (
      <Alert severity="info">
        {installed.length === 0
          ? 'No Promises are installed.'
          : 'Your groups may not request any of the installed Promises.'}
      </Alert>
    );
  }

  const module = selected ? formModules[selected.kind] : undefined;
  return (
    <Box display="flex" gap={4} flexWrap="wrap" alignItems="flex-start">
      <PromisePicker
        kinds={kinds}
        formModules={formModules}
        selected={selected}
        onSelect={setSelected}
      />
      {selected && module && (
        // A new key per kind gives each form fresh values.
        <RequestForm
          key={`${selected.group}/${selected.kind}`}
          kind={selected}
          module={module}
          businessUnits={identity.businessUnits}
          username={identity.username}
          config={config}
        />
      )}
    </Box>
  );
}

interface PromisePickerProps {
  kinds: RequestKind[];
  formModules: FormModules;
  selected: RequestKind | null;
  onSelect: (kind: RequestKind) => void;
}

function PromisePicker({ kinds, formModules, selected, onSelect }: PromisePickerProps) {
  return (
    <Box minWidth={240}>
      <Typography variant="h6" component="h2">
        Promise
      </Typography>
      <List dense>
        {kinds.map(kind => {
          const module = formModules[kind.kind];
          return (
            <ListItemButton
              key={`${kind.group}/${kind.kind}`}
              selected={selected?.kind === kind.kind && selected.group === kind.group}
              disabled={!module}
              onClick={() => onSelect(kind)}
            >
              <ListItemText
                primary={module?.title ?? kind.kind}
                secondary={
                  module ? module.description ?? kind.promise : `${kind.promise}: no form yet`
                }
              />
            </ListItemButton>
          );
        })}
      </List>
    </Box>
  );
}

interface RequestFormProps {
  kind: RequestKind;
  module: FormModule;
  businessUnits: string[];
  username: string;
  config: KratixPluginConfig;
}

function RequestForm({ kind, module, businessUnits, username, config }: RequestFormProps) {
  const [values, setValues] = useState<FormValues>(module.initialValues);
  // A user in one business unit makes requests for it; a user in more must choose.
  const [businessUnit, setBusinessUnit] = useState(
    businessUnits.length === 1 ? businessUnits[0] : ''
  );
  const [showErrors, setShowErrors] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const errors = useMemo(() => module.validate(values), [module, values]);
  const { Form } = module;

  function onChange(name: string, value: unknown) {
    setValues(current => ({ ...current, [name]: value }));
    setCreated(null);
  }

  async function onSubmit() {
    setShowErrors(true);
    setSubmitError(null);
    setCreated(null);
    if (Object.keys(errors).length > 0 || !businessUnit) {
      return;
    }
    const name = module.requestName(values);
    setSubmitting(true);
    try {
      await submitRequest(
        {
          kind,
          name,
          spec: module.toSpec(values, { businessUnit }),
          businessUnit,
          username,
        },
        config
      );
      setCreated(name);
    } catch (err) {
      // RBAC and admission policy messages are shown as the API server sent them.
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Box
      component="form"
      display="flex"
      flexDirection="column"
      gap={2}
      flexGrow={1}
      maxWidth={640}
      noValidate
      onSubmit={event => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <Typography variant="h6" component="h2">
        {module.title}
      </Typography>
      <Form values={values} errors={showErrors ? errors : {}} onChange={onChange} />

      {businessUnits.length === 1 ? (
        <Typography variant="body2">Business unit: {businessUnit}</Typography>
      ) : (
        <SelectField
          name="businessUnit"
          label="Business unit"
          value={businessUnit}
          options={businessUnits.map(unit => ({ value: unit }))}
          onChange={(_, value) => setBusinessUnit(value)}
          placeholder="Choose a business unit"
          helperText="You are in more than one business unit: choose the one this request is for."
          required
        />
      )}

      {submitError && <Alert severity="error">{submitError}</Alert>}
      {created && (
        <Alert severity="success">
          Request {created} created. Follow its progress on the Requests screen.
        </Alert>
      )}

      <Box>
        <Button type="submit" variant="contained" disabled={!businessUnit || submitting}>
          Submit
        </Button>
      </Box>
    </Box>
  );
}
