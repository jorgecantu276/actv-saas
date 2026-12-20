self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

const offlinePage = `<!doctype html><html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sin conexión · ACTV</title>
<style>body{font:1.125rem system-ui,sans-serif;background:#f6f2ee;color:#312639;margin:0;padding:12vh 1.5rem}
main{max-width:34rem;margin:auto}button{font:inherit;color:white;background:#623d86;border:0;border-radius:.6rem;padding:.75rem 1rem}
button:focus-visible{outline:3px solid #312639;outline-offset:4px}</style>
<main><h1>Sin conexión</h1><p>Cuando vuelva internet, actualiza esta página. Si estabas cobrando o guardando, consulta el mismo pedido o registro antes de volver a enviarlo.</p>
<button type="button" id="retry">Volver a intentar</button><noscript>Actualiza la página con los controles del navegador.</noscript></main>
<script>document.getElementById('retry').addEventListener('click',()=>location.reload());</script></html>`;

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin ||
      !/^\/(?:$|carreras(?:\/|$)|registro(?:\/|$)|mi-actv(?:\/|$)|organizadores(?:\/|$)|operaciones(?:\/|$)|pdv(?:\/|$)|pagos(?:\/|$))/.test(url.pathname)) return;
  event.respondWith(fetch(request).catch(() => new Response(offlinePage, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  })));
});
