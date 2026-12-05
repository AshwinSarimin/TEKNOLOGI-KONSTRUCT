import { post } from '@kinvolk/headlamp-plugin/lib/ApiProxy';
import type { KratixPluginConfig } from '../config';
import type { RequestKind } from '../requests';

export interface NewRequest {
  kind: RequestKind;
  /** The request's `metadata.name`. */
  name: string;
  spec: Record<string, unknown>;
  /** Business unit the request is for: becomes the business unit label. */
  businessUnit: string;
  /** The signed-in user's Kubernetes username: becomes the owner annotation. */
  username: string;
}

/**
 * Creates a request in the request namespace, as the signed-in user.
 *
 * If the API server refuses it (RBAC or an admission policy), the promise
 * rejects with the API server's message, unchanged.
 */
export async function submitRequest(
  request: NewRequest,
  config: Pick<KratixPluginConfig, 'requestNamespace' | 'ownerAnnotation' | 'businessUnitLabel'>
): Promise<void> {
  const { kind, name, spec, businessUnit, username } = request;
  const namespace = config.requestNamespace;
  await post(`/apis/${kind.group}/${kind.version}/namespaces/${namespace}/${kind.plural}`, {
    apiVersion: `${kind.group}/${kind.version}`,
    kind: kind.kind,
    metadata: {
      name,
      namespace,
      labels: { [config.businessUnitLabel]: businessUnit },
      annotations: { [config.ownerAnnotation]: username },
    },
    spec,
  });
}
