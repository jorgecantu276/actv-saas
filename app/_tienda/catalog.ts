import 'server-only';
import { cache } from 'react';
import { wordpressOrigin } from '@/lib/wordpress-origin';

export const storeOrigin = wordpressOrigin;
const productsEndpoint = '/wp-json/wc/store/v1/products';

type WooPrice = {
  price: string;
  regular_price: string;
  price_range: { min_amount: string; max_amount: string } | null;
  currency_code: string;
  currency_minor_unit: number;
};

type WooProduct = {
  id: number;
  slug: string;
  name: string;
  permalink: string;
  short_description: string;
  description: string;
  is_in_stock: boolean;
  is_purchasable: boolean;
  is_password_protected?: boolean;
  prices: WooPrice;
  images: { src: string; alt: string }[];
  attributes: { name: string; taxonomy: string | null; has_variations: boolean; terms: { name: string; slug: string }[] }[];
  variations: { id: number; attributes: { name: string; value: string }[] }[];
};

type WooVariation = Pick<WooProduct, 'id' | 'is_in_stock' | 'is_purchasable' | 'prices'> & { parent: number };

const neon = {
  id: 4574,
  slug: 'actv-neon-flow',
  name: 'ACTV NEON FLOW',
  summary: 'Playera ligera de secado rápido para carreras y entrenamientos.',
  photos: [
    { src: '/tienda/neon-flow-1.jpg', alt: 'Frente de la playera ACTV Neon Flow' },
    { src: '/tienda/neon-flow-2.jpg', alt: 'Playera ACTV Neon Flow en uso' },
    { src: '/tienda/neon-flow-3.jpg', alt: 'Otra vista de la playera ACTV Neon Flow en uso' },
  ],
} as const;

const fallbackNeon = { ...neon, href: storeOrigin + '/producto/' + neon.slug + '/', price: null, available: null };

function plainText(html: string) {
  const entities: Record<string, string> = { amp: '&', quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>' };
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/(?:p|li|div)>|<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|quot|apos|nbsp|lt|gt|#\d+|#x[\da-f]+);/gi, (entity, key: string) => {
      if (!key.startsWith('#')) return entities[key.toLowerCase()] ?? entity;
      const hex = key[1].toLowerCase() === 'x';
      const point = Number.parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : entity;
    })
    .split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

function displayPrice(prices: WooPrice) {
  const digits = prices.currency_minor_unit;
  const formatter = new Intl.NumberFormat('es-MX', {
    style: 'currency', currency: prices.currency_code, currencyDisplay: 'narrowSymbol',
    maximumFractionDigits: digits, minimumFractionDigits: 0,
  });
  const format = (value: string) => formatter.format(Number(value) / 10 ** digits) + ' ' + prices.currency_code;
  const range = prices.price_range;
  if (range) return { current: format(range.min_amount) + ' – ' + format(range.max_amount), regular: null };
  return {
    current: format(prices.price),
    regular: Number(prices.regular_price) > Number(prices.price) ? format(prices.regular_price) : null,
  };
}

function normalizeProduct(product: WooProduct) {
  const url = URL.parse(product.permalink);
  const path = '/producto/' + encodeURIComponent(product.slug) + '/';
  if (product.is_password_protected || !product.slug || product.slug.includes('/') ||
    !url || url.origin !== storeOrigin || url.pathname !== path) return null;
  const original = product.id === neon.id;
  const photos = original
    ? neon.photos
    : product.images.flatMap(({ src, alt }) => {
      const image = URL.parse(src);
      return image?.origin === storeOrigin && image.pathname.startsWith('/wp-content/uploads/') ? [{ src, alt }] : [];
    });
  return {
    id: product.id,
    slug: product.slug,
    name: plainText(product.name),
    href: url.origin + url.pathname,
    photos,
    summary: original ? neon.summary : plainText(product.short_description),
    price: displayPrice(product.prices),
    available: product.is_in_stock && product.is_purchasable,
  };
}

export type ShopProduct = NonNullable<ReturnType<typeof normalizeProduct>> | typeof fallbackNeon;

async function wooPage<T>(params: URLSearchParams, page: number) {
  const url = new URL(productsEndpoint, storeOrigin);
  url.search = params.toString();
  url.searchParams.set('per_page', '100');
  url.searchParams.set('page', String(page));
  const response = await fetch(url, { next: { revalidate: 300 }, redirect: 'error', signal: AbortSignal.timeout(7000) });
  if (!response.ok) throw new Error('WooCommerce catalog request failed');
  const items = await response.json();
  if (!Array.isArray(items)) throw new Error('WooCommerce catalog response was not a list');
  return { items: items as T[], pages: Math.max(1, Number(response.headers.get('x-wp-totalpages')) || 1) };
}

async function wooProducts<T>(params: Record<string, string>) {
  const search = new URLSearchParams(params);
  const first = await wooPage<T>(search, 1);
  const remaining = await Promise.all(Array.from({ length: first.pages - 1 }, (_, index) => wooPage<T>(search, index + 2)));
  return [...first.items, ...remaining.flatMap((page) => page.items)];
}

export async function shopCatalog(): Promise<{ products: ShopProduct[]; current: boolean }> {
  try {
    const products = await wooProducts<WooProduct>({ catalog_visibility: 'catalog' });
    return { products: products.flatMap((product) => normalizeProduct(product) ?? []), current: true };
  } catch {
    return { products: [fallbackNeon], current: false };
  }
}

export const shopProduct = cache(async (slug: string) => {
  const fallback = slug === neon.slug ? { product: fallbackNeon, groups: [], choices: [], description: '', current: false } : null;
  let raw: WooProduct | undefined;
  let product: ReturnType<typeof normalizeProduct>;
  try {
    const results = await wooProducts<WooProduct>({ slug });
    raw = results.find((item) => item.slug === slug);
    product = raw ? normalizeProduct(raw) : null;
  } catch {
    return fallback;
  }
  if (!product || !raw) return fallback;

  const description = raw.id === neon.id ? '' : plainText(raw.description);
  const groups = raw.attributes.filter((item) => item.has_variations).map((item) => ({
    name: item.name,
    field: 'attribute_' + (item.taxonomy ?? item.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-')),
    terms: item.terms.map(({ name, slug: termSlug }) => ({ name, value: termSlug })),
  }));
  if (!groups.length || !raw.variations.length) return { product, groups: [], choices: [], description, current: true };

  try {
    const variations = await wooProducts<WooVariation>({ type: 'variation', parent: String(raw.id) });
    const byId = new Map(variations.filter(({ parent }) => parent === raw.id).map((item) => [item.id, item]));
    const choices = raw.variations.flatMap((variation) => {
      const current = byId.get(variation.id);
      if (!current) return [];
      return [{
        id: variation.id,
        values: Object.fromEntries(variation.attributes.map(({ name, value }) => [name, value])),
        available: current.is_in_stock && current.is_purchasable,
        price: displayPrice(current.prices),
      }];
    });
    return { product, groups, choices, description, current: choices.length > 0 };
  } catch {
    return { product, groups: [], choices: [], description, current: false };
  }
});
