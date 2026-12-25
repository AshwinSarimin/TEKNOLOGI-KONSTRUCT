import { describe, expect, it } from 'vitest';
import { resourceGroupForm } from './ResourceGroupForm';

const valid = { name: 'platform', environment: 'dev', location: 'westeurope' };

describe('resourceGroupForm', () => {
  it('creates a ResourceGroupRequest', () => {
    expect(resourceGroupForm.kind).toBe('ResourceGroupRequest');
  });

  it('accepts a valid request', () => {
    expect(resourceGroupForm.validate(valid)).toEqual({});
  });

  it.each(['', 'Platform', 'a--b', '1a', 'a_b', 'a'.repeat(41)])('rejects the name %j', name => {
    expect(resourceGroupForm.validate({ ...valid, name })).toHaveProperty('name');
  });

  it('rejects an unknown environment and region', () => {
    const errors = resourceGroupForm.validate({ ...valid, environment: 'qa', location: 'mars' });
    expect(errors).toHaveProperty('environment');
    expect(errors).toHaveProperty('location');
  });

  it('names the request like the Backstage template', () => {
    expect(resourceGroupForm.requestName({ ...valid, environment: 'tst' })).toBe('platform-tst-rg');
  });

  it('builds the spec of the Promise', () => {
    expect(resourceGroupForm.toSpec(valid, { businessUnit: 'platform' })).toEqual(valid);
  });
});
