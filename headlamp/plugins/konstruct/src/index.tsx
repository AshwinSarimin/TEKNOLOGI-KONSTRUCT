import { registerRoute, registerSidebarEntry } from '@kinvolk/headlamp-plugin/lib';
import { SectionBox } from '@kinvolk/headlamp-plugin/lib/CommonComponents';
import { konstruktConfig } from './konstrukt.config';
import RequestList from './kratix/RequestList';
import RequestPage from './kratix/RequestPage';
import { formModules } from './promises/registry';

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
  component: () => (
    <SectionBox title="Request">
      <RequestPage config={konstruktConfig} formModules={formModules} />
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
