import { describe, expect, it } from 'vitest';
import { namespaceForm } from './NamespaceForm';

const valid = { appName: 'orders', environment: 'dev', networkVisibility: 'private' };

describe('namespaceForm', () => {
  it('accepts a valid request', () => {
    expect(namespaceForm.validate(valid)).toEqual({});
  });

  it.each(['Bad_Name', '1orders', 'orders_api', ''])('rejects the appName %j', appName => {
    expect(namespaceForm.validate({ ...valid, appName })).toHaveProperty('appName');
  });

  it('rejects an appName of 21 characters', () => {
    const appName = 'a'.repeat(21);
    expect(namespaceForm.validate({ ...valid, appName })).toHaveProperty('appName');
  });

  it('accepts an appName of 20 characters', () => {
    expect(namespaceForm.validate({ ...valid, appName: 'a'.repeat(20) })).toEqual({});
  });

  it('rejects an unknown environment and network visibility', () => {
    const errors = namespaceForm.validate({
      ...valid,
      environment: 'qa',
      networkVisibility: 'open',
    });
    expect(errors).toHaveProperty('environment');
    expect(errors).toHaveProperty('networkVisibility');
  });

  it('names the request <appName>-<environment>-ns', () => {
    expect(namespaceForm.requestName({ ...valid, environment: 'tst' })).toBe('orders-tst-ns');
  });

  it('builds the spec like the Backstage template', () => {
    expect(
      namespaceForm.toSpec({ ...valid, environment: 'tst' }, { businessUnit: 'sales' })
    ).toEqual({
      namespaceName: 'orders-tst',
      environment: 'tst',
      networkVisibility: 'private',
    });
  });

  it('starts with the template defaults', () => {
    expect(namespaceForm.initialValues).toEqual({
      appName: '',
      environment: 'dev',
      networkVisibility: 'private',
    });
  });
});
