// src/lib/consumo-opg1.ts
// Consumo de OPG1 línea por línea: cada componente de la OP es una fila editable y la
// cantidad escrita se envía tal cual, sin repartir sumatorias que generen decimales.
import type { ComponenteOP, ExistenciaLoteItem } from "@/lib/erp-soap";

export interface LineaConsumoOpg1 {
  lineaId:     string;
  padre:       string;
  bodegaId:    string;
  referencia:  string;
  aConsumir1:  number;                 // lo planificado por el ERP para esta línea
  disponible1: number | null;          // total del producto en la bodega; null si el WS no lo reporta
  lotes:       { lote: string; disponible: number }[];
  suficiente:  boolean;
}

export interface AjusteLineaOpg1 { lineaId: string; cantidad: number; }

interface LineaXml {
  padreReferencia: string;
  hijoReferencia:  string;
  bodegaId:        string;
  lote:            string;
  hijoUnidad:      string;
  cantidad1:       number;
  cantidad2:       number;
}

const r4 = (n: number) => Math.round(n * 10000) / 10000;
const claveProducto = (bodega: string, referencia: string) => `${bodega}\x00${referencia}`;

export function prepararConsumoOpg1(
  componentes: ComponenteOP[],
  existencias: ExistenciaLoteItem[],
  confirmado?: AjusteLineaOpg1[],
): { items: LineaConsumoOpg1[]; suficiente: boolean; lineas: LineaXml[] } {
  // Un mismo padre+bodega+hijo puede repetirse: el contador mantiene únicos los ids.
  const vistos = new Map<string, number>();
  const lineasBase = componentes.map((comp) => {
    const padre      = comp.padreReferencia.trim();
    const bodegaId   = comp.bodegaId.trim();
    const referencia = comp.hijoReferencia.trim();
    const base = `${padre}\x00${bodegaId}\x00${referencia}`;
    const n    = vistos.get(base) ?? 0;
    vistos.set(base, n + 1);
    return { comp, padre, bodegaId, referencia, lineaId: `${base}\x00${n}` };
  });

  const ajustes = new Map<string, number>();
  for (const a of confirmado ?? []) {
    const cantidad = Number(a.cantidad);
    if (!Number.isFinite(cantidad) || cantidad < 0) throw new Error("Cantidad a consumir inválida en la OPG1");
    if (!lineasBase.some((l) => l.lineaId === a.lineaId)) {
      throw new Error("Las líneas de consumo cambiaron en el ERP. Vuelva a revisar las cantidades.");
    }
    ajustes.set(a.lineaId, cantidad);
  }

  const lineasFinales = lineasBase.map((l) => {
    const pend1    = l.comp.cantidadPendiente1;
    const pend2    = l.comp.cantidadPendiente2;
    const ajustada = ajustes.get(l.lineaId);
    if (ajustada === undefined) return { ...l, cantidad1: pend1, cantidad2: pend2 };
    // Las unidades siguen a la cantidad; si estaban planificadas en enteros, siguen enteras.
    const proporcional = pend1 > 0 ? pend2 * (ajustada / pend1) : 0;
    return { ...l, cantidad1: ajustada, cantidad2: Number.isInteger(pend2) ? Math.round(proporcional) : r4(proporcional) };
  });

  // El WS repite cada posición de stock por línea de requerimiento: se deduplica por lote.
  const stock = new Map<string, { bodegaId: string; referencia: string; lote: string; disponible: number }>();
  for (const e of existencias) {
    const bodegaId = e.bodegaId.trim(), referencia = e.referencia.trim(), lote = e.lote.trim();
    const key  = `${claveProducto(bodegaId, referencia)}\x00${lote}`;
    const prev = stock.get(key);
    if (!prev || e.disponible1 > prev.disponible) stock.set(key, { bodegaId, referencia, lote, disponible: e.disponible1 });
  }
  const lotesPorProducto = new Map<string, { lote: string; disponible: number }[]>();
  for (const s of stock.values()) {
    const key = claveProducto(s.bodegaId, s.referencia);
    lotesPorProducto.set(key, [...(lotesPorProducto.get(key) ?? []), { lote: s.lote, disponible: s.disponible }]);
  }
  // FIFO: lote vacío primero (sin lote), luego por código de lote
  for (const lotes of lotesPorProducto.values()) {
    lotes.sort((a, b) => {
      if (a.lote === "" && b.lote !== "") return -1;
      if (a.lote !== "" && b.lote === "") return  1;
      return a.lote.localeCompare(b.lote);
    });
  }

  const consumoPorProducto = new Map<string, number>();
  for (const l of lineasFinales) {
    const key = claveProducto(l.bodegaId, l.referencia);
    consumoPorProducto.set(key, (consumoPorProducto.get(key) ?? 0) + l.cantidad1);
  }

  const items: LineaConsumoOpg1[] = lineasFinales.map((l) => {
    const key   = claveProducto(l.bodegaId, l.referencia);
    const lotes = lotesPorProducto.get(key);
    const disponible1 = lotes ? lotes.reduce((s, p) => s + p.disponible, 0) : null;
    return {
      lineaId:    l.lineaId,
      padre:      l.padre,
      bodegaId:   l.bodegaId,
      referencia: l.referencia,
      aConsumir1: l.comp.cantidadPendiente1,
      disponible1,
      lotes:      (lotes ?? []).filter((p) => p.lote),
      suficiente: disponible1 === null || r4(disponible1) >= r4(consumoPorProducto.get(key) ?? 0),
    };
  });

  // Stock compartido: cada línea ve el remanente que dejaron las anteriores del mismo producto.
  const restante = new Map<string, { lote: string; remaining: number }[]>();
  for (const [key, lotes] of lotesPorProducto) {
    restante.set(key, lotes.map((p) => ({ lote: p.lote, remaining: p.disponible })));
  }

  const lineas: LineaXml[] = [];
  for (const l of lineasFinales) {
    const { cantidad1, cantidad2 } = l;
    if (cantidad1 <= 0.00001) continue;   // el usuario dejó esta línea en 0

    const hijoUnidad = l.comp.hijoUnidad.trim();
    const base = { padreReferencia: l.padre, hijoReferencia: l.referencia, bodegaId: l.bodegaId, hijoUnidad };
    const posiciones = restante.get(claveProducto(l.bodegaId, l.referencia));

    // Producto sin información de lotes en el WS → línea simple
    if (!posiciones || posiciones.every((p) => p.lote === "")) {
      lineas.push({ ...base, lote: "", cantidad1, cantidad2 });
      continue;
    }

    let rem1 = cantidad1;
    let rem2 = cantidad2;
    for (const pos of posiciones) {
      if (rem1 <= 0.00001) break;
      if (pos.remaining <= 0.00001) continue;
      const take1  = Math.min(pos.remaining, rem1);
      const ultimo = rem1 - take1 <= 0.00001;
      const parte  = cantidad2 * (take1 / cantidad1);
      // El último lote recibe el resto para que la suma de unidades cuadre sin decimales de más.
      const take2  = ultimo ? rem2 : Math.min(rem2, Number.isInteger(cantidad2) ? Math.round(parte) : r4(parte));
      lineas.push({ ...base, lote: pos.lote, cantidad1: take1, cantidad2: take2 });
      pos.remaining -= take1;
      rem1 -= take1;
      rem2 -= take2;
    }
  }

  return { items, suficiente: items.every((i) => i.suficiente), lineas };
}
