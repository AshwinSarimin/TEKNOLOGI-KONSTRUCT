import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { KratixPluginConfig } from './config';
import Field from './form/Field';
import type { FormModule } from './form/types';
import RequestPage from './RequestPage';
import type { KratixPromise } from './requests';
import type { UserBusinessUnits } from './useBusinessUnits';

let promises: KratixPromise[] | null = [];
vi.mock('./requests', async importOriginal => ({
  ...(await importOriginal<typeof import('./requests')>()),
  usePromises: () => ({ promises, error: null }),
}));

// The Crd module is loaded by ./requests; the page only needs its pure functions.
vi.mock('@kinvolk/headlamp-plugin/lib/Crd', () => ({ makeCustomResourceClass: vi.fn() }));

// null: the user may create every kind; otherwise only the kinds named here (group/kind).
let allowedKeys: string[] | null = null;
vi.mock('./useAllowedKinds', () => ({
  kindKey: (kind: { group: string; kind: string }) => `${kind.group}/${kind.kind}`,
  useAllowedKinds: (kinds: { group: string; kind: string }[]) =>
    new Set(
      kinds
        .map(k => `${k.group}/${k.kind}`)
        .filter(key => allowedKeys === null || allowedKeys.includes(key))
    ),
}));

let identity: UserBusinessUnits;
vi.mock('./useBusinessUnits', () => ({
  useUserBusinessUnits: () => identity,
}));

const submitRequest = vi.fn();
vi.mock('./form/submitRequest', () => ({
  submitRequest: (...args: unknown[]) => submitRequest(...args),
}));

const config: KratixPluginConfig = {
  requestNamespace: 'requests',
  ownerAnnotation: 'example.com/owner',
  businessUnitLabel: 'example.com/business-unit',
  businessUnitConfigMap: 'unit-groups',
  adminBusinessUnit: 'admins',
};

function promise(name: string, kind: string, plural: string): KratixPromise {
  return {
    metadata: { name },
    spec: {
      api: {
        spec: {
          group: 'marketplace.example.com',
          names: { kind, plural },
          versions: [{ name: 'v1alpha1', served: true, storage: true }],
        },
      },
    },
  };
}

const databaseForm: FormModule = {
  kind: 'Database',
  title: 'Database',
  initialValues: { dbName: '' },
  Form: ({ values, errors, onChange }) => (
    <Field
      name="dbName"
      label="Database name"
      value={String(values.dbName ?? '')}
      error={errors.dbName}
      onChange={onChange}
    />
  ),
  validate: values => (values.dbName ? {} : { dbName: 'Database name is required' }),
  requestName: values => `${values.dbName}-db`,
  toSpec: (values, { businessUnit }) => ({ name: values.dbName, owner: businessUnit }),
};

const formModules = { Database: databaseForm };

function withUnits(businessUnits: string[]): UserBusinessUnits {
  return {
    username: 'oidc:jane',
    groups: [],
    businessUnits,
    isAdmin: false,
    loading: false,
    error: null,
  };
}

async function openDatabaseForm() {
  const user = userEvent.setup();
  render(<RequestPage config={config} formModules={formModules} />);
  await user.click(screen.getByRole('button', { name: /Database/ }));
  await user.type(screen.getByLabelText(/Database name/), 'orders');
  return user;
}

describe('RequestPage', () => {
  beforeEach(() => {
    promises = [promise('database', 'Database', 'databases')];
    allowedKeys = null;
    submitRequest.mockReset();
    submitRequest.mockResolvedValue(undefined);
  });

  describe('the Promise list', () => {
    it('lists only the kinds the user may create', async () => {
      identity = withUnits(['sales']);
      promises = [
        promise('database', 'Database', 'databases'),
        promise('queue', 'Queue', 'queues'),
      ];
      allowedKeys = ['marketplace.example.com/Database'];
      render(<RequestPage config={config} formModules={formModules} />);

      expect(screen.getByRole('button', { name: /Database/ })).toBeInTheDocument();
      expect(screen.queryByText(/Queue/)).not.toBeInTheDocument();
    });

    it('says so when the user may create none of them', async () => {
      identity = withUnits(['sales']);
      allowedKeys = [];
      render(<RequestPage config={config} formModules={formModules} />);

      expect(screen.getByText(/may not request any of the installed Promises/)).toBeInTheDocument();
    });
  });

  describe('business unit choice', () => {
    it('uses the only business unit without asking', async () => {
      identity = withUnits(['sales']);
      const user = await openDatabaseForm();

      expect(screen.queryByRole('combobox', { name: /Business unit/ })).not.toBeInTheDocument();
      expect(screen.getByText(/sales/)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Submit' }));
      await waitFor(() => expect(submitRequest).toHaveBeenCalledTimes(1));
      expect(submitRequest).toHaveBeenCalledWith(
        {
          kind: expect.objectContaining({ kind: 'Database', plural: 'databases' }),
          name: 'orders-db',
          spec: { name: 'orders', owner: 'sales' },
          businessUnit: 'sales',
          username: 'oidc:jane',
        },
        config
      );
    });

    it('makes a user in two business units choose one before Submit is enabled', async () => {
      identity = withUnits(['research', 'sales']);
      const user = await openDatabaseForm();

      const select = screen.getByRole('combobox', { name: /Business unit/ });
      expect(select).toBeRequired();
      expect(select).toHaveValue('');
      expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();

      await user.selectOptions(select, 'sales');
      const submit = screen.getByRole('button', { name: 'Submit' });
      expect(submit).toBeEnabled();

      await user.click(submit);
      await waitFor(() => expect(submitRequest).toHaveBeenCalledTimes(1));
      expect(submitRequest.mock.calls[0][0]).toMatchObject({
        businessUnit: 'sales',
        spec: { owner: 'sales' },
      });
    });

    it('shows no form to a user without a business unit', () => {
      identity = withUnits([]);
      render(<RequestPage config={config} formModules={formModules} />);

      expect(screen.getByText('You are not in a business unit group')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Database/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Submit' })).not.toBeInTheDocument();
    });
  });

  describe('Promise list', () => {
    it('lists an installed Promise without a form module as "no form yet"', () => {
      identity = withUnits(['sales']);
      promises = [
        promise('database', 'Database', 'databases'),
        promise('message-queue', 'Queue', 'queues'),
      ];
      render(<RequestPage config={config} formModules={formModules} />);

      expect(screen.getByRole('button', { name: /Database/ })).toBeEnabled();
      expect(screen.getByText(/no form yet/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Queue/ })).toHaveAttribute(
        'aria-disabled',
        'true'
      );
    });
  });

  describe('submit', () => {
    beforeEach(() => {
      identity = withUnits(['sales']);
    });

    it('shows validation errors and does not submit', async () => {
      const user = userEvent.setup();
      render(<RequestPage config={config} formModules={formModules} />);
      await user.click(screen.getByRole('button', { name: /Database/ }));
      await user.click(screen.getByRole('button', { name: 'Submit' }));

      expect(screen.getByText('Database name is required')).toBeInTheDocument();
      expect(submitRequest).not.toHaveBeenCalled();
    });

    it('shows an error from the API unchanged', async () => {
      const message =
        "Forbidden - ValidatingAdmissionPolicy 'request-owner' denied request: wrong business unit";
      submitRequest.mockRejectedValue(new Error(message));
      const user = await openDatabaseForm();
      await user.click(screen.getByRole('button', { name: 'Submit' }));

      expect(await screen.findByText(message)).toBeInTheDocument();
    });

    it('confirms the created request', async () => {
      const user = await openDatabaseForm();
      await user.click(screen.getByRole('button', { name: 'Submit' }));

      expect(await screen.findByText(/orders-db/)).toBeInTheDocument();
    });
  });
});
