import { makeCustomResourceClass } from '@kinvolk/headlamp-plugin/lib/Crd';
import { useMemo } from 'react';
import type { KratixPluginConfig } from './config';

/** The shape of `status.approval`, written by Promises whose requests need approval. */
export interface Approval {
  state: 'Pending' | 'Approved' | 'Rejected';
  /** Where a reviewer approves, for example a pull request. */
  url?: string;
  approvedBy?: string;
  /** RFC 3339 timestamp. */
  approvedAt?: string;
}

export interface Condition {
  type: string;
  status: 'True' | 'False' | 'Unknown' | string;
  reason?: string;
  message?: string;
  lastTransitionTime?: string;
}

/** A resource request: an instance of the API that a Kratix Promise offers. */
export interface KratixRequest {
  apiVersion?: string;
  kind: string;
  metadata: {
    name: string;
    namespace?: string;
    uid?: string;
    creationTimestamp?: string;
    labels?: Record<string, string>;
    annotations?: Record<string, string>;
  };
  spec?: Record<string, unknown>;
  status?: {
    message?: string;
    approval?: Approval;
    conditions?: Condition[];
    kratix?: {
      /**
       * Kratix writes a map keyed by workflow, each entry with its own
       * `pipelines`. A flat `{ pipelines: [...] }` is accepted too.
       */
      workflows?: Record<string, WorkflowStatus> | { pipelines?: PipelineStatus[] };
    };
  };
}

/** One pipeline run in `status.kratix.workflows`. */
export interface PipelineStatus {
  name?: string;
  phase?: string;
  message?: string;
}

/** One entry of the `status.kratix.workflows` map. */
export interface WorkflowStatus {
  pipelines?: PipelineStatus[];
  lastSuccessfulConfigureWorkflowTime?: string;
  suspendedGeneration?: number;
}

/**
 * Collects the pipelines from `status.kratix.workflows`: from every entry of
 * the map, and from a flat `pipelines` array if there is one.
 */
export function workflowPipelines(request: KratixRequest): PipelineStatus[] {
  const workflows = request.status?.kratix?.workflows as Record<string, unknown> | undefined;
  if (!workflows || typeof workflows !== 'object') {
    return [];
  }
  const pipelines: PipelineStatus[] = [];
  for (const [key, value] of Object.entries(workflows)) {
    if (key === 'pipelines') {
      if (Array.isArray(value)) {
        pipelines.push(...(value as PipelineStatus[]));
      }
    } else if (value && typeof value === 'object') {
      const nested = (value as WorkflowStatus).pipelines;
      if (Array.isArray(nested)) {
        pipelines.push(...nested);
      }
    }
  }
  return pipelines;
}

/** The parts of a `platform.kratix.io` Promise that this plugin reads. */
export interface KratixPromise {
  metadata: { name: string };
  spec: {
    /** The CustomResourceDefinition of the requests this Promise accepts. */
    api?: {
      spec?: {
        group?: string;
        names?: { kind?: string; plural?: string };
        versions?: Array<{ name: string; served?: boolean; storage?: boolean }>;
      };
    };
  };
}

/** One kind of request that can be listed, derived from a Promise's API. */
export interface RequestKind {
  /** Name of the Promise that offers this kind. */
  promise: string;
  group: string;
  version: string;
  kind: string;
  plural: string;
}

export type RequestPhase = 'Ready' | 'Failed' | 'Rejected' | 'WaitingForApproval' | 'InProgress';

/**
 * Lists the request kinds that the given Promises offer. Promises without a
 * complete API (no group, kind, plural or served version) are skipped.
 * The version is the storage version, or else the first served one.
 */
export function requestKindsFromPromises(promises: KratixPromise[]): RequestKind[] {
  const kinds: RequestKind[] = [];
  for (const promise of promises) {
    const crd = promise.spec?.api?.spec;
    const versions = crd?.versions ?? [];
    const version =
      versions.find(v => v.storage) ?? versions.find(v => v.served !== false) ?? undefined;
    if (!crd?.group || !crd.names?.kind || !crd.names.plural || !version) {
      continue;
    }
    kinds.push({
      promise: promise.metadata.name,
      group: crd.group,
      version: version.name,
      kind: crd.names.kind,
      plural: crd.names.plural,
    });
  }
  return kinds;
}

/** Kratix condition types that report failure as `status: False` with a failure reason. */
export const FAILURE_CONDITION_TYPES: readonly string[] = ['Ready', 'ConfigureWorkflowCompleted'];

/** A reason that names a failure, for example `PipelineFailed`. */
const FAILURE_REASON = /fail/i;

/**
 * Sums up where a request stands, in order of what needs attention first:
 * a failure (a failed pipeline, or a `Ready` or `ConfigureWorkflowCompleted`
 * condition that is False with a failure reason), then a rejected approval,
 * then an approval that is still pending, then the Kratix `Reconciled` condition.
 */
export function requestPhase(request: KratixRequest): RequestPhase {
  const status = request.status;
  if (workflowPipelines(request).some(p => p.phase === 'Failed')) {
    return 'Failed';
  }
  const failedCondition = status?.conditions?.some(
    c =>
      FAILURE_CONDITION_TYPES.includes(c.type) &&
      c.status === 'False' &&
      FAILURE_REASON.test(c.reason ?? '')
  );
  if (failedCondition) {
    return 'Failed';
  }
  if (status?.approval?.state === 'Rejected') {
    return 'Rejected';
  }
  if (status?.approval?.state === 'Pending') {
    return 'WaitingForApproval';
  }
  const reconciled = status?.conditions?.find(c => c.type === 'Reconciled');
  if (reconciled?.status === 'True') {
    return 'Ready';
  }
  return 'InProgress';
}

export interface RequestFilter {
  /**
   * The business units to show. `'all'` also shows requests without a
   * business unit label, for example those created outside this plugin.
   */
  businessUnits: string[] | 'all';
  /** Show only requests in this phase. */
  phase?: RequestPhase;
}

/** Filters requests on business unit and phase. This is a view, not access control. */
export function filterRequests(
  items: KratixRequest[],
  filter: RequestFilter,
  config: Pick<KratixPluginConfig, 'businessUnitLabel'>
): KratixRequest[] {
  const { businessUnits, phase } = filter;
  return items.filter(item => {
    if (businessUnits !== 'all') {
      const unit = item.metadata.labels?.[config.businessUnitLabel];
      if (!unit || !businessUnits.includes(unit)) {
        return false;
      }
    }
    return !phase || requestPhase(item) === phase;
  });
}

/**
 * Lists and watches the installed Promises (`promises.platform.kratix.io`).
 * Returns null while loading.
 */
export function usePromises(): { promises: KratixPromise[] | null; error: string | null } {
  const promiseClass = useMemo(
    () =>
      makeCustomResourceClass({
        apiInfo: [{ group: 'platform.kratix.io', version: 'v1alpha1' }],
        kind: 'Promise',
        pluralName: 'promises',
        singularName: 'promise',
        isNamespaced: false,
      }),
    []
  );
  const [list, error] = promiseClass.useList();
  const promises = useMemo(
    () => (list ? list.map(obj => obj.jsonData as KratixPromise) : null),
    [list]
  );
  return { promises, error: error ? error.message : null };
}

export interface RequestsResult {
  /** Requests of every kind the user may list. */
  items: KratixRequest[];
  /** Kinds the user may not list (HTTP 403). */
  deniedKinds: string[];
  /** Kinds whose list failed for another reason. */
  failedKinds: string[];
  /** True until every kind has returned items or an error. */
  loading: boolean;
}

/**
 * Lists and watches the requests of every given kind in one namespace.
 *
 * A kind the user may not list does not hide the others: it is reported in
 * `deniedKinds` instead.
 *
 * This hook calls one list hook per kind, so the caller must not change the
 * number of kinds while the component is mounted. Give the component a `key`
 * derived from the kinds, so it remounts when they change.
 */
export function useRequests(kinds: RequestKind[], namespace: string): RequestsResult {
  const classes = useMemo(
    () =>
      kinds.map(kind => ({
        kind: kind.kind,
        resourceClass: makeCustomResourceClass({
          apiInfo: [{ group: kind.group, version: kind.version }],
          kind: kind.kind,
          pluralName: kind.plural,
          singularName: kind.kind.toLowerCase(),
          isNamespaced: true,
        }),
      })),
    [kinds]
  );

  const items: KratixRequest[] = [];
  const deniedKinds: string[] = [];
  const failedKinds: string[] = [];
  let loading = false;

  for (const { kind, resourceClass } of classes) {
    // The number of kinds is fixed for the lifetime of the component (see above),
    // so the hooks are always called in the same order.
    const [list, error] = resourceClass.useList({ namespace });
    if (error) {
      (error.status === 403 ? deniedKinds : failedKinds).push(kind);
    } else if (list === null) {
      loading = true;
    } else {
      items.push(...list.map(obj => obj.jsonData as KratixRequest));
    }
  }

  return { items, deniedKinds, failedKinds, loading };
}
