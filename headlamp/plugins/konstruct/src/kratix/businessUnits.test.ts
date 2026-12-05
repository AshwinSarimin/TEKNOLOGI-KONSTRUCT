import { describe, expect, it } from 'vitest';
import { businessUnitsForGroups } from './businessUnits';

const mapping = {
  research: 'oidc:research-id',
  admins: 'oidc:admin-id',
  commerce: 'oidc:commerce-id',
  product: 'oidc:product-id',
};

describe('businessUnitsForGroups', () => {
  it('returns nothing when no group matches', () => {
    expect(businessUnitsForGroups(['oidc:other', 'system:authenticated'], mapping)).toEqual([]);
  });

  it('returns the one matching business unit', () => {
    expect(businessUnitsForGroups(['oidc:commerce-id'], mapping)).toEqual(['commerce']);
  });

  it('returns every match in a stable (sorted) order', () => {
    expect(businessUnitsForGroups(['oidc:research-id', 'oidc:product-id'], mapping)).toEqual([
      'product',
      'research',
    ]);
    expect(businessUnitsForGroups(['oidc:product-id', 'oidc:research-id'], mapping)).toEqual([
      'product',
      'research',
    ]);
  });

  it('returns every business unit for a member of the admin business unit', () => {
    expect(businessUnitsForGroups(['oidc:admin-id'], mapping, 'admins')).toEqual([
      'admins',
      'commerce',
      'product',
      'research',
    ]);
  });

  it('treats the admin business unit as an ordinary one when no admin is given', () => {
    expect(businessUnitsForGroups(['oidc:admin-id'], mapping)).toEqual(['admins']);
  });
});
