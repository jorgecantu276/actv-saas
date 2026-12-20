import { isPublicHost, publicOrigin } from '@/features/race-discovery/public-discovery';

export function GET(request: Request) {
  if (!isPublicHost(request.headers.get('host'))) return new Response(null, { status: 404 });
  return new Response([
    '# ACTV',
    '',
    '> Carreras, clubes y comunidad corredora.',
    '',
    '## Informacion publica',
    '',
    '- [Inicio](' + publicOrigin + '/inicio)',
    '- [Calendario de carreras](' + publicOrigin + '/carreras)',
    '- [Eventos y cronicas](' + publicOrigin + '/eventos)',
    '- [Clubes](' + publicOrigin + '/clubs)',
    '- [Nosotros](' + publicOrigin + '/nosotros)',
    '',
  ].join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}
