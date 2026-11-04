"use client";
// src/components/export-produccion/ConsumoOpg1Panel.tsx
// Revisión del consumo de OPG1 por línea de componente: cantidades editables con
// validación reactiva. El inventario es por producto, así que las líneas que comparten
// producto se validan contra la suma de lo que se va a consumir entre todas.
import type { AjusteLineaOpg1, LineaConsumoOpg1 } from "@/lib/consumo-opg1";

const r4 = (n: number) => Math.round(n * 10000) / 10000;
const fmtNum = (n: number) =>
  new Intl.NumberFormat("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n);

export default function ConsumoOpg1Panel({
  items, valores, onCambiar, onActualizar, onConfirmar, loading,
}: {
  items:        LineaConsumoOpg1[];
  valores:      Record<string, string>;
  onCambiar:    (lineaId: string, valor: string) => void;
  onActualizar: () => void;
  onConfirmar:  (ajustes: AjusteLineaOpg1[]) => void;
  loading:      boolean;
}) {
  const parsed = [...items]
    .sort((a, b) => a.referencia.localeCompare(b.referencia) || a.padre.localeCompare(b.padre))
    .map((item) => {
      const texto    = valores[item.lineaId] ?? String(r4(item.aConsumir1));
      const cantidad = Number(texto);
      const valida   = texto.trim() !== "" && Number.isFinite(cantidad) && cantidad >= 0;
      return { item, texto, cantidad, valida, producto: `${item.bodegaId}|${item.referencia}` };
    });

  const totalPorProducto = new Map<string, number>();
  for (const f of parsed) {
    if (f.valida) totalPorProducto.set(f.producto, (totalPorProducto.get(f.producto) ?? 0) + f.cantidad);
  }

  const filas = parsed.map((f) => {
    const total = totalPorProducto.get(f.producto) ?? 0;
    const disp  = f.item.disponible1;
    return { ...f, total, ok: f.valida && (disp === null || r4(total) <= r4(disp)) };
  });

  const porCorregir = filas.filter((f) => !f.ok).length;
  const hayConsumo  = filas.some((f) => f.valida && f.cantidad > 0);
  const puedeEnviar = porCorregir === 0 && hayConsumo && !loading;

  const confirmar = () => onConfirmar(
    filas
      .filter((f) => r4(f.cantidad) !== r4(f.item.aConsumir1))
      .map((f) => ({ lineaId: f.item.lineaId, cantidad: f.cantidad }))
  );

  return (
    <div className={`bg-white rounded-2xl border shadow-sm overflow-hidden ${porCorregir > 0 ? "border-red-200" : "border-emerald-200"}`}>
      <div className={`flex items-center justify-between gap-3 flex-wrap px-5 py-3 border-b ${porCorregir > 0 ? "border-red-100 bg-red-50" : "border-emerald-100 bg-emerald-50"}`}>
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`text-xs font-semibold uppercase tracking-wider ${porCorregir > 0 ? "text-red-700" : "text-emerald-700"}`}>
            Verificación de consumo OPG1
          </span>
          {porCorregir > 0 && (
            <span className="text-xs font-semibold bg-red-100 text-red-700 border border-red-200 px-2 py-0.5 rounded-full">
              {porCorregir} {porCorregir === 1 ? "línea" : "líneas"} por corregir
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onActualizar}
            disabled={loading}
            className="text-xs font-semibold text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 disabled:opacity-50 px-3 py-1.5 rounded-lg transition-colors"
          >
            Actualizar existencias
          </button>
          <button
            onClick={confirmar}
            disabled={!puedeEnviar}
            className="text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 px-3 py-1.5 rounded-lg transition-colors"
          >
            {loading ? "Enviando…" : "Confirmar y consumir"}
          </button>
        </div>
      </div>

      <div className="p-4 space-y-3">
        <p className="text-xs text-slate-500">
          Revise las cantidades a consumir; lo que escriba en cada línea es lo que se envía al ERP. Las líneas de un mismo
          producto comparten inventario: entre todas no pueden superar lo disponible.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50">
                <th className="text-left px-3 py-2 font-semibold text-slate-500 uppercase tracking-wide">Producto a entregar</th>
                <th className="text-left px-3 py-2 font-semibold text-slate-500 uppercase tracking-wide">Bodega</th>
                <th className="text-left px-3 py-2 font-semibold text-slate-500 uppercase tracking-wide">Referencia</th>
                <th className="text-right px-3 py-2 font-semibold text-slate-500 uppercase tracking-wide">Planificado ERP</th>
                <th className="text-right px-3 py-2 font-semibold text-slate-500 uppercase tracking-wide">A consumir</th>
                <th className="text-right px-3 py-2 font-semibold text-slate-500 uppercase tracking-wide">Disponible</th>
                <th className="text-right px-3 py-2 font-semibold text-slate-500 uppercase tracking-wide">Diferencia</th>
                <th className="text-center px-3 py-2 font-semibold text-slate-500 uppercase tracking-wide">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filas.map(({ item, texto, valida, total, ok }) => {
                const disp = item.disponible1;
                const diff = disp === null ? null : disp - total;
                return (
                  <tr key={item.lineaId} className={ok ? "bg-emerald-50" : "bg-red-50"}>
                    <td className="px-3 py-2 font-mono text-slate-600">{item.padre || "—"}</td>
                    <td className={`px-3 py-2 font-mono ${ok ? "text-emerald-700" : "text-red-600"}`}>
                      {item.bodegaId || <span className="italic text-slate-400">—</span>}
                    </td>
                    <td className={`px-3 py-2 font-mono font-semibold ${ok ? "text-emerald-800" : "text-red-800"}`}>
                      {item.referencia}
                      {item.lotes.length > 0 && (
                        <div className="font-sans font-normal text-[11px] text-slate-500 mt-0.5">
                          Lotes: {item.lotes.map((l) => `${l.lote} (${fmtNum(l.disponible)})`).join(", ")}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-700 font-medium">
                      {fmtNum(item.aConsumir1)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={texto}
                        disabled={loading}
                        aria-label={`Cantidad a consumir de ${item.referencia} para ${item.padre}`}
                        onChange={(e) => onCambiar(item.lineaId, e.target.value)}
                        className={`w-28 px-2 py-1 text-right tabular-nums rounded-lg border bg-white focus:outline-none focus:ring-2 disabled:opacity-50 ${
                          ok ? "border-emerald-300 focus:ring-emerald-400" : "border-red-400 text-red-700 focus:ring-red-400"
                        }`}
                      />
                    </td>
                    <td className={`px-3 py-2 text-right tabular-nums font-semibold ${ok ? "text-emerald-700" : "text-red-700"}`}>
                      {disp === null ? <span className="italic font-normal text-slate-400">sin dato</span> : fmtNum(disp)}
                    </td>
                    <td className={`px-3 py-2 text-right tabular-nums font-semibold ${ok ? "text-emerald-600" : "text-red-600"}`}>
                      {diff === null || !valida ? "—" : `${diff >= 0 ? "+" : ""}${fmtNum(diff)}`}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold border ${
                        ok ? "bg-emerald-100 text-emerald-700 border-emerald-300" : "bg-red-100 text-red-700 border-red-300"
                      }`}>
                        {ok ? "OK" : valida ? "Insuficiente" : "Cantidad inválida"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
