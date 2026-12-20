import { headers } from 'next/headers';
import type { MetadataRoute } from 'next';
import { editorialPaths, isPublicHost, publicOrigin } from '@/features/race-discovery/public-discovery';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!isPublicHost((await headers()).get('host'))) return [];
  return editorialPaths.map(path => ({ url: publicOrigin + path }));
}
