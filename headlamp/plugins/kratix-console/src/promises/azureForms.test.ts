import { describe, expect, it } from 'vitest';
import { keyVaultForm, storageAccountForm, storageAccountTerraformForm } from './azureForms';

const valid = { appName: 'orders', environment: 'dev', location: 'westeurope' };

describe.each([
  [keyVaultForm, 'KeyVaultRequest', 'orders-dev-kv'],
  [storageAccountForm, 'StorageAccountRequest', 'orders-dev-sa'],
  [storageAccountTerraformForm, 'StorageAccountTerraformRequest', 'orders-dev-sa-tf'],
])('%#', (form, kind, requestName) => {
  it('creates the right kind', () => {
    expect(form.kind).toBe(kind);
  });

  it('accepts a valid request', () => {
    expect(form.validate(valid)).toEqual({});
  });

  it.each(['Bad_Name', '1orders', ''])('rejects the appName %j', appName => {
    expect(form.validate({ ...valid, appName })).toHaveProperty('appName');
  });

  it('limits appName to 20 characters', () => {
    expect(form.validate({ ...valid, appName: 'a'.repeat(20) })).toEqual({});
    expect(form.validate({ ...valid, appName: 'a'.repeat(21) })).toHaveProperty('appName');
  });

  it('rejects an unknown environment and region', () => {
    const errors = form.validate({ ...valid, environment: 'qa', location: 'mars' });
    expect(errors).toHaveProperty('environment');
    expect(errors).toHaveProperty('location');
  });

  it('names the request', () => {
    expect(form.requestName(valid)).toBe(requestName);
  });

  it('builds the spec like the Backstage templates', () => {
    expect(form.toSpec({ ...valid, environment: 'tst' }, { businessUnit: 'product' })).toEqual({
      appName: 'orders',
      environment: 'tst',
      location: 'westeurope',
      resourceGroupName: 'teknologi-eur1-tst-orders-rg',
    });
  });

  it('starts with the template defaults', () => {
    expect(form.initialValues).toEqual({
      appName: '',
      environment: 'dev',
      location: 'westeurope',
    });
  });
});
