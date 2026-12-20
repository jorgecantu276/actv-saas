// @ts-check
import identity from './lib/release-identity.generated.json' with { type: 'json' };
import { wordpressOrigin } from './features/legacy-store/wordpress-origin.mjs';
import { legacyStoryPaths, storyHref } from './features/race-discovery/legacy-story-paths.mjs';

const verificationBrowserId = process.env.ACTV_VERIFY_BROWSER_ID;
if (verificationBrowserId && !/^[a-f0-9]{32}$/.test(verificationBrowserId)) {
  throw new Error('Invalid isolated browser verification identity');
}
/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // The retained WordPress origin is a validated, public navigation target.
  // Bind it to the built client as well as the server so shared footer links
  // agree during hydration when the retained site uses a different hostname.
  env: { ACTV_LEGACY_WORDPRESS_ORIGIN: wordpressOrigin },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          // Limit who can frame an ACTV document without restricting the
          // provider-hosted card fields or bank challenge frames inside it.
          { key: 'Content-Security-Policy', value: `frame-ancestors 'none'; base-uri 'self'; object-src 'none'; script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''} https://js.stripe.com https://sdk.mercadopago.com https://challenges.cloudflare.com; script-src-attr 'none'` },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        ],
      },
      {
        source: '/:portal(carreras|registro|recuperar|mi-actv|organizadores|operaciones|pagos|pdv|ajustes)/:path*',
        headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }],
      },
      {
        source: '/:path*',
        ...(identity.environment === 'production' && { missing: [{ type: 'host', value: 'actv\\.mx' }] }),
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      },
    ];
  },
  ...(verificationBrowserId ? {
    distDir: `.next/actv-browser-${verificationBrowserId}`,
    typescript: { tsconfigPath: `.next/actv-browser-${verificationBrowserId}/tsconfig.json` },
  } : {}),
  async redirects() {
    return [
      ...Object.values(legacyStoryPaths).map(path => ({
        source: path.slice(0, -1),
        destination: storyHref(path),
        permanent: true,
      })),
      { source: '/calendario', destination: '/carreras', permanent: false },
      { source: '/registro-actv', destination: '/mi-actv', permanent: false },
      { source: '/tienda/cuenta', destination: wordpressOrigin + '/ajustes/orders/', permanent: false },
      { source: '/tienda/:path*', destination: wordpressOrigin + '/tienda/', permanent: false },
      { source: '/producto/:path*', destination: wordpressOrigin + '/producto/:path*', permanent: false },
      { source: '/carrito/:path*', destination: wordpressOrigin + '/carrito/:path*', permanent: false },
      { source: '/finalizar-compra/:path*', destination: wordpressOrigin + '/finalizar-compra/:path*', permanent: false },
    ];
  },
  images: {
    remotePatterns: [new URL('/wp-content/uploads/**', wordpressOrigin)],
  },
};

export default nextConfig;
