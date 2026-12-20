import { headers } from 'next/headers';
import type { MetadataRoute } from 'next';
import { isPublicHost, publicOrigin } from '@/features/race-discovery/public-discovery';

export default async function robots(): Promise<MetadataRoute.Robots> {
  const indexable = isPublicHost((await headers()).get('host'));
  // Permit retrieval of noindex headers; authentication still protects private data.
  return { rules: { userAgent: '*', allow: '/' },
    ...(indexable && { sitemap: publicOrigin + '/sitemap.xml' }) };
}
