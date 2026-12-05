import { registerRoute, registerSidebarEntry } from '@kinvolk/headlamp-plugin/lib';
import { SectionBox } from '@kinvolk/headlamp-plugin/lib/CommonComponents';
import { Typography } from '@mui/material';
import { konstruktConfig } from './konstrukt.config';
import RequestList from './kratix/RequestList';

registerSidebarEntry({
  parent: null,
  name: 'platform',
  label: 'Platform',
  url: '/platform/requests',
  icon: 'mdi:package-variant-closed',
});

registerSidebarEntry({
  parent: 'platform',
  name: 'platform-request',
  label: 'Request',
  url: '/platform/request',
});

registerSidebarEntry({
  parent: 'platform',
  name: 'platform-requests',
  label: 'Requests',
  url: '/platform/requests',
});

registerRoute({
  path: '/platform/request',
  sidebar: 'platform-request',
  name: 'platform-request',
  exact: true,
  // Placeholder until the request forms exist.
  component: () => (
    <SectionBox title="Request">
      <Typography>Request forms are not available yet.</Typography>
    </SectionBox>
  ),
});

registerRoute({
  path: '/platform/requests',
  sidebar: 'platform-requests',
  name: 'platform-requests',
  exact: true,
  component: () => <RequestList config={konstruktConfig} />,
});
