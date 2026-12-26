import test from 'node:test';
import assert from 'node:assert/strict';
import { oauthCookieName, oauthCookieCount, oauthCookieOptions } from '../../features/payments/mercado-pago-oauth-cookies.ts';

test('each OAuth return consumes only the browser proof associated with its state', () => {
  const old = 'A'.repeat(43), latest = 'B'.repeat(43);
  for (const states of [[old,latest],[latest,old]]) {
    const jar = new Map([[oauthCookieName([old]),'old proof'],[oauthCookieName([latest]),'latest proof']]);
    for (const state of states) {
      assert.equal(jar.get(oauthCookieName([state])), state === old ? 'old proof' : 'latest proof');
      jar.delete(oauthCookieName([state]));
      assert.equal(jar.get(oauthCookieName([state])), undefined);
    }
    assert.equal(jar.size,0);
  }
  assert.equal(oauthCookieName([old,latest]),null);
  assert.equal(oauthCookieName(['invalid']),null);
  assert.equal(oauthCookieCount([oauthCookieName([old]),'actv_mp_oauth',oauthCookieName([latest])]),2);
  assert.equal(oauthCookieOptions.path,'/api/mercadopago');
  assert.equal(oauthCookieOptions.maxAge,600);
});
