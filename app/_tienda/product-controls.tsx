'use client';

import { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, ShoppingBag } from 'lucide-react';
import type { shopProduct } from './catalog';
import { addToCart } from './cart';

type Details = NonNullable<Awaited<ReturnType<typeof shopProduct>>>;

export function ProductGallery({ photos }: { photos: Details['product']['photos'] }) {
  const [active, setActive] = useState(0);
  const photo = photos[active] ?? photos[0];
  if (!photo) return null;
  const multiplePhotos = photos.length > 1;
  return (
    <section aria-label="Fotos del producto" className={'grid min-w-0 content-start gap-2 ' + (multiplePhotos ? 'lg:grid-cols-[72px_minmax(0,1fr)] lg:gap-3' : '')}>
      <div className={'relative aspect-square overflow-hidden border border-[#d6d2c8] bg-white ' + (multiplePhotos ? 'lg:col-start-2 lg:row-start-1' : '')}>
        <Image src={photo.src} alt={photo.alt} fill loading="eager" className="object-contain" sizes="(max-width: 767px) 100vw, (max-width: 1239px) 55vw, 620px" />
      </div>
      {multiplePhotos && <div className="flex flex-wrap content-start gap-2 lg:col-start-1 lg:row-start-1 lg:flex-col" role="group" aria-label="Elegir foto">
        {photos.map((item, index) => (
          <button key={item.src} type="button" aria-pressed={index === active} aria-label={item.alt || 'Foto ' + (index + 1)}
            onClick={() => setActive(index)}
            className="relative size-16 cursor-pointer overflow-hidden border border-[#d6d2c8] bg-white hover:border-[#181818] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#181818] aria-pressed:border-[#181818] aria-pressed:after:absolute aria-pressed:after:inset-x-0 aria-pressed:after:bottom-0 aria-pressed:after:h-0.75 aria-pressed:after:bg-[#181818] lg:size-[72px]">
            <Image src={item.src} alt="" fill sizes="72px" className="object-contain" />
          </button>
        ))}
      </div>}
    </section>
  );
}

export function PurchaseOptions({ groups, choices, product, current, initial }: Pick<Details, 'groups' | 'choices' | 'product' | 'current'> & { initial: Record<string, string> }) {
  const [chosen, setChosen] = useState(initial);
  const [result, setResult] = useState<ReturnType<typeof addToCart>>();
  const complete = groups.every(({ name }) => Boolean(chosen[name]));
  const selected = complete ? choices.find(({ values }) => groups.every(({ name }) => !values[name] || values[name] === chosen[name])) : undefined;
  const price = selected?.price ?? product.price;
  const available = current && Boolean(price) && product.available === true && (!groups.length || selected?.available === true);

  function add() {
    if (!available || !price) return;
    setResult(addToCart({
      variantId: selected?.id ?? product.id,
      quantity: 1,
      slug: product.slug,
      name: product.name,
      option: groups.map(({ name }) => chosen[name]).join(' · '),
      photo: product.photos[0]?.src,
      price: price.current,
    }));
  }

  return (
    <div>
      <div aria-live="polite">
        {price && <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-xl font-semibold">{price.current}</span>
          {price.regular && <del className="text-sm text-[#55524a]">{price.regular}</del>}
        </p>}
        {!current && <p className="text-sm leading-relaxed text-[#55524a]">No pudimos consultar el precio y la disponibilidad. Vuelve a intentarlo en unos minutos.</p>}
        {current && product.available === false && <p className="mt-2 text-sm font-semibold text-[#684132]">No disponible.</p>}
      </div>
      {groups.length > 0 && <div className="mt-6 grid gap-4">
        {groups.map(({ name, terms, field }) => (
          <fieldset className="min-w-0" key={field}>
            <legend className="mb-2 text-sm font-bold">{name}</legend>
            <div className="flex flex-wrap gap-2">
              {terms.map((term) => (
                <label className="relative" key={term.value}>
                  <input
                    className="peer sr-only"
                    type="radio"
                    name={field}
                    value={term.value}
                    checked={chosen[name] === term.value}
                    onChange={() => {
                      setChosen((values) => ({ ...values, [name]: term.value }));
                      setResult(undefined);
                    }}
                  />
                  <span className="inline-flex min-h-11 min-w-[3rem] cursor-pointer items-center justify-center border border-[#b4b0a6] bg-white px-3 text-center text-sm font-medium hover:border-[#181818] peer-checked:border-[#181818] peer-checked:bg-[#181818] peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#181818]">
                    {term.name}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>}
      {groups.length > 0 && <div aria-live="polite">
        {current && product.available === true && !available && <p className="mt-3 text-sm text-[#55524a]">
          {complete ? 'Esta combinación no está disponible.' : 'Elige las opciones para agregar al carrito.'}
        </p>}
      </div>}
      <button type="button" onClick={add} disabled={!available} className="mt-5 inline-flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 border border-transparent bg-[#ff633e] px-4 font-bold text-[#181818] hover:border-[#181818] hover:bg-[#181818] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#181818] disabled:cursor-not-allowed disabled:border-[#d6d2c8] disabled:bg-[#e7e4dc] disabled:text-[#55524a]">
        Agregar al carrito <ShoppingBag size={18} aria-hidden />
      </button>
      <div aria-live="polite">
        {result === 'added' && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border border-[#d6d2c8] bg-white px-3 py-2 text-sm font-semibold">
          <span>Agregado al carrito</span>
          <Link href="/carrito" className="inline-flex items-center gap-1.5 underline underline-offset-4">Ver carrito <ArrowRight size={15} aria-hidden /></Link>
        </div>}
        {result === 'limit' && <p className="mt-3 text-sm text-[#713b2c]">Llegaste al límite de unidades para esta opción.</p>}
        {result === 'failed' && <p className="mt-3 text-sm text-[#713b2c]">El navegador no permitió guardar el carrito.</p>}
      </div>
    </div>
  );
}
