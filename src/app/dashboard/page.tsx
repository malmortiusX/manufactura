"use client";
// src/app/dashboard/page.tsx
// Tablero de la operación de OPG: estado de los baches, baches que requieren atención,
// actividad por día y desmarques. Lee solo OpgLog/BacheDesmarque/LoteCreado (no el ERP).
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from "recharts";
import { agruparBaches, enlaceBache, type Bache, type LogDashboard } from "@/lib/dashboard-baches";

// Orden fijo de módulos: cada módulo conserva su color aunque cambie el periodo
const MODULOS: { key: string; label: string; color: string }[] = [
  { key: "produccion-cpp",    label: "Con Prod. en Proceso", color: "#2a78d6" },
  { key: "beneficio",         label: "Beneficio",            color: "#eb6834" },
  { key: "produccion-spp",    label: "Sin Prod. en Proceso", color: "#1baf7a" },
  { key: "entrada-desprese",  label: "Entrada Desprese",     color: "#eda100" },
  { key: "salida-desprese",   label: "Salida Desprese",      color: "#e87ba4" },
  { key: "entrada-beneficio", label: "Entrada Beneficio",    color: "#008300" },
  { key: "salida-beneficio",  label: "Salida Beneficio",     color: "#6250d6" },
];
const labelModulo = (key: string) => MODULOS.find((m) => m.key === key)?.label ?? (key || "Sin módulo");

// Colores de estado reservados; siempre van con ícono y texto
const ESTADOS = {
  completo:   { label: "Completo",   text: "text-emerald-700", bg: "bg-emerald-50", border: "border-emerald-200", dot: "#0ca30c" },
  error:      { label: "Con error",  text: "text-red-700",     bg: "bg-red-50",     border: "border-red-200",     dot: "#d03b3b" },
  pendiente:  { label: "Pendiente",  text: "text-amber-800",   bg: "bg-amber-50",   border: "border-amber-200",   dot: "#fab219" },
  desmarcado: { label: "Desmarcado", text: "text-slate-600",   bg: "bg-slate-50",   border: "border-slate-200",   dot: "#94a3b8" },
  "sin-transmitir": { label: "Sin transmitir", text: "text-slate-600", bg: "bg-slate-100", border: "border-slate-200", dot: "#64748b" },
} as const;

const DIA_MS = 86_400_000;
const PENDIENTE_ALERTA_MS = DIA_MS;   // un pendiente sin movimiento por más de un día requiere atención

interface Desmarque {
  id: number; numeroBache: string; observacion: string;
  usuarioNombre: string | null; usuarioEmail: string; rowsAfectados: number; createdAt: string;
  log: { filtro: { nombre: string; modulo: string | null } | null } | null;
}

interface DatosDashboard {
  generado:     string;
  logs:         LogDashboard[];
  desmarques:   Desmarque[];
  lotesCreados: { hoy: number; dias7: number; dias30: number };
}

function inicioDelDia(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function fmtFecha(d: Date): string {
  return d.toLocaleString("es-CO", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function hace(d: Date, ahora: Date): string {
  const min = Math.round((ahora.getTime() - d.getTime()) / 60_000);
  if (min < 60)   return `hace ${Math.max(min, 1)} min`;
  const h = Math.round(min / 60);
  if (h < 48)     return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}

function IconoEstado({ estado, className = "w-3.5 h-3.5" }: { estado: Bache["estado"]; className?: string }) {
  const d =
    estado === "completo"   ? "M5 13l4 4L19 7" :
    estado === "error"      ? "M6 18L18 6M6 6l12 12" :
    estado === "pendiente"  ? "M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" :
    estado === "sin-transmitir" ? "M10 9v6m4-6v6m7-3a9 9 0 11-18 0 9 9 0 0118 0z" :
                              "M18 12H6";
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d={d} />
    </svg>
  );
}

function EstadoChip({ estado }: { estado: Bache["estado"] }) {
  const e = ESTADOS[estado];
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border ${e.bg} ${e.text} ${e.border}`}>
      <IconoEstado estado={estado} className="w-3 h-3" />
      {e.label}
    </span>
  );
}

function Tarjeta({ titulo, valor, detalle, estado }: {
  titulo: string; valor: number | string; detalle?: string; estado?: Bache["estado"];
}) {
  const e = estado ? ESTADOS[estado] : null;
  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
      <div className="flex items-center gap-2">
        {e && (
          <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full ${e.bg} ${e.text}`}>
            <IconoEstado estado={estado!} />
          </span>
        )}
        <p className="text-sm text-slate-500">{titulo}</p>
      </div>
      <p className="text-3xl font-bold text-slate-800 mt-2 tabular-nums">{valor}</p>
      {detalle && <p className="text-xs text-slate-400 mt-1">{detalle}</p>}
    </div>
  );
}

export default function DashboardPage() {
  const [datos,   setDatos]   = useState<DatosDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState<string | null>(null);
  const [dias,    setDias]    = useState<7 | 30>(7);
  const [verTabla, setVerTabla] = useState(false);

  const cargar = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs  = new URLSearchParams({ hoy: inicioDelDia(new Date()).toISOString() });
      const res = await fetch(`/api/dashboard?${qs}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Error al cargar el tablero");
      setDatos(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error desconocido");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  const ahora  = useMemo(() => (datos ? new Date(datos.generado) : new Date()), [datos]);
  const baches = useMemo(() => (datos ? agruparBaches(datos.logs) : []), [datos]);

  const desdePeriodo = inicioDelDia(new Date(ahora.getTime() - (dias - 1) * DIA_MS));
  const cargados     = baches.filter((b) => b.creado >= desdePeriodo);
  // Los baches cargados que nunca se transmitieron no cuentan como operación: se muestran aparte
  const enPeriodo    = cargados.filter((b) => b.estado !== "sin-transmitir");
  const sinTransmitir = cargados.length - enPeriodo.length;
  const hoy          = enPeriodo.filter((b) => b.creado >= inicioDelDia(ahora)).length;
  const contar       = (estado: Bache["estado"]) => enPeriodo.filter((b) => b.estado === estado).length;
  const intentosProm = enPeriodo.length
    ? enPeriodo.reduce((s, b) => s + b.intentos, 0) / enPeriodo.length
    : 0;
  const lotes = datos ? (dias === 7 ? datos.lotesCreados.dias7 : datos.lotesCreados.dias30) : 0;

  // Requieren atención (últimos 30 días): con error, o pendientes sin movimiento por más de un día
  const atencion = baches
    .filter((b) => b.estado === "error" ||
      (b.estado === "pendiente" && ahora.getTime() - b.actualizado.getTime() > PENDIENTE_ALERTA_MS))
    .sort((a, b) => a.actualizado.getTime() - b.actualizado.getTime());

  const recientes = baches.filter((b) => b.estado !== "sin-transmitir").sort((a, b) => b.actualizado.getTime() - a.actualizado.getTime()).slice(0, 8);

  // Baches por día y módulo, incluidos los días sin actividad
  const modulosPresentes = MODULOS.filter((m) => enPeriodo.some((b) => b.modulo === m.key));
  const otros = enPeriodo.some((b) => !MODULOS.some((m) => m.key === b.modulo));
  const series = otros ? [...modulosPresentes, { key: "otros", label: "Otros", color: "#94a3b8" }] : modulosPresentes;
  const porDia = Array.from({ length: dias }, (_, i) => {
    const inicio = new Date(desdePeriodo.getTime() + i * DIA_MS);
    const fin    = new Date(inicio.getTime() + DIA_MS);
    const delDia = enPeriodo.filter((b) => b.creado >= inicio && b.creado < fin);
    const fila: Record<string, string | number> = {
      dia: inicio.toLocaleDateString("es-CO", { day: "2-digit", month: "2-digit" }),
      total: delDia.length,
    };
    for (const s of series) {
      fila[s.key] = delDia.filter((b) =>
        s.key === "otros" ? !MODULOS.some((m) => m.key === b.modulo) : b.modulo === s.key).length;
    }
    return fila;
  });

  return (
    <div className="space-y-6">
      {/* Encabezado y periodo */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-800">Operación de órdenes de producción</h2>
          <p className="text-sm text-slate-500">
            {datos ? `Actualizado ${fmtFecha(ahora)}` : "Cargando…"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5" role="group" aria-label="Periodo">
            {([7, 30] as const).map((d) => (
              <button
                key={d}
                onClick={() => setDias(d)}
                aria-pressed={dias === d}
                className={`text-sm px-3 py-1.5 rounded-md transition-colors ${
                  dias === d ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-50"
                }`}
              >
                Últimos {d} días
              </button>
            ))}
          </div>
          <button
            onClick={cargar}
            disabled={loading}
            className="text-sm border border-slate-200 bg-white text-slate-600 px-3 py-1.5 rounded-lg hover:bg-slate-50 disabled:opacity-50"
          >
            {loading ? "Actualizando…" : "Actualizar"}
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-xl">{error}</div>
      )}

      {/* Tarjetas */}
      <div className={`grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-4 ${loading && !datos ? "animate-pulse" : ""}`}>
        <Tarjeta titulo="Baches transmitidos" valor={enPeriodo.length} detalle={`${hoy} hoy`} />
        <Tarjeta titulo="Completos"  valor={contar("completo")}  estado="completo" />
        <Tarjeta titulo="Con error"  valor={contar("error")}     estado="error" />
        <Tarjeta titulo="Pendientes" valor={contar("pendiente")} estado="pendiente"
          detalle="En pausa o sin terminar" />
        <Tarjeta titulo="Sin transmitir" valor={sinTransmitir} estado="sin-transmitir"
          detalle="Cargados sin enviar; sus registros quedan marcados" />
        <Tarjeta titulo="Intentos promedio" valor={intentosProm.toLocaleString("es-CO", { maximumFractionDigits: 1 })}
          detalle="Envíos por bache" />
        <Tarjeta titulo="Lotes creados en ERP" valor={lotes}
          detalle={datos ? `${datos.lotesCreados.hoy} hoy` : undefined} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Gráfica */}
        <div className="xl:col-span-2 bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-800">Baches por día</h3>
              <p className="text-sm text-slate-400">Por módulo, últimos {dias} días</p>
            </div>
            <button
              onClick={() => setVerTabla((v) => !v)}
              className="text-xs font-medium text-slate-500 hover:text-slate-700 underline"
            >
              {verTabla ? "Ver gráfica" : "Ver como tabla"}
            </button>
          </div>

          {series.length === 0 ? (
            <p className="text-sm text-slate-400 py-16 text-center">No hay baches en este periodo</p>
          ) : verTabla ? (
            <div className="overflow-x-auto max-h-72">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50">
                    <th className="text-left px-3 py-2 font-semibold text-slate-500">Día</th>
                    {series.map((s) => (
                      <th key={s.key} className="text-right px-3 py-2 font-semibold text-slate-500">{s.label}</th>
                    ))}
                    <th className="text-right px-3 py-2 font-semibold text-slate-500">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {porDia.map((f) => (
                    <tr key={String(f.dia)}>
                      <td className="px-3 py-1.5 text-slate-600">{f.dia}</td>
                      {series.map((s) => (
                        <td key={s.key} className="px-3 py-1.5 text-right tabular-nums text-slate-700">{f[s.key]}</td>
                      ))}
                      <td className="px-3 py-1.5 text-right tabular-nums font-semibold text-slate-800">{f.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={porDia} margin={{ top: 4, right: 0, left: -24, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                <XAxis dataKey="dia" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false}
                  interval={dias === 30 ? 4 : 0} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                <Tooltip
                  cursor={{ fill: "#f1f5f9" }}
                  contentStyle={{ background: "#1e2a3b", border: "none", borderRadius: "10px", color: "#fff", fontSize: "12px" }}
                  itemStyle={{ color: "#fff" }}
                  labelStyle={{ color: "#cbd5e1" }}
                />
                <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: "12px", color: "#475569" }} />
                {series.map((s, i) => (
                  <Bar key={s.key} dataKey={s.key} name={s.label} stackId="baches" fill={s.color}
                    stroke="#ffffff" strokeWidth={2} maxBarSize={28}
                    radius={i === series.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Requieren atención */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
          <h3 className="text-base font-semibold text-slate-800">Requieren atención</h3>
          <p className="text-sm text-slate-400 mb-4">Con error, o pendientes por más de un día</p>
          {atencion.length === 0 ? (
            <p className="text-sm text-slate-400 py-8 text-center">Nada pendiente en los últimos 30 días</p>
          ) : (
            <ul className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {atencion.map((b) => (
                <li key={b.clave}>
                  <Link
                    href={enlaceBache(b)}
                    className="block rounded-xl border border-slate-200 px-3 py-2.5 hover:bg-slate-50 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-700">Bache {b.numeroBache}</span>
                      <EstadoChip estado={b.estado} />
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">{labelModulo(b.modulo)} · {b.filtro}</p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {b.paso ?? "—"} · {hace(b.actualizado, ahora)}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Actividad reciente */}
        <div className="xl:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 pt-6 pb-3">
            <h3 className="text-base font-semibold text-slate-800">Actividad reciente</h3>
          </div>
          {recientes.length === 0 ? (
            <p className="text-sm text-slate-400 pb-8 text-center">Sin actividad en los últimos 30 días</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-y border-slate-100 bg-slate-50">
                    <th className="text-left px-6 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">Bache</th>
                    <th className="text-left px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">Módulo / filtro</th>
                    <th className="text-left px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">OPG</th>
                    <th className="text-left px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">Estado</th>
                    <th className="text-right px-6 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">Último movimiento</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recientes.map((b) => (
                    <tr key={b.clave} className="hover:bg-slate-50">
                      <td className="px-6 py-2.5">
                        <Link href={enlaceBache(b)} className="font-mono font-semibold text-slate-700 hover:underline">
                          {b.numeroBache}
                        </Link>
                      </td>
                      <td className="px-3 py-2.5 max-w-[240px]">
                        <p className="text-slate-700 truncate">{labelModulo(b.modulo)}</p>
                        <p className="text-xs text-slate-400 truncate">{b.filtro}</p>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs text-slate-600">
                        {b.opg1}{b.opg2 ? ` / ${b.opg2}` : ""}
                      </td>
                      <td className="px-3 py-2.5"><EstadoChip estado={b.estado} /></td>
                      <td className="px-6 py-2.5 text-right text-xs text-slate-500 whitespace-nowrap">
                        {fmtFecha(b.actualizado)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Desmarques recientes */}
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm">
          <h3 className="text-base font-semibold text-slate-800 mb-4">Desmarques recientes</h3>
          {!datos || datos.desmarques.length === 0 ? (
            <p className="text-sm text-slate-400 py-8 text-center">Sin desmarques</p>
          ) : (
            <ul className="space-y-3">
              {datos.desmarques.map((d) => (
                <li key={d.id} className="border-b border-slate-100 last:border-0 pb-3 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-700">Bache {d.numeroBache}</span>
                    <span className="text-xs text-slate-400">{hace(new Date(d.createdAt), ahora)}</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5 truncate">
                    {d.log?.filtro ? `${labelModulo(d.log.filtro.modulo ?? "")} · ${d.log.filtro.nombre}` : "Filtro eliminado"}
                  </p>
                  <p className="text-xs text-slate-600 mt-1 line-clamp-2">{d.observacion}</p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {d.usuarioNombre || d.usuarioEmail} · {d.rowsAfectados} registro(s)
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
