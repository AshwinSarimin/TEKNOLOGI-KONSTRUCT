import { Loader, SectionBox, SimpleTable } from '@kinvolk/headlamp-plugin/lib/CommonComponents';
import { timeAgo } from '@kinvolk/headlamp-plugin/lib/Utils';
import { Alert, Box, MenuItem, TextField, Typography } from '@mui/material';
import { useMemo, useState } from 'react';
import ApprovalCell from './ApprovalCell';
import type { KratixPluginConfig } from './config';
import {
  filterRequests,
  KratixRequest,
  RequestKind,
  requestKindsFromPromises,
  RequestPhase,
  requestPhase,
  usePromises,
  useRequests,
} from './requests';
import { useUserBusinessUnits } from './useBusinessUnits';

const phaseLabels: Record<RequestPhase, string> = {
  Ready: 'Ready',
  Failed: 'Failed',
  Rejected: 'Rejected',
  WaitingForApproval: 'Waiting for approval',
  InProgress: 'In progress',
};

/** Business unit picker values besides a single business unit name. */
const MINE = '__mine__';
const ALL = '__all__';

export interface RequestListProps {
  config: KratixPluginConfig;
}

/**
 * The requests screen: every request of every installed Promise, filtered on
 * business unit and phase, updated live.
 */
export default function RequestList({ config }: RequestListProps) {
  const { promises, error } = usePromises();
  const kinds = useMemo(() => requestKindsFromPromises(promises ?? []), [promises]);
  // useRequests needs a fixed number of kinds: remount the table when they change.
  const kindsKey = kinds.map(k => `${k.group}/${k.version}/${k.plural}`).join(',');

  return (
    <SectionBox title="Requests">
      {error ? (
        <Alert severity="error">Could not list the installed Promises: {error}</Alert>
      ) : promises === null ? (
        <Loader title="Loading Promises" />
      ) : (
        <RequestTable key={kindsKey} kinds={kinds} config={config} />
      )}
    </SectionBox>
  );
}

interface RequestTableProps {
  kinds: RequestKind[];
  config: KratixPluginConfig;
}

function RequestTable({ kinds, config }: RequestTableProps) {
  const { items, deniedKinds, failedKinds, loading } = useRequests(kinds, config.requestNamespace);
  const user = useUserBusinessUnits(config);
  const [unitChoice, setUnitChoice] = useState<string>(MINE);
  const [phase, setPhase] = useState<RequestPhase | ''>('');

  const visible = useMemo(() => {
    const businessUnits =
      unitChoice === ALL ? 'all' : unitChoice === MINE ? user.businessUnits : [unitChoice];
    return filterRequests(items, { businessUnits, phase: phase || undefined }, config).sort(
      (a, b) =>
        (b.metadata.creationTimestamp ?? '').localeCompare(a.metadata.creationTimestamp ?? '')
    );
  }, [items, unitChoice, phase, user.businessUnits, config]);

  return (
    <Box display="flex" flexDirection="column" gap={2}>
      <Box display="flex" gap={2} flexWrap="wrap">
        <TextField
          select
          size="small"
          label="Business unit"
          value={unitChoice}
          onChange={event => setUnitChoice(event.target.value)}
          sx={{ minWidth: 220 }}
        >
          <MenuItem value={MINE}>{user.isAdmin ? 'All business units' : 'My business units'}</MenuItem>
          {user.businessUnits.length > 1 &&
            user.businessUnits.map(unit => (
              <MenuItem key={unit} value={unit}>
                {unit}
              </MenuItem>
            ))}
          {user.isAdmin && <MenuItem value={ALL}>All, including requests without one</MenuItem>}
        </TextField>
        <TextField
          select
          size="small"
          label="Status"
          value={phase}
          onChange={event => setPhase(event.target.value as RequestPhase | '')}
          sx={{ minWidth: 220 }}
        >
          <MenuItem value="">All</MenuItem>
          {(Object.keys(phaseLabels) as RequestPhase[]).map(p => (
            <MenuItem key={p} value={p}>
              {phaseLabels[p]}
            </MenuItem>
          ))}
        </TextField>
      </Box>

      {user.error && (
        <Alert severity="warning">Could not determine your business units: {user.error}</Alert>
      )}
      {!user.loading && !user.error && user.businessUnits.length === 0 && (
        <Alert severity="info">You are not a member of any business unit.</Alert>
      )}
      {deniedKinds.length > 0 && (
        <Alert severity="info">
          You may not list these request kinds: {deniedKinds.join(', ')}.
        </Alert>
      )}
      {failedKinds.length > 0 && (
        <Alert severity="warning">
          Could not list these request kinds: {failedKinds.join(', ')}.
        </Alert>
      )}

      {loading || user.loading ? (
        <Loader title="Loading requests" />
      ) : (
        <SimpleTable
          emptyMessage="No requests found."
          data={visible}
          columns={[
            { label: 'Name', getter: (r: KratixRequest) => r.metadata.name },
            { label: 'Kind', getter: (r: KratixRequest) => r.kind },
            {
              label: 'Business unit',
              getter: (r: KratixRequest) => r.metadata.labels?.[config.businessUnitLabel] ?? '-',
            },
            {
              label: 'Owner',
              getter: (r: KratixRequest) => r.metadata.annotations?.[config.ownerAnnotation] ?? '-',
            },
            { label: 'Status', getter: (r: KratixRequest) => <StatusCell request={r} /> },
            {
              label: 'Approval',
              getter: (r: KratixRequest) => <ApprovalCell approval={r.status?.approval} />,
            },
            {
              label: 'Age',
              getter: (r: KratixRequest) =>
                r.metadata.creationTimestamp ? timeAgo(r.metadata.creationTimestamp) : '-',
            },
          ]}
        />
      )}
    </Box>
  );
}

function StatusCell({ request }: { request: KratixRequest }) {
  const message = request.status?.message;
  return (
    <Box>
      <Typography variant="body2">{phaseLabels[requestPhase(request)]}</Typography>
      {message && (
        <Typography variant="caption" color="text.secondary">
          {message}
        </Typography>
      )}
    </Box>
  );
}
