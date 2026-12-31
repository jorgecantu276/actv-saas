const proofPattern = /^[A-Za-z0-9_-]{43}$/;
const prefix = 'actv_mp_oauth_';

export const oauthCookieOptions = {
  httpOnly: true, secure: true, sameSite: 'lax' as const,
  path: '/api/mercadopago', maxAge: 600,
};

export function oauthCookieName(states: string[]) {
  return states.length === 1 && proofPattern.test(states[0]) ? prefix + states[0] : null;
}

export function oauthCookieCount(names: string[]) {
  return names.filter(name => name.startsWith(prefix) && proofPattern.test(name.slice(prefix.length))).length;
}
