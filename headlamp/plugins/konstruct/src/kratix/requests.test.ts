import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filterRequests,
  KratixPromise,
  KratixRequest,
  requestKindsFromPromises,
  requestPhase,
  useRequests,
} from './requests';

// Each request kind gets its own resource class. The mock hands out classes
// whose useList returns whatever the test put in `listResults` for that kind.
const listResults: Record<string, [unknown[] | null, { status?: number; message: string } | null]> =
  {};
const listCalls: Array<{ kind: string; opts: unknown }> = [];

vi.mock('@kinvolk/headlamp-plugin/lib/Crd', () => ({
  makeCustomResourceClass: (args: { kind: string }) => ({
    useList: (opts: unknown) => {
      listCalls.push({ kind: args.kind, opts });
      return listResults[args.kind] ?? [null, null];
    },
  }),
}));

const config = { businessUnitLabel: 'example.com/business-unit' };

function request(overrides: Partial<KratixRequest> & { labels?: Record<string, string> } = {}) {
  const { labels, ...rest } = overrides;
  return {
    kind: 'NamespaceRequest',
    metadata: { name: 'r', namespace: 'requests', labels },
    status: {},
    ...rest,
  } as KratixRequest;
}

function reconciled(status: 'True' | 'False') {
  return { type: 'Reconciled', status };
}

describe('requestPhase', () => {
  it('is WaitingForApproval while approval is Pending, even when Reconciled is False', () => {
    const r = request({
      status: { approval: { state: 'Pending' }, conditions: [reconciled('False')] },
    });
    expect(requestPhase(r)).toBe('WaitingForApproval');
  });

  it('is Failed when any pipeline failed', () => {
    const r = request({
      status: {
        conditions: [reconciled('True')],
        kratix: {
          workflows: {
            pipelines: [
              { name: 'configure', phase: 'Succeeded' },
              { name: 'watch', phase: 'Failed' },
            ],
          },
        },
      },
    });
    expect(requestPhase(r)).toBe('Failed');
  });

  it('is Failed when a pipeline in an entry of the workflows map failed', () => {
    const r = request({
      status: {
        conditions: [reconciled('True')],
        kratix: {
          workflows: {
            resource: { pipelines: [{ name: 'configure', phase: 'Succeeded' }] },
            promise: {
              lastSuccessfulConfigureWorkflowTime: '2026-12-05T10:00:00Z',
              pipelines: [{ name: 'watch', phase: 'Failed' }],
            },
          },
        },
      },
    });
    expect(requestPhase(r)).toBe('Failed');
  });

  it('is not Failed when every pipeline in the workflows map succeeded', () => {
    const r = request({
      status: {
        conditions: [reconciled('True')],
        kratix: {
          workflows: {
            resource: { pipelines: [{ name: 'configure', phase: 'Succeeded' }] },
            other: { suspendedGeneration: 2 },
          },
        },
      },
    });
    expect(requestPhase(r)).toBe('Ready');
  });

  it('is Rejected when the approval was rejected', () => {
    const r = request({
      status: { approval: { state: 'Rejected' }, conditions: [reconciled('False')] },
    });
    expect(requestPhase(r)).toBe('Rejected');
  });

  it('is Failed rather than Rejected when a pipeline failed', () => {
    const r = request({
      status: {
        approval: { state: 'Rejected' },
        kratix: { workflows: { resource: { pipelines: [{ phase: 'Failed' }] } } },
      },
    });
    expect(requestPhase(r)).toBe('Failed');
  });

  it.each(['Ready', 'ConfigureWorkflowCompleted'])(
    'is Failed when %s is False with a failure reason, even while approval is Pending',
    type => {
      const r = request({
        status: {
          approval: { state: 'Pending' },
          conditions: [{ type, status: 'False', reason: 'PipelineFailed' }],
        },
      });
      expect(requestPhase(r)).toBe('Failed');
    }
  );

  it('matches the failure reason case-insensitively', () => {
    const r = request({
      status: { conditions: [{ type: 'Ready', status: 'False', reason: 'pipelinefailed' }] },
    });
    expect(requestPhase(r)).toBe('Failed');
  });

  it('is not Failed when Ready is False with a reason that is not a failure', () => {
    const r = request({
      status: { conditions: [{ type: 'Ready', status: 'False', reason: 'Pending' }] },
    });
    expect(requestPhase(r)).toBe('InProgress');
  });

  it('is not Failed for a failure reason on another condition type or a True status', () => {
    const other = request({
      status: { conditions: [{ type: 'Healthy', status: 'False', reason: 'CheckFailed' }] },
    });
    expect(requestPhase(other)).toBe('InProgress');
    const ready = request({
      status: { conditions: [{ type: 'Ready', status: 'True', reason: 'NotFailed' }] },
    });
    expect(requestPhase(ready)).toBe('InProgress');
  });

  it('is Ready when Reconciled is True and no approval is pending', () => {
    expect(requestPhase(request({ status: { conditions: [reconciled('True')] } }))).toBe('Ready');
    expect(
      requestPhase(
        request({ status: { approval: { state: 'Approved' }, conditions: [reconciled('True')] } })
      )
    ).toBe('Ready');
  });

  it('is InProgress otherwise', () => {
    expect(requestPhase(request({ status: { conditions: [reconciled('False')] } }))).toBe(
      'InProgress'
    );
    expect(requestPhase(request({ status: undefined }))).toBe('InProgress');
  });
});

describe('filterRequests', () => {
  const commerce = request({
    metadata: { name: 'c', labels: { 'example.com/business-unit': 'commerce' } },
    status: { conditions: [reconciled('True')] },
  });
  const product = request({
    metadata: { name: 'p', labels: { 'example.com/business-unit': 'product' } },
    status: { approval: { state: 'Pending' } },
  });
  const unlabelled = request({ metadata: { name: 'u' } });
  const rejected = request({
    metadata: { name: 'x', labels: { 'example.com/business-unit': 'commerce' } },
    status: { approval: { state: 'Rejected' } },
  });
  const all = [commerce, product, unlabelled, rejected];

  it('returns only the requests of the given business units', () => {
    expect(filterRequests(all, { businessUnits: ['commerce'] }, config)).toEqual([
      commerce,
      rejected,
    ]);
  });

  it("includes requests without the label for 'all'", () => {
    expect(filterRequests(all, { businessUnits: 'all' }, config)).toEqual(all);
  });

  it('filters on phase', () => {
    expect(
      filterRequests(all, { businessUnits: 'all', phase: 'WaitingForApproval' }, config)
    ).toEqual([product]);
    expect(
      filterRequests(all, { businessUnits: ['commerce', 'product'], phase: 'Ready' }, config)
    ).toEqual([commerce]);
  });

  it('filters on Rejected', () => {
    expect(filterRequests(all, { businessUnits: 'all', phase: 'Rejected' }, config)).toEqual([
      rejected,
    ]);
    expect(filterRequests(all, { businessUnits: 'all', phase: 'InProgress' }, config)).toEqual([
      unlabelled,
    ]);
  });
});

describe('requestKindsFromPromises', () => {
  it('reads group, storage version, kind and plural from spec.api', () => {
    const promise: KratixPromise = {
      metadata: { name: 'namespace' },
      spec: {
        api: {
          spec: {
            group: 'marketplace.example.com',
            names: { kind: 'NamespaceRequest', plural: 'namespacerequests' },
            versions: [
              { name: 'v1alpha1', served: true, storage: false },
              { name: 'v1', served: true, storage: true },
            ],
          },
        },
      },
    };
    expect(requestKindsFromPromises([promise])).toEqual([
      {
        promise: 'namespace',
        group: 'marketplace.example.com',
        version: 'v1',
        kind: 'NamespaceRequest',
        plural: 'namespacerequests',
      },
    ]);
  });

  it('skips Promises without an API', () => {
    expect(requestKindsFromPromises([{ metadata: { name: 'empty' }, spec: {} }])).toEqual([]);
  });
});

describe('useRequests', () => {
  beforeEach(() => {
    for (const key of Object.keys(listResults)) delete listResults[key];
    listCalls.length = 0;
  });

  const kinds = [
    { promise: 'a', group: 'g', version: 'v1', kind: 'AlphaRequest', plural: 'alpharequests' },
    { promise: 'b', group: 'g', version: 'v1', kind: 'BetaRequest', plural: 'betarequests' },
  ];

  it('lists each kind in the request namespace', () => {
    renderHook(() => useRequests(kinds, 'requests'));
    expect(listCalls).toEqual([
      { kind: 'AlphaRequest', opts: { namespace: 'requests' } },
      { kind: 'BetaRequest', opts: { namespace: 'requests' } },
    ]);
  });

  it('reports a kind the user may not list and keeps the other kinds', () => {
    const beta = request({ kind: 'BetaRequest', metadata: { name: 'b1' } });
    listResults.AlphaRequest = [null, { status: 403, message: 'forbidden' }];
    listResults.BetaRequest = [[{ jsonData: beta }], null];

    const { result } = renderHook(() => useRequests(kinds, 'requests'));

    expect(result.current.items).toEqual([beta]);
    expect(result.current.deniedKinds).toEqual(['AlphaRequest']);
    expect(result.current.failedKinds).toEqual([]);
    expect(result.current.loading).toBe(false);
  });

  it('reports other errors separately from denied kinds', () => {
    listResults.AlphaRequest = [null, { status: 404, message: 'not found' }];
    listResults.BetaRequest = [[], null];

    const { result } = renderHook(() => useRequests(kinds, 'requests'));

    expect(result.current.deniedKinds).toEqual([]);
    expect(result.current.failedKinds).toEqual(['AlphaRequest']);
  });

  it('is loading while a kind has neither items nor an error', () => {
    listResults.AlphaRequest = [[], null];
    const { result } = renderHook(() => useRequests(kinds, 'requests'));
    expect(result.current.loading).toBe(true);
  });
});
