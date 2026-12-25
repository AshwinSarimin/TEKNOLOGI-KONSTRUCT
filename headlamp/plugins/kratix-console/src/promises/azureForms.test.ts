import { describe, expect, it } from 'vitest';
import type { FormModule } from '../kratix/form/types';
import { keyVaultForm, storageAccountForm, storageAccountTerraformForm } from './azureForms';

const valid = { appName: 'orders', environment: 'dev', location: 'westeurope' };
const group = { resourceGroupMode: 'new', resourceGroupName: 'orders', existingResourceGroup: '' };

describe.each([
  [keyVaultForm, 'KeyVaultRequest', 'orders-dev-kv', true],
  [storageAccountForm, 'StorageAccountRequest', 'orders-dev-sa', true],
  [storageAccountTerraformForm, 'StorageAccountTerraformRequest', 'orders-dev-sa-tf', false],
] as [FormModule, string, string, boolean][])('%#', (form, kind, requestName, hasChoice) => {
  const base = { ...valid, ...(hasChoice ? group : {}) };
  it('creates the right kind', () => {
    expect(form.kind).toBe(kind);
  });

  it('accepts a valid request', () => {
    expect(form.validate(base)).toEqual({});
  });

  it.each(['Bad_Name', '1orders', ''])('rejects the appName %j', appName => {
    expect(form.validate({ ...base, appName })).toHaveProperty('appName');
  });

  it('limits appName to 20 characters', () => {
    expect(form.validate({ ...base, appName: 'a'.repeat(20) })).toEqual({});
    expect(form.validate({ ...base, appName: 'a'.repeat(21) })).toHaveProperty('appName');
  });

  it('rejects an unknown environment and region', () => {
    const errors = form.validate({ ...base, environment: 'qa', location: 'mars' });
    expect(errors).toHaveProperty('environment');
    expect(errors).toHaveProperty('location');
  });

  it('names the request', () => {
    expect(form.requestName(valid)).toBe(requestName);
  });

  it('builds the spec like the Backstage templates', () => {
    const spec = form.toSpec({ ...base, environment: 'tst' }, { businessUnit: 'product' });
    expect(spec).toEqual(
      hasChoice
        ? {
            appName: 'orders',
            environment: 'tst',
            location: 'westeurope',
            resourceGroupName: 'teknologi-eur1-tst-orders-rg',
            createResourceGroup: true,
          }
        : {
            appName: 'orders',
            environment: 'tst',
            location: 'westeurope',
            resourceGroupName: 'teknologi-eur1-tst-orders-rg',
          }
    );
  });

  it('starts with the template defaults', () => {
    expect(form.initialValues).toEqual({
      appName: '',
      environment: 'dev',
      location: 'westeurope',
      ...(hasChoice ? group : {}),
      ...(hasChoice ? { resourceGroupName: '' } : {}),
    });
  });
});

describe.each([keyVaultForm, storageAccountForm])('the resource group choice of %#', form => {
  const base = { ...valid, ...group };

  it('uses an existing group as it is and does not create it', () => {
    const values = {
      ...base,
      resourceGroupMode: 'existing',
      existingResourceGroup: 'teknologi-eur1-dev-platform-rg',
    };
    expect(form.validate(values)).toEqual({});
    expect(form.toSpec(values, { businessUnit: 'product' })).toMatchObject({
      resourceGroupName: 'teknologi-eur1-dev-platform-rg',
      createResourceGroup: false,
    });
  });

  it('names a new group after the name chosen, not the application', () => {
    expect(
      form.toSpec({ ...base, resourceGroupName: 'shared' }, { businessUnit: 'product' })
    ).toMatchObject({
      resourceGroupName: 'teknologi-eur1-dev-shared-rg',
      createResourceGroup: true,
    });
  });

  it.each(['', 'Shared', 'a--b', '1a', 'a'.repeat(41)])('rejects the new group name %j', name => {
    expect(form.validate({ ...base, resourceGroupName: name })).toHaveProperty('resourceGroupName');
  });

  it.each(['', 'my-group', 'teknologi-eur1-dev-Platform-rg', 'teknologi-eur1-qa-platform-rg'])(
    'rejects the existing group %j',
    existing => {
      expect(
        form.validate({ ...base, resourceGroupMode: 'existing', existingResourceGroup: existing })
      ).toHaveProperty('existingResourceGroup');
    }
  );
});
