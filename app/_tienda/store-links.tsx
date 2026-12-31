import Link from 'next/link';
import { ArrowLeft, ShoppingBag } from 'lucide-react';

export function StoreLinks({ product = false }: { product?: boolean }) {
  return (
    <nav className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-[#d6d2c8] py-3 text-sm font-semibold" aria-label="Navegación de tienda">
      {product ? <Link className="inline-flex items-center gap-2 hover:underline" href="/tienda">
        <ArrowLeft size={16} aria-hidden /> Volver a tienda
      </Link> : <span>Tienda ACTV</span>}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Link className="inline-flex items-center gap-2 hover:underline" href="/tienda/cuenta">Mis pedidos</Link>
        <Link className="inline-flex items-center gap-2 border border-[#181818] px-3 py-2 hover:bg-[#eae7dc]" href="/carrito">
          <ShoppingBag size={16} aria-hidden /> Carrito
        </Link>
      </div>
    </nav>
  );
}
