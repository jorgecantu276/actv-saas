import { ChevronDown, Percent } from 'lucide-react';

type Props = {
  subtotal: number;
  iva: number;
  total: number;
  montoDescuentoCalculado: number;
  discountType: string;
  discountValue: number;
  previewError: string;
  guardando: boolean;
  canSubmit: boolean;
  onDiscountTypeChange: (value: string) => void;
  onDiscountChange: (value: number) => void;
};

export default function QuoteEditorSummary({
  subtotal, iva, total, montoDescuentoCalculado, discountType, discountValue,
  previewError, guardando, canSubmit, onDiscountTypeChange, onDiscountChange,
}: Props) {
  return (
    <div className="lg:col-span-2 bg-[var(--actv-panel)] rounded-md border border-[var(--actv-rule)] p-4 md:p-5 flex flex-col text-[var(--actv-ink)] h-fit justify-between">
      <div>
        <h3 className="text-base font-semibold mb-4 border-b border-[var(--actv-rule)] pb-3">Resumen de la cotización</h3>
        <div className="space-y-4 relative z-10">
          <div className="flex justify-between text-[var(--actv-neutral)] text-sm"><span>Subtotal</span><span className="font-bold text-[var(--actv-ink)]">${subtotal.toLocaleString('es-MX')}</span></div>

          <details data-console-disclosure>
            <summary data-actv-disclosure><Percent size={19} aria-hidden="true" /><span data-console-disclosure-copy><strong>Descuento (opcional)</strong><span>{montoDescuentoCalculado > 0 ? `-$${montoDescuentoCalculado.toLocaleString("es-MX")}` : "Sin descuento"}</span></span></summary>
            <div data-console-disclosure-body className="space-y-3">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <span className="text-xs font-bold text-[var(--actv-neutral)] flex items-center"><Percent className="w-3 h-3 mr-1"/> Tipo Descuento</span>
              <div className="relative">
                <select data-actv-field aria-label="Tipo de descuento"
                  className="bg-transparent text-[10px] uppercase font-black text-[var(--actv-neutral)] tracking-wider text-right cursor-pointer pr-4 appearance-none"
                  value={discountType}
                  onChange={e => onDiscountTypeChange(e.target.value)}
                >
                  <option value="Fijo">Total ($)</option>
                  <option value="Porcentaje">Porcentaje (%)</option>
                  <option value="Por Atleta">Por Atleta ($)</option>
                </select>
                <ChevronDown className="absolute right-0 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-500 pointer-events-none" />
              </div>
            </div>
            <div className="flex justify-between items-center text-[var(--actv-neutral)]">
              <span className="text-xs font-medium">Monto / Valor:</span>
              <input data-actv-field type="number" step="0.01" className="w-24 bg-[var(--actv-control-paper)] rounded-lg p-1.5 text-right text-sm font-black text-[var(--actv-ink)] focus:border-slate-500" aria-label="Descuento" value={discountValue || ''} onChange={e => onDiscountChange(parseFloat(e.target.value) || 0)} placeholder="0.00" />
            </div>
            {montoDescuentoCalculado > 0 && (
              <div className="text-right text-[10px] text-red-400 font-bold pt-1 border-t border-slate-900">- ${montoDescuentoCalculado.toLocaleString('es-MX')} Aplicados</div>
            )}
            </div>
          </details>

          <div className="flex justify-between text-[var(--actv-neutral)] text-sm"><span>I.V.A. (16%)</span><span className="font-bold text-[var(--actv-ink)]">${iva.toLocaleString('es-MX')}</span></div>
        </div>
      </div>
      <div className="border-t border-[var(--actv-rule)] pt-6 mt-8 relative z-10">
        {previewError && <p className="text-sm text-red-700 mb-3" role="status">{previewError}</p>}
        <div className="flex justify-between items-end mb-6"><span className="text-xs font-black text-[var(--actv-neutral)] uppercase tracking-wider">Total Neto</span><span className="text-3xl font-black text-[var(--actv-focus)] tracking-tighter">${total.toLocaleString('es-MX')}</span></div>
        <button data-actv-command="primary" type="submit" form="formCot" disabled={guardando || !canSubmit} className="w-full">
          {guardando ? 'Guardando...' : 'Guardar cotización'}
        </button>
      </div>
    </div>
  );
}
