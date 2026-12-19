import { NextResponse, type NextRequest } from 'next/server';
import { legacyRacePages } from './lib/legacy-race-pages';
import { missingPublicRaceResponse, publicRaceIsMissing } from './lib/public-race-route';

export async function proxy(request: NextRequest) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return NextResponse.next();
  const segment = /^\/carreras\/([^/]+)\/?$/.exec(request.nextUrl.pathname)?.[1];
  if (!segment) return NextResponse.next();
  let slug: string;
  try { slug = decodeURIComponent(segment); } catch { return NextResponse.next(); }

  // Archived articles retain their editorial route. A payment recovery may
  // belong to a now-closed race; the order token is verified inside checkout.
  if (request.nextUrl.searchParams.get('pago') === 'retomar' || legacyRacePages.some(race => race.slug === slug)) {
    return NextResponse.next();
  }

  return await publicRaceIsMissing(slug) ? missingPublicRaceResponse(request.method) : NextResponse.next();
}

export const config = { matcher: '/carreras/:slug' };
