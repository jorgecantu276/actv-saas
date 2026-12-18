function knownActvHost(value: string | null) {
  const match = /^(actv\.mx|www\.actv\.mx|pdv\.actv\.mx)\.?(?::\d{1,5})?$/i.exec(value?.trim() ?? '');
  return match?.[1]?.toLowerCase();
}

export function GET(request: Request) {
  // A recognized direct host takes precedence. A reverse proxy may preserve the public host in X-Forwarded-Host.
  const host = knownActvHost(request.headers.get('host')) ?? knownActvHost(request.headers.get('x-forwarded-host'));
  const destination = host === 'actv.mx' || host === 'www.actv.mx' ? '/inicio' : '/operaciones';
  return new Response(null, { status: 307, headers: { Location: destination, 'Cache-Control': 'no-store' } });
}
