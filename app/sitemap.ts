import { headers } from 'next/headers';
import type { MetadataRoute } from 'next';
import { editorialPaths, isPublicHost, publicOrigin } from '@/features/race-discovery/public-discovery';
import { editionHref, staticEditionIds } from '@/features/race-discovery/edition-paths';
import { loadCommunityCalendarMetadata } from '@/features/race-discovery/public-community-calendar';
import { communityRegistrationKeys } from '@/features/race-discovery/community-calendar-view';
import { loadPublicRaces } from '@/features/race-discovery/public-races';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!isPublicHost((await headers()).get('host'))) return [];
  const [calendar, schedule] = await Promise.all([loadCommunityCalendarMetadata(), loadPublicRaces()]);
  const editions = new Set(staticEditionIds);
  const community = Array.isArray(calendar) ? calendar : [];
  const linkedRaces = communityRegistrationKeys(community);
  for (const event of community) editions.add(`comunidad-${event.id}`);
  for (const race of schedule.races) {
    if (!linkedRaces.has(race.event_id + ':' + race.date)) editions.add(`evento-${race.event_id}`);
  }
  const paths = [...editorialPaths, ...Array.from(editions, editionHref)];
  return paths.map(path => ({ url: publicOrigin + path }));
}
