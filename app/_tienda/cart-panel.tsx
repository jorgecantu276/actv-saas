'use client';

import { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, ShoppingBag, Trash2 } from 'lucide-react';
import { changeCartQuantity, maxQuantity, useCart } from './cart';

export const darkButton = 'inline-flex min-h-12 items-center justify-between gap-3 bg-[#181818] px-5 font-bold text-white hover:bg-[#38342c] focus-visible:outline-2 focus-visible:outline-offset-4 disabled:cursor-not-allowed disabled:opacity-55';
export const lightPanel = 'border-t border-[#181818] p-5 sm:p-7';

export function CartPanel() {
  const cart = useCart();
  const [error, setError] = useState('');
  const units = cart.reduce((total, item) => total + item.quantity, 0);

  function update(variantId: number, quantity: number) {
    setError(changeCartQuantity(variantId, quantity) ? '' : 'No se pudo guardar el cambio en el carrito.');
  }

  return (
    <section className="py-7 sm:py-10">
      <h1 className="text-5xl leading-none font-black tracking-[-.065em] sm:text-6xl">Carrito</h1>
      {error && <p className="mt-4 text-[#763b30]" role="alert">{error}</p>}
      {cart.length === 0 ? (
        <div className={lightPanel + ' mt-6 max-w-xl space-y-4'}>
          <ShoppingBag size={26} aria-hidden />
          <h2 className="text-xl font-bold">Tu carrito está vacío</h2>
          <Link href="/tienda" className={darkButton}>Ver productos <ArrowRight size={17} aria-hidden /></Link>
        </div>
      ) : (
        <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1.68fr)_minmax(0,1fr)]">
          <ul aria-label="Productos en el carrito" className={lightPanel + ' divide-y divide-[#d6d2c8]'}>
            {cart.map((item) => (
              <li key={item.variantId} className="flex items-start gap-4 py-4 first:pt-0 last:pb-0">
                {item.photo?.startsWith('/tienda/') && <div className="relative size-[76px] shrink-0 overflow-hidden bg-white sm:size-[102px]">
                  <Image src={item.photo} alt="" fill sizes="102px" className="object-contain" />
                </div>}
                <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-4 gap-y-3">
                  <div>
                    <Link href={'/producto/' + encodeURIComponent(item.slug)} className="font-extrabold hover:underline">{item.name}</Link>
                    {item.option && <p className="mt-1 break-words text-sm text-[#4f6256]">{item.option}</p>}
                    <p className="mt-1 text-sm text-[#4f6256]">{item.price} por unidad</p>
                  </div>
                  <div className="flex items-end gap-3">
                    <label className="grid gap-1 text-xs font-semibold text-[#43574d]">
                      Cantidad <span className="sr-only">de {item.name} {item.option}</span>
                      <select value={item.quantity} onChange={(event) => update(item.variantId, Number(event.target.value))} className="min-h-10 border border-[#d6d2c8] bg-white px-2 text-sm text-[#181818]">
                        {Array.from({ length: maxQuantity }, (_, index) => index + 1).map((value) => <option key={value} value={value}>{value}</option>)}
                      </select>
                    </label>
                    <button type="button" aria-label={'Quitar ' + item.name + ' ' + item.option} onClick={() => update(item.variantId, 0)} className="grid size-10 cursor-pointer place-items-center border border-[#d6d2c8] hover:bg-[#eae7dc]">
                      <Trash2 size={17} aria-hidden />
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <aside className={lightPanel + ' space-y-4 bg-[#ebe8df]'}>
            <h2 className="text-xl font-extrabold">Resumen</h2>
            <p className="flex justify-between gap-4 text-sm font-semibold"><span>Unidades</span><span>{units}</span></p>
            <p className="border-t border-[#cbdacd] pt-4 text-sm leading-relaxed text-[#43574d]">Verás el precio actualizado y el total antes de pagar.</p>
            <Link href="/finalizar-compra" className={darkButton + ' w-full'}>Ir a pagar <ArrowRight size={17} aria-hidden /></Link>
          </aside>
        </div>
      )}
    </section>
  );
}
