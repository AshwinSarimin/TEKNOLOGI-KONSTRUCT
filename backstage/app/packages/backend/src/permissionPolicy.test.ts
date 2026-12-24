import { AuthorizeResult } from '@backstage/plugin-permission-common';
import type {
  PolicyQuery,
  PolicyQueryUser,
} from '@backstage/plugin-permission-node';
import { PlatformPermissionPolicy } from './permissionPolicy';
import { ACCESS } from './accessLevels.generated';

const allLevels = Object.keys(ACCESS);
const deniedFor = (groups: string[]) =>
  Object.entries(ACCESS)
    .filter(([, allowed]) => !groups.some(g => allowed.includes(g)))
    .map(([level]) => level);

const scaffolderRead: PolicyQuery = {
  permission: {
    name: 'scaffolder.template.parameter.read',
    attributes: { action: 'read' },
    type: 'resource',
    resourceType: 'scaffolder-template',
  },
};

const catalogRead: PolicyQuery = {
  permission: {
    name: 'catalog.entity.read',
    attributes: { action: 'read' },
    type: 'resource',
    resourceType: 'catalog-entity',
  },
};

function user(groups: string[]): PolicyQueryUser {
  return {
    info: {
      userEntityRef: 'user:default/test-user',
      ownershipEntityRefs: groups.map(group => `group:default/${group}`),
    },
  } as PolicyQueryUser;
}

function expectedRestrictions(
  resourceType: 'catalog-entity' | 'scaffolder-template',
  accessLevels: string[],
) {
  const catalog = resourceType === 'catalog-entity';
  return {
    result: AuthorizeResult.CONDITIONAL,
    pluginId: catalog ? 'catalog' : 'scaffolder',
    resourceType,
    conditions: {
      allOf: accessLevels.map(level => ({
        not: {
          rule: catalog ? 'HAS_LABEL' : 'HAS_TAG',
          resourceType,
          params: catalog
            ? { label: 'teknologi.io/access', value: level }
            : { tag: level },
        },
      })),
    },
  };
}

it.each([
  { request: scaffolderRead, resourceType: 'scaffolder-template' as const },
  { request: catalogRead, resourceType: 'catalog-entity' as const },
])(
  'restricts both access labels for a nonmember on $resourceType',
  async ({ request, resourceType }) => {
    const decision = await new PlatformPermissionPolicy().handle(
      request,
      user([]),
    );
    expect(decision).toEqual(expectedRestrictions(resourceType, allLevels));
  },
);

it('fails closed when no user identity is supplied', async () => {
  const decision = await new PlatformPermissionPolicy().handle(scaffolderRead);
  expect(decision).toEqual(
    expectedRestrictions('scaffolder-template', allLevels),
  );
});

it.each([{ groups: ['product'] }, { groups: ['research'] }])(
  'restricts exactly the Promises $groups may not request',
  async ({ groups }) => {
    const decision = await new PlatformPermissionPolicy().handle(
      scaffolderRead,
      user(groups),
    );
    expect(decision).toEqual(
      expectedRestrictions('scaffolder-template', deniedFor(groups)),
    );
  },
);

it('lets research request a Key Vault and not a Storage Account', () => {
  expect(ACCESS['keyvault']).toContain('research');
  expect(ACCESS['storage-account']).not.toContain('research');
});

it('allows a member of the platform group everything', async () => {
  const decision = await new PlatformPermissionPolicy().handle(
    scaffolderRead,
    user(['platform']),
  );
  expect(decision).toEqual({ result: AuthorizeResult.ALLOW });
});

it('allows a member of both authorized groups', async () => {
  const decision = await new PlatformPermissionPolicy().handle(
    scaffolderRead,
    user(['product', 'platform']),
  );
  expect(decision).toEqual({ result: AuthorizeResult.ALLOW });
});
