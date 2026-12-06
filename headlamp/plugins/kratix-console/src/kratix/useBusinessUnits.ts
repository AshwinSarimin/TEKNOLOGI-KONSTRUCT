import { post } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import { ResourceClasses } from '@kinvolk/headlamp-plugin/lib/k8s';
import { useEffect, useMemo, useState } from 'react';
import { businessUnitsForGroups } from './businessUnits';
import type { KratixPluginConfig } from './config';

interface SelfSubjectReview {
  status?: { userInfo?: { username?: string; groups?: string[] } };
}

/** Who the signed-in user is, as the Kubernetes API sees them. */
export interface CurrentUser {
  username: string;
  groups: string[];
}

/**
 * Asks the API server who the signed-in user is (a SelfSubjectReview).
 * Returns null while loading; `error` is set if the review failed.
 */
export function useCurrentUser(): { user: CurrentUser | null; error: string | null } {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    post('/apis/authentication.k8s.io/v1/selfsubjectreviews', {
      apiVersion: 'authentication.k8s.io/v1',
      kind: 'SelfSubjectReview',
    })
      .then((review: SelfSubjectReview) => {
        if (!cancelled) {
          const info = review.status?.userInfo;
          setUser({ username: info?.username ?? '', groups: info?.groups ?? [] });
        }
      })
      .catch((err: Error) => {
        if (!cancelled) {
          setError(err.message);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return { user, error };
}

export interface UserBusinessUnits {
  /** The signed-in user's Kubernetes username; '' while loading or on error. */
  username: string;
  /** The signed-in user's groups; empty while loading or on error. */
  groups: string[];
  /** The business units the user belongs to (every unit for an admin), sorted. */
  businessUnits: string[];
  /** True if the user is a member of the admin business unit. */
  isAdmin: boolean;
  loading: boolean;
  error: string | null;
}

/**
 * Who the signed-in user is and which business units they belong to, from
 * their groups and the business unit ConfigMap named in the config.
 */
export function useUserBusinessUnits(config: KratixPluginConfig): UserBusinessUnits {
  const { user, error: userError } = useCurrentUser();
  const [configMap, configMapError] = ResourceClasses.ConfigMap.useGet(
    config.businessUnitConfigMap,
    config.requestNamespace
  );

  return useMemo(() => {
    const error = userError ?? (configMapError ? configMapError.message : null);
    if (error || !user || !configMap) {
      return {
        username: '',
        groups: [],
        businessUnits: [],
        isAdmin: false,
        loading: !error,
        error,
      };
    }
    const mapping = configMap.data ?? {};
    const adminGroup = mapping[config.adminBusinessUnit];
    return {
      username: user.username,
      groups: user.groups,
      businessUnits: businessUnitsForGroups(user.groups, mapping, config.adminBusinessUnit),
      isAdmin: adminGroup !== undefined && user.groups.includes(adminGroup),
      loading: false,
      error: null,
    };
  }, [user, userError, configMap, configMapError, config.adminBusinessUnit]);
}
