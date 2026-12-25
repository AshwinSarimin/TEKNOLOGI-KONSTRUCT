import { post } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { useEffect, useState } from 'react';
import type { RequestKind } from './requests';

/** The key of a kind in the set `useAllowedKinds` returns. */
export const kindKey = (kind: Pick<RequestKind, 'group' | 'kind'>) => `${kind.group}/${kind.kind}`;

interface AccessReview {
  status?: { allowed?: boolean };
}

/**
 * Asks the API server (a SelfSubjectAccessReview per kind) whether the
 * signed-in user may create each request kind in the request namespace.
 * Returns the set of allowed kinds, or null while loading. If a review fails
 * the kind stays in the list: the API server still decides when the request
 * is submitted, so a failed check never takes away a right.
 */
export function useAllowedKinds(kinds: RequestKind[], namespace: string): Set<string> | null {
  const [result, setResult] = useState<{ signature: string; allowed: Set<string> } | null>(null);
  const signature = kinds.map(kindKey).sort().join(',');

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      kinds.map(kind =>
        post('/apis/authorization.k8s.io/v1/selfsubjectaccessreviews', {
          apiVersion: 'authorization.k8s.io/v1',
          kind: 'SelfSubjectAccessReview',
          spec: {
            resourceAttributes: {
              namespace,
              verb: 'create',
              group: kind.group,
              resource: kind.plural,
            },
          },
        })
          .then((review: AccessReview) => review.status?.allowed === true)
          .catch(() => true)
      )
    ).then(results => {
      if (!cancelled) {
        setResult({
          signature,
          allowed: new Set(kinds.filter((_, i) => results[i]).map(kindKey)),
        });
      }
    });
    return () => {
      cancelled = true;
    };
    // `kinds` changes identity on every render of the caller; its content is `signature`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, namespace]);

  // A result for other kinds (the Promises were still loading) is not an answer yet.
  return result?.signature === signature ? result.allowed : null;
}
