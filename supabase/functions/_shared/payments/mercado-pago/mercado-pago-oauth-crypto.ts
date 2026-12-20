// Server-side primitives for the Mercado Pago OAuth authorization-code flow.
// This module does not store keys or tokens and must never run in the browser.
const utf8 = new TextEncoder();
const text = new TextDecoder();

function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
function unbase64(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('invalid_oauth_envelope');
  const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - value.length % 4) % 4));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}
async function sha(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(value)));
}
export async function oauthHash(value: string): Promise<string> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) throw new Error('invalid_oauth_proof');
  return Array.from(await sha(value), byte => byte.toString(16).padStart(2, '0')).join('');
}
export function oauthRandom(): string { return b64url(crypto.getRandomValues(new Uint8Array(32))); }
export function oauthKey(value: string): Uint8Array { return unbase64(value); }
function binding(organizerId: string, liveMode: boolean): Uint8Array<ArrayBuffer> {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(organizerId)) throw new Error('invalid_organizer');
  return utf8.encode(`actv:mercadopago:oauth:v1:${organizerId.toLowerCase()}:${liveMode ? 'live' : 'test'}`);
}
async function aesKey(key: Uint8Array): Promise<CryptoKey> {
  if (key.length !== 32) throw new Error('invalid_oauth_key');
  return crypto.subtle.importKey('raw', Uint8Array.from(key), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function createOAuthProof() {
  const state = oauthRandom();
  const verifier = oauthRandom();
  const stateHash = await oauthHash(state);
  return { state, stateHash, verifier, challenge: b64url(await sha(verifier)) };
}

export async function encryptOAuthSecret(secret: string, key: Uint8Array, organizerId: string, liveMode: boolean) {
  if (!secret || utf8.encode(secret).length > 8192) throw new Error('invalid_oauth_secret');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: binding(organizerId, liveMode) },
    await aesKey(key), utf8.encode(secret));
  return `v1.${b64url(iv)}.${b64url(new Uint8Array(ciphertext))}`;
}

export async function decryptOAuthSecret(envelope: string, key: Uint8Array, organizerId: string, liveMode: boolean) {
  const parts = envelope.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1' || envelope.length > 12_000) throw new Error('invalid_oauth_envelope');
  const iv = unbase64(parts[1]);
  if (iv.length !== 12) throw new Error('invalid_oauth_envelope');
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: binding(organizerId, liveMode) },
    await aesKey(key), unbase64(parts[2]));
  return text.decode(plaintext);
}
