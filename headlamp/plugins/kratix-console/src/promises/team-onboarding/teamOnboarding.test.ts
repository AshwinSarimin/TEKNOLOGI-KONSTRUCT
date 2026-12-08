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
      { ...valid, teamMembers: 'user:default/a, user:default/b,,', keyvault: true },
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
      resources: { namespace: true, keyvault: true, storageAccount: false },
    });
  });

  it('starts with the defaults of the Promise schema', () => {
    expect(teamOnboardingForm.initialValues).toMatchObject({
      environment: 'dev',
      location: 'westeurope',
      namespace: true,
      keyvault: false,
      storageAccount: false,
    });
  });
});
