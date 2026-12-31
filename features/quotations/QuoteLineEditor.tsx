import type { Service } from '../event-operations/staff-types';

type Props = {
  servicios: Service[];
  serviciosSeleccionados: string[];
  preciosCustom: Record<string, number | string>;
  toggleServicio: (id: string) => void;
  onPriceChange: (id: string, value: string) => void;
};

export default function QuoteLineEditor({ servicios, serviciosSeleccionados, preciosCustom, toggleServicio, onPriceChange }: Props) {
  return (
    <div className="pt-5 border-t border-slate-100 mt-6">
      <label className="block text-xs font-black text-slate-900 uppercase tracking-wider mb-3 pl-1">Servicios y Conceptos a Cotizar</label>
      <div className="space-y-2.5 max-h-60 overflow-y-auto pr-2 pb-4 custom-scrollbar">
        {servicios.map(s => {
          const isSelected = serviciosSeleccionados.includes(s.id);
          const precioActual = preciosCustom[s.id] !== undefined ? preciosCustom[s.id] : s.precio_unitario;

          return (
            <div key={s.id} className={`p-4 rounded-xl border flex flex-col sm:flex-row justify-between sm:items-center gap-3 transition-colors ${isSelected ? 'bg-slate-50 border-slate-900' : 'bg-white border-slate-200 hover:border-slate-300'}`}>
              <label className="actv-choice flex-1" data-console-service-choice>
                <input type="checkbox" checked={isSelected} onChange={() => toggleServicio(s.id)} />
                <span className="w-full justify-start"><strong>{s.nombre}</strong><small>{s.tipo_cobro}</small></span>
              </label>

              <div className="flex items-center gap-3 justify-between sm:justify-end">
                <div className={`flex items-center border rounded-xl px-3 py-1.5 transition-all ${isSelected ? 'bg-white border-slate-400 shadow-sm' : 'bg-slate-50 border-slate-200'}`}>
                  <span className="text-slate-400 text-xs font-black mr-1.5">$</span>
                  <input data-actv-field
                    type="number"
                    step="0.01"
                    value={precioActual}
                    aria-label={'Precio unitario de ' + s.nombre}
                    onChange={(e) => onPriceChange(s.id, e.target.value)}
                    className="w-20 text-right text-sm font-black text-slate-900 bg-transparent"
                  />
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  );
}
