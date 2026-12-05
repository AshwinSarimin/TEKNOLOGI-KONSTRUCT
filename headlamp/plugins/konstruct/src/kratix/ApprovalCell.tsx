import { Box, Chip, Link, Typography } from '@mui/material';
import type { Approval } from './requests';
import { safeHttpUrl } from './urls';

const colorForState: Record<Approval['state'], 'success' | 'warning' | 'error'> = {
  Pending: 'warning',
  Approved: 'success',
  Rejected: 'error',
};

export interface ApprovalCellProps {
  /** The request's `status.approval`; requests without approval have none. */
  approval?: Approval;
}

/** A readable local time, or the raw value when it is not a valid timestamp. */
function formatTime(value: string): string {
  return isNaN(Date.parse(value)) ? value : new Date(value).toLocaleString();
}

/** Shows a request's approval: its state, a link to where it is decided, and who approved. */
export default function ApprovalCell({ approval }: ApprovalCellProps) {
  if (!approval) {
    return null;
  }
  const approver = approval.approvedBy
    ? `by ${approval.approvedBy}${approval.approvedAt ? ` on ${formatTime(approval.approvedAt)}` : ''}`
    : undefined;
  // Only http(s) links: the URL comes from the request status.
  const url = safeHttpUrl(approval.url);

  return (
    <Box display="flex" alignItems="center" gap={1} flexWrap="wrap">
      <Chip
        size="small"
        variant="outlined"
        label={approval.state}
        color={colorForState[approval.state] ?? 'default'}
      />
      {url && (
        <Link href={url} target="_blank" rel="noopener noreferrer">
          Review
        </Link>
      )}
      {approver && (
        <Typography variant="body2" component="span">
          {approver}
        </Typography>
      )}
    </Box>
  );
}
