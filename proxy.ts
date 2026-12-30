import { isPublicHost, isIndexablePath } from './features/race-discovery/public-discovery';
import { NextResponse, type NextRequest } from 'next/server';
import { legacyRacePages } from './features/race-discovery/legacy-race-pages';
import { staticEditionIds } from './features/race-discovery/edition-paths';
import { missingPublicRaceResponse, publicEditionStatus, publicRaceLookup, publicRaceHeader, encodePublicRaceMetadata } from './features/race-discovery/public-race-route';

async function raceResponse(request: NextRequest) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return NextResponse.next();
  const segment = /^\/carreras\/([^/]+)\/?$/.exec(request.nextUrl.pathname)?.[1];
  if (!segment) return NextResponse.next();
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete(publicRaceHeader);
  const continueRequest = () => NextResponse.next({request:{headers:requestHeaders}});
  let slug: string;
  try { slug = decodeURIComponent(segment); } catch { return continueRequest(); }

  // Archived articles retain their editorial route. A payment recovery may
  // belong to a now-closed race; the order token is verified inside checkout.
  if (request.nextUrl.searchParams.get('pago') === 'retomar' || legacyRacePages.some(race => race.slug === slug)) {
    return continueRequest();
  }

  const lookup = await publicRaceLookup(slug);
  if (lookup.kind === 'missing') return missingPublicRaceResponse(request.method);
  requestHeaders.set(publicRaceHeader, encodePublicRaceMetadata(lookup));
  return continueRequest();
}

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  let confirmedEdition = false;
  const edition = /^\/carreras\/edicion\/([^/]+)\/?$/.exec(path)?.[1];
  if (edition && (request.method === 'GET' || request.method === 'HEAD')) {
    const status = staticEditionIds.includes(edition) ? 'found' : await publicEditionStatus(edition);
    if (status === 'missing') return missingPublicRaceResponse(request.method);
    confirmedEdition = status === 'found';
  }
  const response = await raceResponse(request);
  if (!isPublicHost(request.headers.get('host')) || !isIndexablePath(path, confirmedEdition) || request.nextUrl.searchParams.has('pago')) {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  return response;
}

export const config = { matcher: '/((?!_next/static|_next/image).*)' };
