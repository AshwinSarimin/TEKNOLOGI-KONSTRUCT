import { describe, expect, it } from 'vitest';
import { teamOnboardingForm } from './TeamOnboardingForm';

const valid = {
  ...teamOnboardingForm.initialValues,
  appName: 'commerce-payments',
  displayName: 'Commerce Payments',
  productOwner: 'user:default/jane',
};

describe('teamOnboardingForm', () => {
  it('accepts a valid request', () => {
    expect(teamOnboardingForm.validate(valid)).toEqual({});
  });

  it.each(['Bad_Name', 'payments!', ''])('rejects the appName %j', appName => {
    expect(teamOnboardingForm.validate({ ...valid, appName })).toHaveProperty('appName');
  });

  it('requires a display name and a product owner', () => {
    const errors = teamOnboardingForm.validate({ ...valid, displayName: ' ', productOwner: '' });
    expect(errors).toHaveProperty('displayName');
    expect(errors).toHaveProperty('productOwner');
  });

  it('rejects an unknown environment and location', () => {
    const errors = teamOnboardingForm.validate({ ...valid, environment: 'qa', location: 'mars' });
    expect(errors).toHaveProperty('environment');
    expect(errors).toHaveProperty('location');
  });

  it('names the request like the Backstage onboarding wizard', () => {
    expect(teamOnboardingForm.requestName({ ...valid, environment: 'acc' })).toBe(
      'commerce-payments-acc-onboarding'
    );
  });

  it('sets spec.businessUnit to the business unit chosen on the page', () => {
    const spec = teamOnboardingForm.toSpec(
      {
        ...valid,
        teamMembers: 'user:default/a, user:default/b,,',
        keyvault: true,
        resourceGroupMode: 'new',
      },
      { businessUnit: 'commerce' }
    );
    expect(spec).toEqual({
      appName: 'commerce-payments',
      displayName: 'Commerce Payments',
      businessUnit: 'commerce',
      description: '',
      productOwner: 'user:default/jane',
      engineeringManager: '',
      teamMembers: ['user:default/a', 'user:default/b'],
      environment: 'dev',
      location: 'westeurope',
      resources: {
        namespace: true,
        resourceGroup: true,
        existingResourceGroup: '',
        keyvault: true,
        storageAccount: false,
      },
    });
  });

  it('starts with the defaults of the Promise schema', () => {
    expect(teamOnboardingForm.initialValues).toMatchObject({
      environment: 'dev',
      location: 'westeurope',
      resourceGroupMode: 'none',
      keyvault: false,
      storageAccount: false,
    });
  });

  describe('resources', () => {
    it('always asks for the namespace and no group by default', () => {
      expect(teamOnboardingForm.toSpec(valid, { businessUnit: 'product' }).resources).toEqual({
        namespace: true,
        resourceGroup: false,
        existingResourceGroup: '',
        keyvault: false,
        storageAccount: false,
      });
    });

    it.each(['keyvault', 'storageAccount'])('needs a resource group for %s', field => {
      expect(
        teamOnboardingForm.validate({ ...valid, [field]: true, resourceGroupMode: 'none' })
      ).toHaveProperty('resourceGroupMode');
      expect(
        teamOnboardingForm.validate({ ...valid, [field]: true, resourceGroupMode: 'new' })
      ).toEqual({});
    });

    it('allows a group without a key vault or storage account', () => {
      expect(teamOnboardingForm.validate({ ...valid, resourceGroupMode: 'new' })).toEqual({});
    });

    it('takes an existing group, shared by both, and does not create one', () => {
      const values = {
        ...valid,
        keyvault: true,
        storageAccount: true,
        resourceGroupMode: 'existing',
        existingResourceGroup: 'teknologi-eur1-dev-platform-rg',
      };
      expect(teamOnboardingForm.validate(values)).toEqual({});
      expect(teamOnboardingForm.toSpec(values, { businessUnit: 'product' }).resources).toEqual({
        namespace: true,
        resourceGroup: false,
        existingResourceGroup: 'teknologi-eur1-dev-platform-rg',
        keyvault: true,
        storageAccount: true,
      });
    });

    it('rejects an existing group with a bad name', () => {
      expect(
        teamOnboardingForm.validate({
          ...valid,
          resourceGroupMode: 'existing',
          existingResourceGroup: 'my-group',
        })
      ).toHaveProperty('existingResourceGroup');
    });
  });
});
