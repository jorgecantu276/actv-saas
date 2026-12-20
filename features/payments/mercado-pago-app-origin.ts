// Hostinger forwards requests through an internal listener. The release binds this origin to the public site.
export function mercadoPagoAppOrigin(requestUrl: string, configuredOrigin = process.env.ACTV_STAFF_ORIGIN) {
  if (configuredOrigin) {
    const url = URL.parse(configuredOrigin);
    return url?.protocol === 'https:' && configuredOrigin.replace(/\/$/, '') === url.origin ? url.origin : null;
  }
  const url = new URL(requestUrl);
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ? url.origin : null;
}
