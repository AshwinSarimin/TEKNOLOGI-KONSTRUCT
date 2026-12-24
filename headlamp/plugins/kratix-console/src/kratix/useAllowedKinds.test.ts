import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestKind } from './requests';
import { kindKey, useAllowedKinds } from './useAllowedKinds';

const post = vi.fn();
vi.mock('@kinvolk/headlamp-plugin/lib/ApiProxy', () => ({
  post: (...args: unknown[]) => post(...args),
}));

const kind = (name: string): RequestKind => ({
  promise: name,
  group: 'marketplace.example.com',
  version: 'v1alpha1',
  kind: name,
  plural: `${name.toLowerCase()}s`,
});
const kinds = [kind('Database'), kind('Queue'), kind('Topic')];

describe('useAllowedKinds', () => {
  beforeEach(() => {
    post.mockReset();
  });

  it('asks one SelfSubjectAccessReview per kind, for create in the request namespace', async () => {
    post.mockResolvedValue({ status: { allowed: true } });
    const { result } = renderHook(() => useAllowedKinds(kinds, 'requests'));
    await waitFor(() => expect(result.current).not.toBeNull());

    expect(post).toHaveBeenCalledTimes(3);
    expect(post).toHaveBeenCalledWith('/apis/authorization.k8s.io/v1/selfsubjectaccessreviews', {
      apiVersion: 'authorization.k8s.io/v1',
      kind: 'SelfSubjectAccessReview',
      spec: {
        resourceAttributes: {
          namespace: 'requests',
          verb: 'create',
          group: 'marketplace.example.com',
          resource: 'queues',
        },
      },
    });
  });

  it('keeps the allowed kinds, drops the denied ones and keeps a kind whose review failed', async () => {
    post.mockImplementation((...args: unknown[]) => {
      const body = args[1] as { spec: { resourceAttributes: { resource: string } } };
      const resource = body.spec.resourceAttributes.resource;
      if (resource === 'databases') return Promise.resolve({ status: { allowed: true } });
      if (resource === 'queues') return Promise.resolve({ status: { allowed: false } });
      return Promise.reject(new Error('boom'));
    });
    const { result } = renderHook(() => useAllowedKinds(kinds, 'requests'));
    await waitFor(() => expect(result.current).not.toBeNull());

    expect([...(result.current as Set<string>)].sort()).toEqual(
      [kindKey(kinds[0]), kindKey(kinds[2])].sort()
    );
  });

  it('is loading again, not stale, when the kinds change', async () => {
    post.mockResolvedValue({ status: { allowed: true } });
    const { result, rerender } = renderHook(({ list }) => useAllowedKinds(list, 'requests'), {
      initialProps: { list: [] as RequestKind[] },
    });
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current?.size).toBe(0);

    rerender({ list: kinds });
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current?.size).toBe(3));
  });
});
