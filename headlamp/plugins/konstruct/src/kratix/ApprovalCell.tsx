import { Box, Chip, Link, Typography } from '@mui/material';
import type { Approval } from './requests';

const colorForState: Record<Approval['state'], 'success' | 'warning' | 'error'> = {
  Pending: 'warning',
  Approved: 'success',
  Rejected: 'error',
};

export interface ApprovalCellProps {
  /** The request's `status.approval`; requests without approval have none. */
  approval?: Approval;
}

/** Shows a request's approval: its state, a link to where it is decided, and who approved. */
export default function ApprovalCell({ approval }: ApprovalCellProps) {
  if (!approval) {
    return null;
  }
  const approver = approval.approvedBy
    ? `by ${approval.approvedBy}${
        approval.approvedAt ? ` on ${new Date(approval.approvedAt).toLocaleString()}` : ''
      }`
    : undefined;

  return (
    <Box display="flex" alignItems="center" gap={1} flexWrap="wrap">
      <Chip
        size="small"
        variant="outlined"
        label={approval.state}
        color={colorForState[approval.state] ?? 'default'}
      />
      {approval.url && (
        <Link href={approval.url} target="_blank" rel="noopener noreferrer">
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
