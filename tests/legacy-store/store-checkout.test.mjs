import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyStoreRoute } from '../../features/legacy-store/legacy-store-navigation.ts';

test('all checkout and cart links reach the single private GET adapter', async () => {
  const checkout = await legacyStoreRoute('finalizar-compra')(new Request(
    'https://race.invalid/finalizar-compra/order-pay/101?key=synthetic&pay_for_order=true&note=drop'
  ), { params: Promise.resolve({ parts: ['order-pay','101'] }) });
  assert.equal(checkout.status, 302);
  assert.equal(checkout.headers.get('location'), 'https://actv.mx/finalizar-compra/order-pay/101/?key=synthetic&pay_for_order=true');
  assert.equal(checkout.headers.get('cache-control'), 'private, no-store');
  const received = await legacyStoreRoute('finalizar-compra')(new Request(
    'https://race.invalid/finalizar-compra/order-received/101?key=synthetic'
  ), { params: Promise.resolve({ parts: ['order-received','101'] }) });
  assert.equal(received.headers.get('location'), 'https://actv.mx/finalizar-compra/order-received/101/?key=synthetic');
  const cart = await legacyStoreRoute('carrito')(new Request(
    'https://race.invalid/carrito?cancel_order=true&order_id=101&order=synthetic&_wpnonce=nonce&redirect=https://other.invalid'
  ), { params: Promise.resolve({}) });
  assert.equal(cart.headers.get('location'), 'https://actv.mx/carrito/?cancel_order=true&order_id=101&order=synthetic&_wpnonce=nonce');
});
