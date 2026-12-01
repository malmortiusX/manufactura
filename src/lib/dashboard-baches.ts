// src/lib/dashboard-baches.ts
// Agrupa los registros de OpgLog por bache (OPG1 y, si existe, OPG2) y determina
// su estado y el paso del proceso en el que se detuvo.

export interface LogDashboard {
  id:                      number;
  numeroOpg:               number;
  numeroBache:             string;
  filtroId:                number | null;
  estadoOrdenProduccion:   string;
  estadoConsumoProduccion: string;
  estadoEntregaProduccion: string;
  intentos:                number;
  createdAt:               string;
  updatedAt:               string;
  filtro:  { id: number; nombre: string; modulo: string | null } | null;
  _count:  { desmarques: number };
}

// "sin-transmitir": se cargó el filtro (marca registros de Mvdcto) pero nunca se pulsó Transmitir
export type EstadoBache = "completo" | "error" | "pendiente" | "desmarcado" | "sin-transmitir";

export interface Bache {
  clave:       string;
  numeroBache: string;
  filtroId:    number | null;
  filtro:      string;
  modulo:      string;
  opg1:        number;
  opg2:        number | null;
  estado:      EstadoBache;
  paso:        string | null;   // primer documento sin enviar, en el orden del proceso
  intentos:    number;
  creado:      Date;
  actualizado: Date;
}

const enviado = (estado: string) => estado === "ENVIADO" || estado === "CONFIRMADO";

export function agruparBaches(logs: LogDashboard[]): Bache[] {
  const grupos = new Map<string, LogDashboard[]>();
  for (const log of logs) {
    const clave = `${log.filtroId ?? "x"}|${log.numeroBache}`;
    grupos.set(clave, [...(grupos.get(clave) ?? []), log]);
  }

  return [...grupos.entries()].map(([clave, items]) => {
    const ordenados = [...items].sort((a, b) => a.id - b.id);
    const opg1 = ordenados[0];
    const opg2 = ordenados.length > 1 ? ordenados[ordenados.length - 1] : null;

    // Orden real del proceso: OPG1 orden → OPG2 (orden, consumo, entrega) → OPG1 consumo y entrega
    const pasos: [string, string][] = opg2
      ? [
          ["Orden OPG1",   opg1.estadoOrdenProduccion],
          ["Orden OPG2",   opg2.estadoOrdenProduccion],
          ["Consumo OPG2", opg2.estadoConsumoProduccion],
          ["Entrega OPG2", opg2.estadoEntregaProduccion],
          ["Consumo OPG1", opg1.estadoConsumoProduccion],
          ["Entrega OPG1", opg1.estadoEntregaProduccion],
        ]
      : [
          ["Orden OPG1",   opg1.estadoOrdenProduccion],
          ["Consumo OPG1", opg1.estadoConsumoProduccion],
          ["Entrega OPG1", opg1.estadoEntregaProduccion],
        ];

    const pendiente = pasos.find(([, estado]) => !enviado(estado));
    const intentos  = Math.max(...ordenados.map((l) => l.intentos));
    const estado: EstadoBache =
      ordenados.some((l) => l._count.desmarques > 0)               ? "desmarcado"     :
      pasos.some(([, e]) => e === "ERROR")                        ? "error"          :
      intentos === 0 && pasos.every(([, e]) => e === "PENDIENTE") ? "sin-transmitir" :
      pendiente                                                    ? "pendiente"      :
                                                                     "completo";

    return {
      clave,
      numeroBache: opg1.numeroBache,
      filtroId:    opg1.filtroId,
      filtro:      opg1.filtro?.nombre ?? "Filtro eliminado",
      modulo:      opg1.filtro?.modulo ?? "",
      opg1:        opg1.numeroOpg,
      opg2:        opg2?.numeroOpg ?? null,
      estado,
      paso:        pendiente ? `${pendiente[0]} · ${pendiente[1]}` : null,
      intentos,
      creado:      new Date(Math.min(...ordenados.map((l) => new Date(l.createdAt).getTime()))),
      actualizado: new Date(Math.max(...ordenados.map((l) => new Date(l.updatedAt).getTime()))),
    };
  });
}

// Solo CPP y Beneficio permiten reanudar un bache desde su pantalla
export function enlaceBache(b: Bache): string {
  if (b.filtroId && (b.modulo === "produccion-cpp" || b.modulo === "beneficio")) {
    return `/dashboard/export-produccion/${b.modulo}/${b.filtroId}?bache=${b.numeroBache}`;
  }
  return "/dashboard/export-produccion/historial-baches";
}
