// src/app/api/dashboard/route.ts
// GET — datos del tablero: registros de OpgLog de los últimos 30 días (solo columnas
//        livianas), desmarques recientes y conteo de lotes creados.
//        ?hoy=ISO — inicio del día en la hora local del navegador.

import { NextResponse } from "next/server";
import { auth }          from "@/lib/auth";
import { prisma }        from "@/lib/prisma";
import { headers }       from "next/headers";

const DIA_MS = 24 * 60 * 60 * 1000;

export async function GET(req: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const ahora     = new Date();
  const hoyParam  = new Date(new URL(req.url).searchParams.get("hoy") ?? "");
  const inicioHoy = Number.isNaN(hoyParam.getTime()) ? new Date(ahora.getTime() - DIA_MS) : hoyParam;
  const hace7     = new Date(ahora.getTime() - 7 * DIA_MS);
  const hace30    = new Date(ahora.getTime() - 30 * DIA_MS);

  const [logs, desmarques, lotesHoy, lotes7, lotes30] = await Promise.all([
    prisma.opgLog.findMany({
      where:   { createdAt: { gte: hace30 } },
      select: {
        id:                      true,
        numeroOpg:               true,
        numeroBache:             true,
        filtroId:                true,
        estadoOrdenProduccion:   true,
        estadoConsumoProduccion: true,
        estadoEntregaProduccion: true,
        intentos:                true,
        createdAt:               true,
        updatedAt:               true,
        filtro:  { select: { id: true, nombre: true, modulo: true } },
        _count:  { select: { desmarques: true } },
      },
      orderBy: { id: "asc" },
    }),
    prisma.bacheDesmarque.findMany({
      take:    6,
      orderBy: { createdAt: "desc" },
      select: {
        id:            true,
        numeroBache:   true,
        observacion:   true,
        usuarioNombre: true,
        usuarioEmail:  true,
        rowsAfectados: true,
        createdAt:     true,
        log: { select: { filtro: { select: { nombre: true, modulo: true } } } },
      },
    }),
    prisma.loteCreado.count({ where: { createdAt: { gte: inicioHoy } } }),
    prisma.loteCreado.count({ where: { createdAt: { gte: hace7 } } }),
    prisma.loteCreado.count({ where: { createdAt: { gte: hace30 } } }),
  ]);

  return NextResponse.json({
    generado: ahora.toISOString(),
    logs,
    desmarques,
    lotesCreados: { hoy: lotesHoy, dias7: lotes7, dias30: lotes30 },
  });
}
