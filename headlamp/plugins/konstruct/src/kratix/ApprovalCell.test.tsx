import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ApprovalCell from './ApprovalCell';

describe('ApprovalCell', () => {
  it.each([
    ['Pending', 'Pending'],
    ['Approved', 'Approved'],
    ['Rejected', 'Rejected'],
  ] as const)('renders the %s state', (state, label) => {
    render(<ApprovalCell approval={{ state }} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('links to the approval URL in a new tab', () => {
    render(
      <ApprovalCell approval={{ state: 'Pending', url: 'https://git.example.com/state/pull/42' }} />
    );
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', 'https://git.example.com/state/pull/42');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it.each(['javascript:alert(1)', 'data:text/html,<b>x</b>', 'not a url'])(
    'renders no link for the unsafe or malformed URL %s, but still the state',
    url => {
      render(<ApprovalCell approval={{ state: 'Pending', url }} />);
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      expect(screen.queryByText(url)).not.toBeInTheDocument();
      expect(screen.getByText('Pending')).toBeInTheDocument();
    }
  );

  it('renders no link without a URL', () => {
    render(<ApprovalCell approval={{ state: 'Pending' }} />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows who approved', () => {
    render(
      <ApprovalCell
        approval={{ state: 'Approved', approvedBy: 'reviewer', approvedAt: '2026-12-04T10:00:00Z' }}
      />
    );
    expect(screen.getByText(/reviewer/)).toBeInTheDocument();
  });

  it('shows an unparsable approval time as is', () => {
    render(<ApprovalCell approval={{ state: 'Approved', approvedBy: 'reviewer', approvedAt: 'soon' }} />);
    expect(screen.getByText('by reviewer on soon')).toBeInTheDocument();
  });

  it('is empty without an approval', () => {
    const { container } = render(<ApprovalCell />);
    expect(container).toBeEmptyDOMElement();
  });
});
