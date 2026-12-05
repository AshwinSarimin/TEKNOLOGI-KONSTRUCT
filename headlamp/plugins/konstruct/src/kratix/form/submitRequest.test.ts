import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { KratixPluginConfig } from '../config';
import type { RequestKind } from '../requests';
import { submitRequest } from './submitRequest';

const post = vi.fn();
vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({
  post: (...args: unknown[]) => post(...args),
}));

const config: KratixPluginConfig = {
  requestNamespace: 'requests',
  ownerAnnotation: 'example.com/owner',
  businessUnitLabel: 'example.com/business-unit',
  businessUnitConfigMap: 'unit-groups',
  adminBusinessUnit: 'admins',
};

const kind: RequestKind = {
  promise: 'database',
  group: 'marketplace.example.com',
  version: 'v1alpha1',
  kind: 'Database',
  plural: 'databases',
};

describe('submitRequest', () => {
  beforeEach(() => {
    post.mockReset();
  });

  it('creates the request in the request namespace with owner and business unit', async () => {
    post.mockResolvedValue({});
    await submitRequest(
      {
        kind,
        name: 'orders-db',
        spec: { size: 'small' },
        businessUnit: 'sales',
        username: 'oidc:jane',
      },
      config
    );

    expect(post).toHaveBeenCalledTimes(1);
    const [url, body] = post.mock.calls[0];
    expect(url).toBe('/apis/marketplace.example.com/v1alpha1/namespaces/requests/databases');
    expect(body).toEqual({
      apiVersion: 'marketplace.example.com/v1alpha1',
      kind: 'Database',
      metadata: {
        name: 'orders-db',
        namespace: 'requests',
        labels: { 'example.com/business-unit': 'sales' },
        annotations: { 'example.com/owner': 'oidc:jane' },
      },
      spec: { size: 'small' },
    });
  });

  it('passes the API error message through unchanged', async () => {
    const message =
      'Forbidden - requests.example.com "orders-db" is forbidden: ValidatingAdmissionPolicy ' +
      "'request-owner' with binding 'request-owner' denied request: the business unit label must be one of your business units";
    post.mockRejectedValue(new Error(message));

    await expect(
      submitRequest(
        { kind, name: 'orders-db', spec: {}, businessUnit: 'sales', username: 'oidc:jane' },
        config
      )
    ).rejects.toThrow(new Error(message));
  });
});
