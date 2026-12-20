import identity from '../../lib/release-identity.generated.json';
import { isPublicHost as isProductionPublicHost, publicOrigin } from './public-discovery-policy.mjs';
import type { Metadata } from 'next';

export { publicOrigin, editorialPaths, isIndexablePath } from './public-discovery-policy.mjs';

export function isPublicHost(host: string | null) {
  return isProductionPublicHost(host, identity.environment);
}

export function editorialMetadata(path: string, title: string, description: string): Metadata {
  return { title, description, alternates: { canonical: publicOrigin + path },
    openGraph: { title, description, url: publicOrigin + path, siteName: 'ACTV', locale: 'es_MX' } };
}
